import { z } from 'zod';
import type { MemoryService } from './service.js';
import { agentRunSchema } from './automation-contract.js';
import type { Composition, InsightStatistics } from './statistics-contract.js';

const HOUR = 3600000;
const locatorSchema = z.object({ chatId: z.string().min(1), messageId: z.string().min(1),
  reason: z.enum(['sent', 'mentioned', 'reply']).optional() });
const empty = (): Composition => ({ sent: 0, mentioned: 0, reply: 0, other: 0, total: 0 });
const add = (counts: Composition, reason: 'sent' | 'mentioned' | 'reply' | 'other'): Composition =>
  ({ ...counts, [reason]: counts[reason] + 1, total: counts.total + 1 });

/** Local aggregates only. Never fetches additional messages or calls a model. */
export class InsightStatisticsService {
  constructor(private readonly memory: MemoryService, private readonly clock = () => new Date()) {}
  get(projectId: string): InsightStatistics {
    const now = this.clock(); const fromMs = now.getTime() - 24 * HOUR;
    const from = new Date(fromMs).toISOString(); const to = now.toISOString(); const db = this.memory.store.db;
    const available = `projectId=? AND id NOT IN (SELECT sourceId FROM revoked_sources)`;
    const rows = db.prepare(`SELECT id,locator,actor,occurredAt FROM sources WHERE ${available}
      AND origin='lark-user-personal' AND occurredAt>=? AND occurredAt<=? ORDER BY seq DESC`).all(projectId, from, to);
    const hourly = Array.from({ length: 24 }, (_, i) => ({ ...empty(),
      from: new Date(fromMs + i * HOUR).toISOString(), to: new Date(fromMs + (i + 1) * HOUR).toISOString() }));
    const groups = new Map<string, Composition & { id: string; name: string }>();
    const names = this.groupNames(projectId); const seen = new Set<string>(); const actors = new Set<string>();
    let counts = empty(); let invalidSources = 0;
    for (const row of rows) {
      let raw: unknown; try { raw = JSON.parse(String(row.locator)); } catch { invalidSources++; continue; }
      const parsed = locatorSchema.safeParse(raw);
      if (!parsed.success) { invalidSources++; continue; }
      const occurredAt = Date.parse(String(row.occurredAt));
      if (!Number.isFinite(occurredAt)) { invalidSources++; continue; }
      const locator = parsed.data;
      // A message can have multiple chunks and edited versions; count the newest available version once.
      const appId = String(row.id).startsWith('lark-personal:') ? String(row.id).split(':')[1]! : '';
      const chatKey = JSON.stringify([appId, locator.chatId]);
      const messageKey = JSON.stringify([appId, locator.chatId, locator.messageId]);
      if (seen.has(messageKey)) continue;
      seen.add(messageKey);
      const reason = locator.reason ?? 'other'; counts = add(counts, reason);
      const index = Math.min(23, Math.floor((occurredAt - fromMs) / HOUR));
      if (index >= 0 && index < 24) hourly[index] = { ...hourly[index]!, ...add(hourly[index]!, reason) };
      const previous = groups.get(chatKey) ?? { ...empty(), id: chatKey, name: names.get(chatKey) ?? locator.chatId };
      groups.set(chatKey, { ...previous, ...add(previous, reason) });
      if (row.actor && row.actor !== 'unknown') actors.add(String(row.actor));
    }
    const sourceCounts = db.prepare(`SELECT COUNT(*) AS total,SUM(CASE WHEN seq>(SELECT processedSeq FROM projects WHERE id=?) THEN 1 ELSE 0 END) AS pending
      FROM sources WHERE ${available}`).get(projectId, projectId);
    const memories = projectId ? this.memory.search(projectId) : [];
    return { from, to, timezone: this.memory.timezone,
      messages: { ...counts, groups: groups.size, actors: actors.size, invalidSources }, hourly,
      groups: [...groups.values()].toSorted((a, b) => b.total - a.total || a.id.localeCompare(b.id)),
      memory: { sources: Number(sourceCounts?.total ?? 0), pendingSources: Number(sourceCounts?.pending ?? 0),
        active: memories.length, confirmed: memories.filter(m => m.verification === 'confirmed').length,
        candidates: memories.filter(m => m.verification === 'candidate').length, todos: memories.filter(m => m.kind === 'todo').length },
      agents: this.agentStats(projectId, fromMs, now.getTime()) };
  }
  private groupNames(projectId: string): Map<string, string> {
    const db = this.memory.store.db;
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='lark_group_bindings'").get()) return new Map();
    const rows = db.prepare('SELECT appId,chatId,name FROM lark_group_bindings WHERE projectId=?').all(projectId);
    return new Map(rows.map(row => [JSON.stringify([String(row.appId), String(row.chatId)]), String(row.name)]));
  }
  private agentStats(projectId: string, from: number, to: number): InsightStatistics['agents'] {
    const db = this.memory.store.db;
    const rows = db.prepare("SELECT 1 FROM sqlite_master WHERE name='agent_runs'").get()
      ? db.prepare('SELECT data FROM agent_runs WHERE projectId=? ORDER BY rowid DESC').all(projectId) : [];
    const runs = rows.flatMap(row => {
      let raw: unknown; try { raw = JSON.parse(String(row.data)); } catch { return []; }
      const parsed = agentRunSchema.safeParse(raw); if (!parsed.success || parsed.data.projectId !== projectId) return [];
      const time = Date.parse(parsed.data.createdAt);
      return time >= from && time <= to ? [parsed.data] : [];
    });
    const count = (state: string) => runs.filter(run => run.state === state).length;
    return { total: runs.length, starting: count('starting'), running: count('running'), completed: count('completed'),
      failed: count('failed'), unknown: count('unknown'), tasks: runs.slice(0, 10).map(run => ({ id: run.id,
        task: run.task.slice(0, 180), state: run.state, createdAt: run.createdAt, durationMs: run.durationMs ?? null })) };
  }
}
