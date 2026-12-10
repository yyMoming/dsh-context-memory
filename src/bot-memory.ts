import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { KnowledgeService } from './knowledge.js';

const id = z.string().min(1).max(160);
export const botReadAccessSchema = z.object({ appId: id, ownerOpenId: id,
  projectIds: z.array(z.string().min(1).max(80)).min(1).max(20) }).strict();
export type BotReadAccess = z.infer<typeof botReadAccessSchema>;
export const scheduledReadAccessSchema = botReadAccessSchema.extend({ taskId: id });
export type ScheduledReadAccess = z.infer<typeof scheduledReadAccessSchema>;
const callerSchema = z.object({ requestLarkAppId: id, requestUserOpenId: id,
  senderType: z.literal('user'), source: z.literal('schedule_creator').optional(),
  taskId: id.optional(), turnId: id.optional() }).superRefine((caller, ctx) => {
    if (caller.source === 'schedule_creator' ? !caller.taskId || !caller.turnId : caller.taskId !== undefined) {
      ctx.addIssue({ code: 'custom', message: '定时读取需要可信任务和轮次标识' });
    }
  });
export const botReadRequestSchema = z.object({ caller: callerSchema, operation: z.enum(['status', 'search', 'context', 'source']),
  args: z.object({ projectId: z.string().min(1).max(80).optional(), query: z.string().min(1).max(2000).optional(),
    sourceId: z.string().min(1).max(300).optional() }).strict() }).strict();

export function validateScheduledAccess(access: BotReadAccess[], raw: ScheduledReadAccess[]) {
  const grants = z.array(scheduledReadAccessSchema).parse(raw);
  const keys = new Set<string>();
  for (const grant of grants) {
    const key = `${grant.appId}:${grant.ownerOpenId}:${grant.taskId}`;
    if (keys.has(key)) throw new Error('同一 Bot、用户和定时任务只能配置一次读取范围');
    keys.add(key);
    const parent = access.find(item => item.appId === grant.appId && item.ownerOpenId === grant.ownerOpenId);
    if (!parent || grant.projectIds.some(projectId => !parent.projectIds.includes(projectId))) {
      throw new Error('定时读取范围必须属于同一用户已授权的可读项目');
    }
  }
  return grants;
}

export function botReadProjects(caller: z.infer<typeof callerSchema>, access: BotReadAccess[], scheduled: ScheduledReadAccess[], projectId?: string) {
  const grant = (caller.source === 'schedule_creator' ? scheduled.filter(item => item.taskId === caller.taskId) : access)
    .find(item => item.appId === caller.requestLarkAppId && item.ownerOpenId === caller.requestUserOpenId);
  if (!grant) throw new Error('此 Bot、发起人或定时任务没有记忆读取授权');
  // Recheck the current parent grant as well; delegation cannot outlive a revoked scope.
  const parent = access.find(item => item.appId === grant.appId && item.ownerOpenId === grant.ownerOpenId);
  if (!parent || grant.projectIds.some(id => !parent.projectIds.includes(id))) throw new Error('读取授权已撤销');
  if (projectId && !grant.projectIds.includes(projectId)) throw new Error('请求的项目不在授权范围');
  return projectId ? [projectId] : [...new Set(grant.projectIds)];
}

/** Gateway-stamped caller identity is forwarded only by the local stdio adapter. */
export class BotMemoryReader {
  readonly access: BotReadAccess[];
  readonly scheduledAccess: ScheduledReadAccess[];
  constructor(private readonly knowledge: () => KnowledgeService, access: BotReadAccess[] = [], scheduledAccess: ScheduledReadAccess[] = []) {
    this.access = z.array(botReadAccessSchema).parse(access);
    this.scheduledAccess = validateScheduledAccess(this.access, scheduledAccess);
    const keys = this.access.map(item => `${item.appId}:${item.ownerOpenId}`);
    if (new Set(keys).size !== keys.length) throw new Error('同一 Bot 和用户只能配置一次读取范围');
    const store = this.knowledge().memory.store;
    for (const entry of this.access) for (const project of entry.projectIds) store.project(project);
    store.db.exec(`CREATE TABLE IF NOT EXISTS botmux_memory_reads (
      id TEXT PRIMARY KEY, appId TEXT NOT NULL, operation TEXT NOT NULL,
      projectIds TEXT NOT NULL, sourceIds TEXT NOT NULL, createdAt TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'im', taskId TEXT
    )`);
    const columns = store.db.prepare('PRAGMA table_info(botmux_memory_reads)').all().map(row => row.name);
    if (!columns.includes('source')) store.db.exec("ALTER TABLE botmux_memory_reads ADD COLUMN source TEXT NOT NULL DEFAULT 'im'");
    if (!columns.includes('taskId')) store.db.exec('ALTER TABLE botmux_memory_reads ADD COLUMN taskId TEXT');
  }

  commandProjects(appId: string, ownerOpenId: string, boundProject: string): string[] {
    const grant = this.access.find(item => item.appId === appId && item.ownerOpenId === ownerOpenId);
    return grant ? [...new Set(grant.projectIds)] : [boundProject];
  }

  agentProjects(appId: string, projectId: string): string[] {
    // This entry is used only by the local DSH management action, not by a remote caller.
    return [...new Set([projectId, ...this.access.filter(item => item.appId === appId).flatMap(item => item.projectIds)])];
  }

  async read(raw: unknown, signal?: AbortSignal): Promise<unknown> {
    const request = botReadRequestSchema.parse(raw);
    const { requestLarkAppId: appId } = request.caller;
    const projects = botReadProjects(request.caller, this.access, this.scheduledAccess, request.args.projectId);
    const knowledge = this.knowledge();
    const store = knowledge.memory.store;
    let result: unknown;
    let sourceIds: string[] = [];
    if (request.operation === 'status') {
      result = projects.map(projectId => {
        const project = store.project(projectId);
        const row = store.db.prepare(`SELECT COUNT(*) AS sources, MAX(observedAt) AS latestIngestAt,
          MAX(occurredAt) AS latestMessageAt, COALESCE(SUM(seq>(SELECT processedSeq FROM projects WHERE id=?)),0) AS pending FROM sources
          WHERE projectId=? AND id NOT IN (SELECT sourceId FROM revoked_sources)`).get(projectId, projectId)!;
        return { projectId, name: project.name, revision: project.revision, ...row };
      });
    } else if (request.operation === 'source') {
      const source = request.args.sourceId ? store.source(request.args.sourceId) : undefined;
      if (!source || !projects.includes(source.projectId) || store.db.prepare('SELECT 1 FROM revoked_sources WHERE sourceId=?').get(source.id)) {
        throw new Error('来源不存在、已撤回或不在授权范围');
      }
      // Apply the same archive/validity policy as retrieval before exposing an original source.
      if (!knowledge.retrieval.availableSource(source.projectId, source.id)) throw new Error('来源已归档或失效');
      sourceIds = [source.id];
      result = { ...source, body: source.body.slice(0, 16000), truncated: source.body.length > 16000 };
    } else {
      if (!request.args.query) throw new Error('请提供具体问题或任务');
      const evidence = await knowledge.retrieveAcross(projects, request.args.query, {}, signal);
      sourceIds = [...new Set(evidence.flatMap(hit => hit.sourceIds))];
      result = request.operation === 'search' ? { evidence } : { context: knowledge.formatContext(projects, evidence, 10000) };
    }
    signal?.throwIfAborted();
    store.db.prepare('INSERT INTO botmux_memory_reads(id,appId,operation,projectIds,sourceIds,createdAt,source,taskId) VALUES(?,?,?,?,?,?,?,?)').run(randomUUID(), appId,
      request.operation, JSON.stringify(projects), JSON.stringify(sourceIds), new Date().toISOString(), request.caller.source ?? 'im', request.caller.taskId ?? null);
    return { projects, generatedAt: new Date().toISOString(), data: result };
  }
}
