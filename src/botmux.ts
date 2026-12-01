import { z } from 'zod';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { MemoryService } from './service.js';
import { TurnResultCollector } from './turn-results.js';
import { writeFileSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';

const exec = promisify(execFile);
const id = z.string().min(1).max(160);
import { bindingSchema, botSchema, sessionSchema } from './automation-contract.js';
export { bindingSchema, botSchema, sessionSchema } from './automation-contract.js';
export const hookSchema = z.object({ event: z.enum(['prompt.submit', 'outbound.send', 'outbound.reply', 'turn.finished']),
  emittedAt: z.iso.datetime({ offset: true }), larkAppId: id, chatId: id,
  sessionId: id.optional(), messageId: id.optional(), turnId: id.optional(), dispatchAttempt: z.number().optional(),
  senderOpenId: id.optional(), content: z.string().max(128000).optional(), contentTruncated: z.boolean().optional(),
  msgType: z.string().optional(), terminalStatus: z.string().optional(), status: z.string().optional() });
export type BotmuxHook = z.infer<typeof hookSchema>;
export type Binding = z.infer<typeof bindingSchema>;
export type BotmuxSession = z.infer<typeof sessionSchema>;

// Sources remain data. Only explicit local UI or an authenticated Bot owner can bind a chat.
export class BotmuxConnector {
  readonly turns: TurnResultCollector;
  bots: z.infer<typeof botSchema>[] = [];
  sessions: BotmuxSession[] = [];
  error: string | null = null;
  observedAt: string | null = null;
  private probes: Record<string, string> = {};
  private checkedAt: string | null = null;
  constructor(readonly memory: MemoryService, readonly executable: string, private readonly socketPath?: string) {
    this.turns = new TurnResultCollector(memory);
    memory.store.db.exec(`CREATE TABLE IF NOT EXISTS botmux_bindings (
      appId TEXT NOT NULL, chatId TEXT NOT NULL, projectId TEXT NOT NULL REFERENCES projects(id),
      PRIMARY KEY(appId,chatId)
    ); CREATE TABLE IF NOT EXISTS botmux_events (
      id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id), data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS botmux_last_received (
      projectId TEXT PRIMARY KEY, receivedAt TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS botmux_source_written ON sources(projectId,observedAt DESC)
      WHERE origin IN ('botmux-feishu','botmux-session');
    CREATE INDEX IF NOT EXISTS botmux_source_received ON sources(projectId,occurredAt DESC)
      WHERE origin='botmux-feishu' AND id GLOB 'botmux:*';`);
  }
  bindings(): Binding[] {
    return this.memory.store.db.prepare('SELECT * FROM botmux_bindings ORDER BY appId,chatId').all() as unknown as Binding[];
  }
  bind(raw: Binding): void {
    const binding = bindingSchema.parse(raw);
    this.memory.store.project(binding.projectId);
    const previous = this.bindings().find(item => item.appId === binding.appId && item.chatId === binding.chatId);
    if (previous && previous.projectId !== binding.projectId) throw new Error('该对话已绑定其他项目，不能静默改变历史资料归属');
    this.memory.store.db.prepare('INSERT OR IGNORE INTO botmux_bindings(appId,chatId,projectId) VALUES(?,?,?)')
      .run(binding.appId, binding.chatId, binding.projectId);
    this.saveScope();
  }
  saveScope(): void {
    if (!this.socketPath) return;
    const path = join(dirname(this.socketPath), 'botmux-bindings.json');
    const temporary = `${path}.next`;
    writeFileSync(temporary, JSON.stringify(this.bindings()), { mode: 0o600 });
    renameSync(temporary, path);
  }
  async refresh(): Promise<void> {
    let parsed = false;
    try {
      const { stdout } = await exec(this.executable, ['observe'], { timeout: 10000, maxBuffer: 2 * 1024 * 1024 });
      const value = z.object({ daemons: z.array(z.object({ larkAppId: id,
        probe: z.object({ status: z.string() }), sessions: z.array(z.object({
          identity: z.object({ sessionId: id, larkAppId: id, chatId: z.string().optional(), botName: z.string().optional() }),
          cli: z.object({ id: z.string() }), workingDirectory: z.string().optional(), rawStatus: z.string(),
        })) })) }).parse(JSON.parse(stdout));
      this.probes = Object.fromEntries(value.daemons.map(d => [d.larkAppId, d.probe.status]));
      parsed = true;
      if (value.daemons.some(daemon => daemon.probe.status !== 'ok')) throw new Error('daemon unavailable');
      this.sessions = value.daemons.flatMap(daemon => daemon.sessions.map(session => ({
        id: session.identity.sessionId, appId: daemon.larkAppId, chatId: session.identity.chatId ?? '',
        name: session.identity.botName ?? daemon.larkAppId, cli: session.cli.id,
        cwd: session.workingDirectory ?? '', status: session.rawStatus,
      })));
      this.bots = value.daemons.map(daemon => ({ appId: daemon.larkAppId,
        name: this.sessions.find(session => session.appId === daemon.larkAppId)?.name ?? daemon.larkAppId,
        cli: this.sessions.find(session => session.appId === daemon.larkAppId)?.cli ?? '' }));
      this.observedAt = new Date().toISOString(); this.error = null;
    } catch { if (!parsed) this.probes = {}; this.error = '无法从 botmux daemon 核验状态；请检查 botmux 是否运行'; this.sessions = []; this.bots = []; }
    finally { this.checkedAt = new Date().toISOString(); }
  }
  ingest(raw: unknown): { captured: number; ignored?: string } {
    const event = hookSchema.parse(raw);
    const binding = this.bindings().find(item => item.appId === event.larkAppId && item.chatId === event.chatId);
    if (!binding) return { captured: 0, ignored: 'unbound-chat' };
    if (event.event === 'prompt.submit') {
      this.memory.store.db.prepare(`INSERT INTO botmux_last_received VALUES(?,?)
        ON CONFLICT(projectId) DO UPDATE SET receivedAt=MAX(receivedAt,excluded.receivedAt)`)
        .run(binding.projectId, new Date(event.emittedAt).toISOString());
    }
    if (event.contentTruncated) throw new Error('事件正文被截断，未将其当成完整资料');
    const eventKey = createHash('sha256').update(JSON.stringify([event.larkAppId, event.chatId,
      event.event, event.messageId ?? null, event.sessionId ?? null, event.turnId ?? null,
      event.dispatchAttempt ?? null, event.content ?? null])).digest('hex');
    const store = this.memory.store;
    if (store.db.prepare('SELECT 1 FROM botmux_events WHERE id=?').get(eventKey)) return { captured: 0 };
    let content = event.content?.trim() ?? '';
    // Cards may contain thinking sections. Do not import their raw structures.
    if (event.event !== 'prompt.submit' && event.msgType && event.msgType !== 'text') content = '';
    if (content.startsWith('{') && event.msgType === 'text') {
      const parsed = z.object({ text: z.string() }).safeParse(JSON.parse(content));
      if (parsed.success) content = parsed.data.text;
    }
    if (event.event === 'turn.finished') content = `智能体轮次结束，session=${event.sessionId ?? 'unknown'}，turn=${event.turnId ?? 'unknown'}，状态=${event.terminalStatus ?? event.status ?? 'unknown'}。此状态不代表任务成果已验证。`;
    if (!content) return { captured: 0, ignored: 'no-supported-text' };
    return store.atomic(() => {
      if (event.event === 'turn.finished' && event.sessionId && event.turnId) this.turns.queue({
        appId: event.larkAppId, chatId: event.chatId, sessionId: event.sessionId, turnId: event.turnId,
        dispatchAttempt: event.dispatchAttempt, projectId: binding.projectId,
      });
      const chunks = content.match(/[\s\S]{1,8000}/gu) ?? [];
      for (let index = 0; index < chunks.length; index++) {
        const body = chunks[index]!;
        if (!body.trim()) continue;
        this.memory.capture({ projectId: binding.projectId, content: body,
          sourceId: `botmux:${eventKey}:${index}`, origin: event.event === 'prompt.submit' ? 'botmux-feishu' : 'botmux-session',
          actor: event.event === 'prompt.submit' ? event.senderOpenId ?? 'unknown' : `agent:${event.larkAppId}`,
          occurredAt: event.emittedAt, locator: JSON.stringify({ appId: event.larkAppId, chatId: event.chatId,
            sessionId: event.sessionId, messageId: event.messageId, turnId: event.turnId, event: event.event, part: index + 1 }) });
      }
      store.db.prepare('INSERT INTO botmux_events(id,projectId,data) VALUES(?,?,?)')
        .run(eventKey, binding.projectId, JSON.stringify({ event: event.event, at: event.emittedAt,
          sessionId: event.sessionId, messageId: event.messageId }));
      return { captured: chunks.length };
    });
  }
  activity(projectId: string, appIds: string[]) {
    const db = this.memory.store.db;
    const recent = db.prepare(`SELECT MAX(t) AS lastReceivedAt FROM (
      SELECT receivedAt AS t FROM botmux_last_received WHERE projectId=?
      UNION ALL SELECT strftime('%Y-%m-%dT%H:%M:%fZ',MAX(occurredAt)) FROM sources
      WHERE projectId=? AND origin='botmux-feishu' AND id GLOB 'botmux:*')`).get(projectId, projectId);
    const saved = db.prepare(`SELECT MAX(observedAt) AS lastStoredAt FROM sources
      WHERE projectId=? AND origin IN ('botmux-feishu','botmux-session')`).get(projectId);
    const targets = [...new Set(appIds)];
    let daemonStatus = 'pending';
    if (this.checkedAt) {
      if (Date.now() - Date.parse(this.checkedAt) > 90_000) daemonStatus = 'stale';
      else if (!targets.length) daemonStatus = 'unconfigured';
      else if (targets.every(id => this.probes[id] === 'ok')) daemonStatus = 'online';
      else daemonStatus = 'unavailable';
    }
    return { daemonStatus, checkedAt: this.checkedAt, lastReceivedAt: recent?.lastReceivedAt ?? null,
      lastStoredAt: saved?.lastStoredAt ?? null };
  }

  state() { return { bots: this.bots, sessions: this.sessions, bindings: this.bindings(),
    error: this.error, observedAt: this.observedAt }; }
}
