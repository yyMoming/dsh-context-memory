import { z } from 'zod';
import { taskStateSchema } from './task-state.js';
const projectId = z.string().min(1).max(80);
const memoryId = z.string().min(1).max(80);
export const knowledgeRequest = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('status'), projectId }).strict(),
  z.object({ operation: z.literal('taskUpdate'), projectId, memoryId, state: taskStateSchema,
    note: z.string().min(1).max(2000), version: z.number().int().nonnegative(), dueAt: z.string().nullable().optional() }).strict(),
  z.object({ operation: z.literal('taskReview'), projectId, suggestionId: z.string().min(1).max(80), accept: z.boolean(), version: z.number().int().nonnegative() }).strict(),
  z.object({ operation: z.literal('taskReconcile'), projectId }).strict(),
  z.object({ operation: z.literal('ask'), projectId, question: z.string().min(1).max(2000), asOf: z.string().optional() }).strict(),
  z.object({ operation: z.literal('context'), projectId, question: z.string().min(1).max(2000) }).strict(),
  z.object({ operation: z.literal('index'), projectId }).strict(),
  z.object({ operation: z.literal('file'), projectId, path: z.string().min(1).max(2000), language: z.enum(['chinese','english']).optional() }).strict(),
  z.object({ operation: z.literal('url'), projectId, url: z.string().url().max(2000) }).strict(),
  z.object({ operation: z.literal('session'), projectId, host: z.enum(['codex','claude']), path: z.string().min(1).max(2000) }).strict(),
  z.object({ operation: z.literal('watch'), projectId, host: z.enum(['codex','claude']), path: z.string().min(1).max(2000) }).strict(),
  z.object({ operation: z.literal('feedback'), projectId, memoryId, kind: z.enum(['useful','incorrect','outdated']) }).strict(),
  z.object({ operation: z.literal('share'), projectId, memoryId, targetProjectId: projectId, enabled: z.boolean() }).strict(),
  z.object({ operation: z.literal('annotate'), projectId, memoryId, validFrom: z.string().optional(), validTo: z.string().nullable().optional(), category: z.enum(['knowledge','procedure']).optional(), pinned: z.boolean().optional() }).strict(),
  z.object({ operation: z.literal('task'), projectId, memoryId, owner: z.string().min(1).max(200), dueAt: z.string().nullable(), evidenceSourceId: z.string().optional() }).strict(),
  z.object({ operation: z.literal('acknowledge'), projectId, id: z.string().min(1).max(300) }).strict(),
  z.object({ operation: z.literal('procedure'), projectId, sourceIds: z.array(z.string().max(300)).min(1).max(10) }).strict(),
  z.object({ operation: z.literal('revoke'), projectId, sourceId: z.string().min(1).max(300), reason: z.string().min(1).max(1000) }).strict(),
  z.object({ operation: z.literal('export'), projectId }).strict(),
  z.object({ operation: z.literal('reminders'), projectId, enabled: z.boolean(), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) }).strict(),
]);
export type KnowledgeRequest = z.infer<typeof knowledgeRequest>;
