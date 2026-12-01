import { z } from 'zod';
import type { MemoryStore } from './store.js';
import type { Memory } from './types.js';

export const taskStates = ['needs_details', 'open', 'in_progress', 'blocked', 'completion_reported', 'done', 'cancelled'] as const;
export const taskStateSchema = z.enum(taskStates);
export type TaskState = z.infer<typeof taskStateSchema>;
export const TASK_LABELS: Record<TaskState, string> = { needs_details: '待补充信息', open: '待处理', in_progress: '进行中',
  blocked: '受阻', completion_reported: '完成待核实', done: '本人确认完成', cancelled: '已取消' };

export function taskProjectsUsingSource(store: MemoryStore, sourceId: string): string[] {
  const rows = store.db.prepare(`SELECT memoryId FROM memory_tasks WHERE evidenceSourceId=?
    UNION SELECT memoryId FROM task_suggestions WHERE sourceId=?`).all(sourceId, sourceId);
  return [...new Set(rows.flatMap(row => [store.memory(String(row.memoryId)).projectId,
    ...store.db.prepare('SELECT projectId FROM memory_grants WHERE memoryId=?').all(row.memoryId!).map(grant => String(grant.projectId))]))];
}

export function taskProgress(store: MemoryStore, memory: Memory) {
  const row = store.db.prepare('SELECT * FROM task_progress WHERE memoryId=?').get(memory.id);
  const old = store.db.prepare('SELECT * FROM memory_tasks WHERE memoryId=?').get(memory.id);
  let state: TaskState = row ? taskStateSchema.parse(row.state) : old?.state === 'done' ? 'done'
    : /未说明|具体.{0,12}不明|对象不明|尚不明确/.test(memory.content) ? 'needs_details' : 'open';
  const evidenceSourceId = (row?.evidenceSourceId ?? old?.evidenceSourceId ?? null) as string | null;
  const evidence = evidenceSourceId ? store.source(evidenceSourceId) : undefined;
  const evidenceUnavailable = (state === 'done' || state === 'cancelled') && (!evidence ||
    Boolean(store.db.prepare('SELECT 1 FROM revoked_sources WHERE sourceId=?').get(evidenceSourceId!)));
  if (evidenceUnavailable) state = state === 'cancelled' ? 'needs_details' : 'completion_reported';
  if (state !== 'done' && state !== 'cancelled' && store.db.prepare(`SELECT 1 FROM task_suggestions
    WHERE memoryId=? AND status='pending' AND state='done' AND sourceId NOT IN (SELECT sourceId FROM revoked_sources)`)
    .get(memory.id)) state = 'completion_reported';
  return { memoryId: memory.id, projectId: memory.projectId, content: memory.content, verification: memory.verification,
    state, owner: String(row?.owner ?? old?.owner ?? ''), dueAt: (row?.dueAt ?? old?.dueAt ?? null) as string | null,
    evidenceSourceId, evidenceUnavailable, version: Number(row?.version ?? 0),
    updatedAt: String(row?.updatedAt ?? memory.updatedAt) };
}
