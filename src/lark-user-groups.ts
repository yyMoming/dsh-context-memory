import type { MemoryService } from './service.js';
import { createLarkUserApi } from './lark-user-cli.js';
import { groupPlanSchema, larkAccountSchema } from './lark-user-contract.js';
import type { GroupSummary, LarkAccount, LarkUserApi } from './lark-user-contract.js';
import { LarkPersonalSync } from './lark-personal-sync.js';

export interface UserGroupOptions { enabled: boolean; account?: LarkAccount; executable?: string; nodeExecutable?: string }
export class LarkUserGroups {
  running = false;
  error: string | null = null;
  private readonly api?: LarkUserApi;
  private readonly personal: LarkPersonalSync;
  constructor(readonly memory: MemoryService, readonly options: UserGroupOptions = { enabled: false },
    api?: LarkUserApi, private readonly clock = () => new Date()) {
    this.api = api ?? (options.account ? createLarkUserApi(options.executable || 'lark-cli', options.account.profile, options.nodeExecutable) : undefined);
    memory.store.db.exec(`CREATE TABLE IF NOT EXISTS lark_group_bindings (
      appId TEXT NOT NULL, ownerId TEXT NOT NULL, chatId TEXT NOT NULL,
      projectId TEXT NOT NULL REFERENCES projects(id), name TEXT NOT NULL,
      chatMode TEXT NOT NULL CHECK(chatMode='group'), chatStatus TEXT NOT NULL, boundAt TEXT NOT NULL,
      PRIMARY KEY(appId,ownerId,chatId)
    ); CREATE TABLE IF NOT EXISTS lark_sync_targets (
      appId TEXT NOT NULL, ownerId TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN ('chat','thread')),
      id TEXT NOT NULL, chatId TEXT NOT NULL, checkpoint TEXT NOT NULL,
      windowEnd TEXT, pageToken TEXT, seenTokens TEXT NOT NULL DEFAULT '[]',
      attemptAt INTEGER NOT NULL DEFAULT 0, successAt TEXT, nextAt INTEGER NOT NULL DEFAULT 0,
      error TEXT, blocked INTEGER NOT NULL DEFAULT 0, captured INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(appId,ownerId,type,id),
      FOREIGN KEY(appId,ownerId,chatId) REFERENCES lark_group_bindings(appId,ownerId,chatId)
    ); CREATE INDEX IF NOT EXISTS lark_targets_due ON lark_sync_targets(appId,ownerId,nextAt);`);
    if (!memory.store.db.prepare('PRAGMA table_info(lark_sync_targets)').all().some(row => row.name === 'blocked')) {
      memory.store.db.exec('ALTER TABLE lark_sync_targets ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0');
    }
    this.personal = new LarkPersonalSync(memory, options.account, this.api, clock);
  }

  bindPlan(raw: unknown, rawAccount: LarkAccount): number {
    const plan = groupPlanSchema.parse(raw); const account = larkAccountSchema.parse(rawAccount);
    if (this.options.account) this.assertAccount(account);
    this.memory.store.project(plan.projectId);
    if (new Set(plan.groups.map(group => group.chat_id)).size !== plan.groups.length) throw new Error('群绑定清单存在重复 ID');
    const boundAt = String(Math.floor(this.clock().getTime() / 1000));
    const count = this.memory.store.atomic(() => {
      for (const group of plan.groups) {
        const previous = this.memory.store.db.prepare('SELECT projectId FROM lark_group_bindings WHERE appId=? AND ownerId=? AND chatId=?')
          .get(account.appId, account.openId, group.chat_id);
        if (previous && previous.projectId !== plan.projectId) throw new Error('群已绑定其他项目，未改变原归属');
        this.memory.store.db.prepare(`INSERT INTO lark_group_bindings(appId,ownerId,chatId,projectId,name,chatMode,chatStatus,boundAt)
          VALUES(?,?,?,?,?,'group',?,?) ON CONFLICT(appId,ownerId,chatId) DO UPDATE SET name=excluded.name,chatStatus=excluded.chatStatus`)
          .run(account.appId, account.openId, group.chat_id, plan.projectId, group.name, group.chat_status, boundAt);
        this.addTarget(account, 'chat', group.chat_id, group.chat_id, boundAt);
      }
      return plan.groups.length;
    });
    this.personal.ensureQueries(); return count;
  }

  summary(projectId: string): GroupSummary {
    const scope = this.options.account;
    const filter = scope ? ' AND b.appId=? AND b.ownerId=?' : '';
    const args = scope ? [projectId, scope.appId, scope.openId] : [projectId];
    const rows = this.memory.store.db.prepare(`SELECT b.*,t.checkpoint,t.successAt,t.error,t.captured,t.blocked
      FROM lark_group_bindings b JOIN lark_sync_targets t ON b.appId=t.appId AND b.ownerId=t.ownerId AND b.chatId=t.id AND t.type='chat'
      WHERE b.projectId=?${filter} ORDER BY (t.error IS NOT NULL) DESC,t.attemptAt DESC,b.chatId`).all(...args);
    const threadCount = Number(this.memory.store.db.prepare(`SELECT COUNT(*) AS n FROM lark_sync_targets t JOIN lark_group_bindings b
      ON b.appId=t.appId AND b.ownerId=t.ownerId AND b.chatId=t.chatId WHERE b.projectId=? AND t.type='thread'${filter}`).get(...args)?.n);
    const captured = Number(this.memory.store.db.prepare("SELECT COUNT(*) AS n FROM sources WHERE projectId=? AND origin='lark-user-personal' AND id NOT IN (SELECT sourceId FROM revoked_sources)").get(projectId)?.n);
    return { ...this.personal.stats(projectId), enabled: this.options.enabled, running: this.running, accountName: scope?.name ?? '', error: this.error,
      total: rows.length, active: rows.filter(row => row.chatStatus === 'normal').length,
      archived: rows.filter(row => row.chatStatus !== 'normal').length, synced: rows.filter(row => row.successAt).length,
      failed: rows.filter(row => row.error && !row.blocked).length, blocked: rows.filter(row => row.blocked).length, captured, threads: threadCount,
      items: rows.slice(0, 30).map(row => ({ chatId: String(row.chatId), name: String(row.name), status: String(row.chatStatus),
        checkpoint: String(row.checkpoint), lastSuccessAt: row.successAt ? String(row.successAt) : null,
        error: row.error ? String(row.error) : null })) };
  }

  async syncBatch(limit = 20, signal?: AbortSignal): Promise<void> {
    if (!this.options.enabled || !this.options.account || !this.api || this.running) return;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('同步批量应为 1–100');
    this.running = true;
    try { await this.personal.sync(limit, signal); this.error = this.personal.error; }
    finally { this.running = false; }
  }
  private assertAccount(actual: LarkAccount) {
    const expected = this.options.account;
    if (!expected || actual.appId !== expected.appId || actual.openId !== expected.openId || actual.profile !== expected.profile) throw new Error('当前授权账号与群绑定账号不一致');
  }
  private addTarget(account: LarkAccount, type: 'chat', id: string, chatId: string, checkpoint: string) {
    this.memory.store.db.prepare('INSERT OR IGNORE INTO lark_sync_targets(appId,ownerId,type,id,chatId,checkpoint) VALUES(?,?,?,?,?,?)')
      .run(account.appId, account.openId, type, id, chatId, checkpoint);
  }
}
