import { z } from 'zod';
import type { MemoryService } from './service.js';
import type { LarkAccount, LarkUserApi, RawMessage, SearchPage, PersonalSearchRequest } from './lark-user-contract.js';
import { rawMessageSchema, searchPageSchema } from './lark-user-contract.js';
import { digest } from './text-index.js';

const DAY = 86400;
const POLL_MS = 600000;
type Query = { id: string; projectId: string; mode: 'sent' | 'mentioned'; chatIds: string[]; checkpoint: number;
  start: number; end: number; pageToken?: string; seen: string[] };
type Result = { query: Query; page?: SearchPage; messages?: RawMessage[]; error?: string };
function searchTime(value: string): number {
  const ms = /^\d+$/.test(value) ? (Number(value) > 100000000000 ? Number(value) : Number(value) * 1000)
    : /(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN;
  if (!Number.isSafeInteger(ms)) throw new Error('检索时间无效');
  return ms;
}

export function messageTime(message: RawMessage): number {
  const value = Number(message.create_time); const ms = value > 100000000000 ? value : value * 1000;
  if (!Number.isSafeInteger(ms) || !Number.isFinite(new Date(ms).getTime())) throw new Error('消息时间无效');
  return ms;
}

/** Fail closed: names, topic similarity and @all never prove personal relevance. */
export function personalReason(message: RawMessage, ownerId: string, sentIds: ReadonlySet<string>): 'sent' | 'mentioned' | 'reply' | undefined {
  if (message.sender?.id === ownerId) return 'sent';
  if (message.mentions?.some(mention => mention.id === ownerId)) return 'mentioned';
  if (message.parent_id && sentIds.has(message.parent_id)) return 'reply';
  return undefined;
}

export class LarkPersonalSync {
  error: string | null = null;
  constructor(private readonly memory: MemoryService, private readonly account: LarkAccount | undefined,
    private readonly api: LarkUserApi | undefined, private readonly clock: () => Date) {
    memory.store.db.exec(`CREATE TABLE IF NOT EXISTS lark_personal_queries (
      appId TEXT NOT NULL,ownerId TEXT NOT NULL,id TEXT NOT NULL,projectId TEXT NOT NULL REFERENCES projects(id),
      mode TEXT NOT NULL,chatIds TEXT NOT NULL,checkpoint INTEGER NOT NULL,windowStart INTEGER,windowEnd INTEGER,
      pageToken TEXT,seenTokens TEXT NOT NULL DEFAULT '[]',successAt TEXT,attemptAt INTEGER NOT NULL DEFAULT 0,
      nextAt INTEGER NOT NULL DEFAULT 0,error TEXT,PRIMARY KEY(appId,ownerId,id)
    ); CREATE TABLE IF NOT EXISTS lark_personal_sent (
      appId TEXT NOT NULL,ownerId TEXT NOT NULL,chatId TEXT NOT NULL,messageId TEXT NOT NULL,
      PRIMARY KEY(appId,ownerId,chatId,messageId)
    );`);
  }
  ensureQueries(): void {
    const account = this.account; if (!account) return;
    const rows = this.memory.store.db.prepare("SELECT projectId,chatId FROM lark_group_bindings WHERE appId=? AND ownerId=? AND chatStatus='normal' ORDER BY projectId,chatId")
      .all(account.appId, account.openId);
    const groups = new Map<string, string[]>();
    for (const row of rows) groups.set(String(row.projectId), [...(groups.get(String(row.projectId)) ?? []), String(row.chatId)]);
    this.memory.store.atomic(() => {
      for (const [projectId, ids] of groups) {
        for (let offset = 0; offset < ids.length; offset += 50) {
          const chatIds = ids.slice(offset, offset + 50);
          for (const mode of ['sent', 'mentioned'] as const) {
            const id = `${projectId}:${mode}:${digest(JSON.stringify(chatIds)).slice(0, 24)}`;
            this.memory.store.db.prepare(`INSERT OR IGNORE INTO lark_personal_queries(appId,ownerId,id,projectId,mode,chatIds,checkpoint)
              VALUES(?,?,?,?,?,?,?)`).run(account.appId, account.openId, id, projectId, mode, JSON.stringify(chatIds), Math.ceil(this.clock().getTime() / 1000) - DAY);
          }
        }
      }
    });
  }
  stats(projectId: string) {
    const account = this.account;
    const row = account ? this.memory.store.db.prepare(`SELECT COUNT(*) AS total,SUM(successAt IS NOT NULL) AS synced,SUM(error IS NOT NULL) AS failed,
      SUM(windowEnd IS NOT NULL) AS pending
      FROM lark_personal_queries WHERE projectId=? AND appId=? AND ownerId=?`).get(projectId, account.appId, account.openId) : undefined;
    return { queryTotal: Number(row?.total ?? 0), querySynced: Number(row?.synced ?? 0), queryFailed: Number(row?.failed ?? 0),
      windowPending: Number(row?.pending ?? 0), windowHours: 24 as const };
  }
  async sync(limit: number, signal?: AbortSignal): Promise<void> {
    if (!this.account || !this.api) return;
    try {
      signal?.throwIfAborted(); this.assertAccount(await this.api.verify(signal));
      this.ensureQueries();
      const now = this.clock(); const cutoff = Math.ceil(now.getTime() / 1000) - DAY;
      const rows = this.memory.store.db.prepare(`SELECT * FROM lark_personal_queries WHERE appId=? AND ownerId=? AND nextAt<=?
        ORDER BY CASE mode WHEN 'sent' THEN 0 ELSE 1 END,nextAt,attemptAt,id LIMIT ?`).all(this.account.appId, this.account.openId, now.getTime(), limit);
      const results: Result[] = [];
      for (let offset = 0; offset < rows.length; offset += 4) {
        signal?.throwIfAborted();
        const batch = rows.slice(offset, offset + 4).map(row => {
          const fresh = row.windowEnd == null || Number(row.windowEnd) < cutoff;
          const query: Query = { id: String(row.id), projectId: String(row.projectId), mode: z.enum(['sent', 'mentioned']).parse(row.mode),
            chatIds: z.array(z.string()).min(1).max(50).parse(JSON.parse(String(row.chatIds))), checkpoint: Number(row.checkpoint),
            start: fresh ? Math.max(cutoff, Number(row.checkpoint) - 300) : Number(row.windowStart),
            end: fresh ? Math.floor(now.getTime() / 1000) : Number(row.windowEnd),
            pageToken: !fresh && row.pageToken ? String(row.pageToken) : undefined,
            seen: fresh ? [] : z.array(z.string()).max(1000).parse(JSON.parse(String(row.seenTokens))) };
          return this.read(query, signal);
        });
        results.push(...await Promise.all(batch));
      }
      signal?.throwIfAborted(); this.assertAccount(await this.api.verify(signal)); signal?.throwIfAborted();
      this.error = null;
      // Sent-message IDs must be available before classifying replies in this batch.
      for (const result of results) if (result.page && result.query.mode === 'sent') this.rememberSent(result);
      for (const result of results) {
        if (result.error) this.failed(result.query, result.error, now);
        else try { this.apply(result, now); } catch { this.failed(result.query, '本页校验或保存失败，保留进度重试', now); }
      }
    } catch { if (!signal?.aborted) this.error = '用户身份核验或个人消息检索失败，本轮未切换账号；未完成查询保留进度'; }
    finally { this.publishHealth(); }
  }
  private assertAccount(actual: LarkAccount) {
    if (actual.profile !== this.account?.profile || actual.appId !== this.account.appId || actual.openId !== this.account.openId) throw new Error('账号不符');
  }
  private async read(query: Query, signal?: AbortSignal): Promise<Result> {
    try {
      const request: PersonalSearchRequest = { ...query, start: String(query.start), end: String(query.end), ownerId: this.account!.openId };
      const page = searchPageSchema.parse(await this.api!.search(request, signal));
      if (page.has_more && (!page.page_token || page.page_token === query.pageToken || query.seen.includes(page.page_token) || query.seen.length >= 1000)) throw new Error('重复或缺失分页游标');
      if (new Set(page.items.map(item => item.meta_data.message_id)).size !== page.items.length ||
        page.items.some(item => item.meta_data.is_p2p_chat || !query.chatIds.includes(item.meta_data.chat_id) ||
          (query.mode === 'sent' && item.meta_data.from_id !== this.account!.openId))) throw new Error('返回了查询范围外的消息');
      const expected = new Map(page.items.filter(item => {
        const ms = searchTime(item.meta_data.create_time);
        return ms >= Math.max(query.start * 1000, this.clock().getTime() - DAY * 1000) && ms <= query.end * 1000;
      }).map(item => [item.meta_data.message_id, item.meta_data]));
      const messages = expected.size ? z.array(rawMessageSchema).max(50).parse(await this.api!.messages([...expected.keys()], signal)) : [];
      if (messages.length !== expected.size || new Set(messages.map(message => message.message_id)).size !== expected.size ||
        messages.some(message => !expected.has(message.message_id) || message.chat_id !== expected.get(message.message_id)!.chat_id ||
          (message.sender?.id !== expected.get(message.message_id)!.from_id &&
            !(message.sender?.sender_type === 'app' && message.sender.open_bot_id === expected.get(message.message_id)!.from_id)))) throw new Error('详情不完整或跨群');
      return { query, page, messages };
    } catch { return { query, error: '个人消息检索或详情读取失败，保留进度重试' }; }
  }
  private rememberSent(result: Result) {
    const account = this.account!;
    this.memory.store.atomic(() => {
      for (const message of result.messages ?? []) if (message.sender?.id === account.openId && message.chat_id) {
        this.memory.store.db.prepare('INSERT OR IGNORE INTO lark_personal_sent VALUES(?,?,?,?)').run(account.appId, account.openId, message.chat_id, message.message_id);
      }
    });
  }
  private apply(result: Result, now: Date) {
    const { query, page, messages } = result; if (!page || !messages) throw new Error('缺少消息页');
    const account = this.account!;
    this.memory.store.atomic(() => {
      for (const message of messages) {
        const ms = messageTime(message);
        if (message.deleted || ms < Math.max(query.start * 1000, this.clock().getTime() - DAY * 1000) || ms > query.end * 1000) continue;
        const sentIds = new Set(this.memory.store.db.prepare('SELECT messageId FROM lark_personal_sent WHERE appId=? AND ownerId=? AND chatId=?')
          .all(account.appId, account.openId, message.chat_id!).map(row => String(row.messageId)));
        const reason = personalReason(message, account.openId, sentIds);
        if (reason) this.capture(query.projectId, message, reason);
      }
      const more = page.has_more;
      this.memory.store.db.prepare(`UPDATE lark_personal_queries SET checkpoint=?,windowStart=?,windowEnd=?,pageToken=?,seenTokens=?,
        successAt=COALESCE(?,successAt),attemptAt=?,nextAt=?,error=NULL WHERE appId=? AND ownerId=? AND id=?`)
        .run(more ? query.checkpoint : query.end, more ? query.start : null, more ? query.end : null, more ? page.page_token! : null,
          JSON.stringify(more ? [...query.seen, page.page_token!] : []), more ? null : now.toISOString(), now.getTime(), more ? now.getTime() : now.getTime() + POLL_MS,
          account.appId, account.openId, query.id);
    });
  }
  private capture(projectId: string, message: RawMessage, reason: string) {
    const binding = this.memory.store.db.prepare("SELECT name FROM lark_group_bindings WHERE appId=? AND ownerId=? AND chatId=? AND projectId=? AND chatStatus='normal'")
      .get(this.account!.appId, this.account!.openId, message.chat_id!, projectId);
    if (!binding || !message.body?.content.trim()) return;
    let text = message.body.content;
    if (message.msg_type === 'text') text = z.object({ text: z.string() }).parse(JSON.parse(text)).text;
    else if (message.msg_type === 'interactive') text = '[交互卡片正文未解析，仅保留消息元数据]';
    else text = `[${message.msg_type}：媒体正文未解析]\n${text}`;
    if (!text.trim()) return;
    const body = `[群聊：${String(binding.name)}]\n${text}`; const hash = digest(text).slice(0, 24);
    (body.match(/[\s\S]{1,8000}/gu) ?? []).forEach((content, index) => {
      const sourceId = `lark-personal:${this.account!.appId}:${message.chat_id}:${message.message_id}:${hash}:${index}`;
      if (this.memory.store.source(sourceId)) return;
      const locator = JSON.stringify({ chatId: message.chat_id, messageId: message.message_id, parentId: message.parent_id,
        threadId: message.thread_id, selection: 'personal-24h', reason, part: index + 1 });
      if (this.memory.store.db.prepare('SELECT 1 FROM privacy_tombstones WHERE locatorHash=? AND bodyHash=?').get(digest(`lark-user-personal:${locator}`), digest(content))) return;
      this.memory.capture({ sourceId, projectId, content, origin: 'lark-user-personal', locator,
        actor: message.sender?.id || 'unknown', occurredAt: new Date(messageTime(message)).toISOString() });
    });
  }
  private failed(query: Query, error: string, now: Date) {
    this.memory.store.db.prepare('UPDATE lark_personal_queries SET attemptAt=?,nextAt=?,error=? WHERE appId=? AND ownerId=? AND id=?')
      .run(now.getTime(), now.getTime() + POLL_MS, error, this.account!.appId, this.account!.openId, query.id);
  }
  private publishHealth() {
    if (!this.account) return;
    const projects = this.memory.store.db.prepare('SELECT DISTINCT projectId FROM lark_personal_queries WHERE appId=? AND ownerId=?').all(this.account.appId, this.account.openId);
    for (const row of projects) {
      const projectId = String(row.projectId); const stats = this.stats(projectId);
      this.memory.store.saveSyncState(`lark-user:${this.account.appId}:${this.account.openId}:${projectId}`, { projectId,
        ...(this.error || stats.queryFailed || stats.windowPending || stats.querySynced < stats.queryTotal ? { error: this.error || '最近 24 小时个人消息检索尚未完成或存在失败，自动整理等待检索完成' } : {}) });
    }
  }
}
