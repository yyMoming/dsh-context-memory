import { z } from 'zod';
import type { BotReadAccess, ScheduledReadAccess } from './bot-memory.js';
import { botReadRequestSchema, botReadProjects, validateScheduledAccess } from './bot-memory.js';
import type { TaskService } from './tasks.js';
import { explicitTaskStatement } from './tasks.js';
import { taskProgress, taskStateSchema } from './task-state.js';
import { isoTime } from './types.js';

const requestSchema = z.object({ caller: botReadRequestSchema.shape.caller,
  operation: z.enum(['list', 'update']), args: z.object({ projectId: z.string().min(1).max(80).optional(), memoryId: z.string().min(1).max(80).optional(),
    sourceId: z.string().min(1).max(300).optional(), state: taskStateSchema.optional(), version: z.number().int().nonnegative().optional(), dueAt: z.string().nullable().optional() }).strict() }).strict();

/** Reading grants never implicitly grant status writes. Only the explicitly configured owner may update. */
export class BotTasks {
  private readonly scheduledAccess: ScheduledReadAccess[];
  constructor(private readonly tasks: () => TaskService, private readonly readAccess: BotReadAccess[], private readonly writeAccess: BotReadAccess[], scheduledAccess: ScheduledReadAccess[] = []) {
    this.scheduledAccess = validateScheduledAccess(readAccess, scheduledAccess);
    for (const entry of writeAccess) if (!entry.projectIds.length || entry.projectIds.some(id => !readAccess.some(read =>
      read.appId === entry.appId && read.ownerOpenId === entry.ownerOpenId && read.projectIds.includes(id)))) throw new Error('待办更新范围必须属于同一用户已授权的可读项目');
  }
  async handle(raw: unknown, signal?: AbortSignal) {
    const request = requestSchema.parse(raw);
    const { caller, args } = request;
    if (request.operation === 'update' && caller.source) throw new Error('定时任务只读，禁止自动更新待办');
    const grant = (request.operation === 'list' ? this.readAccess : this.writeAccess)
      .find(item => item.appId === caller.requestLarkAppId && item.ownerOpenId === caller.requestUserOpenId);
    if (!grant || args.projectId && !grant.projectIds.includes(args.projectId)) throw new Error('没有待办操作权限');
    const projects = request.operation === 'list'
      ? botReadProjects(caller, this.readAccess, this.scheduledAccess, args.projectId)
      : args.projectId ? [args.projectId] : grant.projectIds;
    const tasks = this.tasks();
    if (request.operation === 'list') {
      if (caller.source) return { tasks: projects.flatMap(id => tasks.list(id)), latestUserMessage: null };
      const latest = tasks.memory.store.db.prepare(`SELECT id,projectId,body,occurredAt FROM sources WHERE origin='botmux-feishu'
        AND actor=? AND json_extract(locator,'$.appId')=? AND id NOT IN (SELECT sourceId FROM revoked_sources)
        ORDER BY seq DESC LIMIT 1`).get(caller.requestUserOpenId, caller.requestLarkAppId);
      return { tasks: projects.flatMap(id => tasks.list(id)), latestUserMessage: latest && projects.includes(String(latest.projectId))
        ? { ...latest, body: String(latest.body).slice(0, 2000), truncated: String(latest.body).length > 2000 } : null };
    }
    if (!caller.turnId || !args.memoryId || !args.sourceId || args.state === undefined || args.version === undefined) throw new Error('缺少本轮身份、待办、版本或原始用户消息');
    const store = tasks.memory.store;
    const memory = store.memory(args.memoryId);
    if (!projects.includes(memory.projectId)) throw new Error('待办不在授权范围');
    const key = `bot-task:${caller.requestLarkAppId}:${caller.turnId}:${memory.id}:${args.state}`;
    if (store.db.prepare('SELECT 1 FROM task_events WHERE dedupe=?').get(key)) return taskProgress(store, memory);
    if (taskProgress(store, memory).version !== args.version) throw new Error('待办已变化，请先刷新状态');
    const source = store.source(args.sourceId);
    if (!source || source.origin !== 'botmux-feishu' || source.actor !== caller.requestUserOpenId || !projects.includes(source.projectId) ||
      store.db.prepare('SELECT 1 FROM revoked_sources WHERE sourceId=?').get(source.id)) throw new Error('必须引用本人的原始消息');
    if (!tasks.completeSource(source)) throw new Error('原始消息存在分片或修订，请用简短消息重新说明具体事项和进展');
    const locator = z.object({ appId: z.string(), part: z.number().optional() }).parse(JSON.parse(source.locator));
    if (locator.part && locator.part > 1) throw new Error('本条消息包含分片，请用一条简短消息说明具体待办和进展');
    if (locator.appId !== caller.requestLarkAppId) throw new Error('用户消息应用不匹配');
    const latest = store.db.prepare(`SELECT id FROM sources WHERE origin='botmux-feishu' AND actor=?
      AND json_extract(locator,'$.appId')=? ORDER BY seq DESC LIMIT 1`).get(caller.requestUserOpenId, caller.requestLarkAppId);
    if (latest?.id !== source.id || Date.now() - Date.parse(source.observedAt) > 600000) throw new Error('请用本轮最新消息说明要更新的事项');
    if (!explicitTaskStatement(source.body, args.state)) throw new Error('原始消息没有明确的状态更新要求，请补充具体事项和进展');
    const signals = await tasks.interpret(projects, [source], signal, true);
    const matched = signals.find(item => item.memoryId === memory.id && item.state === args.state);
    if (!matched) throw new Error('无法唯一关联这条待办，请说明具体项目和事项');
    if (args.dueAt !== undefined && (args.dueAt ? isoTime(args.dueAt) : null) !== (matched.dueAt ? isoTime(matched.dueAt) : null)) throw new Error('截止时间与本轮消息不一致，请明确新的时间');
    signal?.throwIfAborted();
    return tasks.set(memory.projectId, memory.id, args.state, { sourceId: source.id, version: args.version,
      dueAt: matched.dueAt, actor: 'owner-bot-message', dedupe: key });
  }
}
