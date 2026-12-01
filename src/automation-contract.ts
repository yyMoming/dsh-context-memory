import { z } from 'zod';
export const insightSchema = z.object({
  summary: z.string().min(1).max(3000),
  findings: z.array(z.object({
    kind: z.enum(['progress', 'risk', 'conflict', 'question', 'next_action']),
    content: z.string().min(1).max(1500),
    sourceIds: z.array(z.string()).min(1).max(20),
  }).strict()).max(20),
}).strict();
export const insightRecordSchema = insightSchema.extend({ id: z.string(), projectId: z.string(),
  revision: z.number(), createdAt: z.string(), sourceCount: z.number(), omittedSources: z.number() });
export type InsightRecord = z.infer<typeof insightRecordSchema>;
const id = z.string().min(1).max(160);
export const bindingSchema = z.object({ appId: id, chatId: id, projectId: id });
export const sessionSchema = z.object({ id, appId: id, chatId: z.string(), name: z.string(),
  cli: z.string(), cwd: z.string(), status: z.string() });
export const botSchema = z.object({ appId: id, name: z.string(), cli: z.string() });
export const agentPresetSchema = z.object({ id: z.string().min(1).max(80), projectId: z.string().min(1).max(80),
  appId: z.string().min(1).max(160), name: z.string().min(1).max(100), role: z.string().min(1).max(4000) }).strict();
export const agentRunSchema = z.object({ id: z.string(), projectId: z.string(), presetId: z.string(), task: z.string(),
  sessionId: z.string().optional(), triggerId: z.string().optional(),
  state: z.enum(['starting', 'running', 'completed', 'failed', 'unknown']), createdAt: z.string(),
  finishedAt: z.string().optional(), durationMs: z.number().nonnegative().optional(), error: z.string().optional() });
