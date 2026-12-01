import { z } from 'zod';
const count = z.number().int().nonnegative();
export const compositionSchema = z.object({ sent: count, mentioned: count, reply: count, other: count, total: count });
export type Composition = z.infer<typeof compositionSchema>;
export const insightStatisticsSchema = z.object({
  from: z.string(), to: z.string(), timezone: z.string(),
  messages: compositionSchema.extend({ groups: count, actors: count, invalidSources: count }),
  hourly: z.array(compositionSchema.extend({ from: z.string(), to: z.string() })).length(24),
  groups: z.array(compositionSchema.extend({ id: z.string(), name: z.string() })),
  memory: z.object({ sources: count, pendingSources: count, active: count, confirmed: count, candidates: count, todos: count }),
  agents: z.object({ total: count, starting: count, running: count, completed: count, failed: count, unknown: count,
    tasks: z.array(z.object({ id: z.string(), task: z.string(), state: z.string(), createdAt: z.string(), durationMs: z.number().nonnegative().nullable() })) }),
});
export type InsightStatistics = z.infer<typeof insightStatisticsSchema>;
