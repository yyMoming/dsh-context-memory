import { z } from 'zod';
import { taskStateSchema } from './task-state.js';
import { insightRecordSchema } from './automation-contract.js';
import { bindingSchema, botSchema, sessionSchema } from './automation-contract.js';
import { agentPresetSchema, agentRunSchema } from './automation-contract.js';
import { knowledgeRequest } from './knowledge-contract.js';
import type { KnowledgeRequest } from './knowledge-contract.js';
import { groupSummarySchema } from './lark-user-contract.js';
import { insightStatisticsSchema } from './statistics-contract.js';

const project = z.object({ id: z.string(), name: z.string(), cwd: z.string().nullable(), revision: z.number() });
const kind = z.enum(['fact', 'decision', 'todo', 'preference', 'note']);
const memory = z.object({
  id: z.string(), projectId: z.string(), kind, content: z.string(),
  status: z.enum(['active', 'archived', 'superseded']), verification: z.enum(['candidate', 'confirmed']),
  sourceIds: z.array(z.string()), expiresAt: z.string().nullable(),
  supersedesId: z.string().nullable(), updatedAt: z.string(),
});
const source = z.object({ seq: z.number(), id: z.string(), projectId: z.string(), origin: z.string(),
  locator: z.string(), actor: z.string(), body: z.string(), occurredAt: z.string(), observedAt: z.string() });
export const uiStateSchema = z.object({
  tasks: z.array(z.object({ memoryId: z.string(), projectId: z.string(), content: z.string(), verification: z.string(),
    state: taskStateSchema, owner: z.string(), dueAt: z.string().nullable(), evidenceSourceId: z.string().nullable(),
    evidenceUnavailable: z.boolean(), version: z.number(), updatedAt: z.string(), suggestions: z.array(z.object({
      id: z.string(), state: taskStateSchema, quote: z.string(), sourceId: z.string(), version: z.number(),
    })) })).default([]),
  taskReviewError: z.string().nullable().default(null),
  projects: z.array(project), projectId: z.string(), memories: z.array(memory),
  counts: z.object({ total: z.number(), active: z.number(), candidates: z.number(), sources: z.number(), pending: z.number() }),
  dreams: z.array(z.object({ date: z.string(), summary: z.string().optional(),
    summaries: z.array(z.string()).optional(), added: z.number().optional(), archived: z.number().optional(),
    processed: z.number().optional(), sourceIds: z.array(z.string()).optional(), complete: z.boolean().optional() })),
  dreamRunning: z.boolean(), dreamError: z.string().nullable(),
  insights: z.array(insightRecordSchema), insightRunning: z.boolean(), insightError: z.string().nullable(),
  botmux: z.object({ enabled: z.boolean(), bridgeOnline: z.boolean(), bridgeError: z.string().nullable(),
    daemonStatus: z.enum(['pending','online','unavailable','stale','unconfigured']).default('pending'),
    checkedAt: z.string().nullable().default(null), lastReceivedAt: z.string().nullable().default(null),
    lastStoredAt: z.string().nullable().default(null), bots: z.array(botSchema), sessions: z.array(sessionSchema), bindings: z.array(bindingSchema),
    error: z.string().nullable(), observedAt: z.string().nullable() }),
  agents: z.array(agentPresetSchema), agentRuns: z.array(agentRunSchema),
  turnImports: z.array(z.object({ id: z.string(), status: z.string(), sessionId: z.string(), turnId: z.string(), error: z.string().optional() })),
  userGroups: groupSummarySchema,
  statistics: insightStatisticsSchema,
  settings: z.object({ autoDream: z.boolean(), autoTaskFollowup: z.boolean().default(false), dreamTime: z.string(), timezone: z.string(), modelConfigured: z.boolean(),
    feishuEnabled: z.boolean(), ownerConfigured: z.boolean(), appIdConfigured: z.boolean(), appSecretConfigured: z.boolean(),
    watchedChats: z.array(z.object({ chatId: z.string(), projectId: z.string() })) }),
  sync: z.array(z.object({ id: z.string(), projectId: z.string(), checkpoint: z.string().optional(), error: z.string().optional() })),
});
export type UiState = z.infer<typeof uiStateSchema>;

const projectId = z.string().min(1).max(80);
const memoryId = z.string().min(1).max(80);
export const uiActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), projectId, name: z.string().min(1).max(120), cwd: z.string().max(2000).optional() }).strict(),
  z.object({ action: z.literal('capture'), projectId, content: z.string().min(1).max(16000) }).strict(),
  z.object({ action: z.literal('record'), projectId, content: z.string().min(1).max(4000), kind,
    verification: z.enum(['candidate', 'confirmed']) }).strict(),
  z.object({ action: z.literal('confirm'), projectId, memoryId }).strict(),
  z.object({ action: z.literal('archive'), projectId, memoryId }).strict(),
  z.object({ action: z.literal('restore'), projectId, memoryId }).strict(),
  z.object({ action: z.literal('dream'), projectId }).strict(),
  z.object({ action: z.literal('insight'), projectId }).strict(),
  z.object({ action: z.literal('botmuxRefresh'), projectId }).strict(),
  z.object({ action: z.literal('syncUserGroups'), projectId }).strict(),
  z.object({ action: z.literal('botmuxBind'), projectId, appId: z.string().min(1).max(160), chatId: z.string().min(1).max(160) }).strict(),
  z.object({ action: z.literal('configureAgent'), projectId, preset: agentPresetSchema }).strict(),
  z.object({ action: z.literal('runAgent'), projectId, presetId: z.string().min(1).max(80), task: z.string().min(1).max(4000) }).strict(),
  z.object({ action: z.literal('context'), projectId, task: z.string().max(1000) }).strict(),
]);
export type UiAction = z.infer<typeof uiActionSchema>;
export const uiActionResultSchema = z.object({ message: z.string(), text: z.string().optional(), state: uiStateSchema });
export type UiActionResult = z.infer<typeof uiActionResultSchema>;

const codec = (name: string, schema: z.ZodType) => ({
  mode: 'strict' as const, typeSymbol: `dsh-context-memory#${name}`, schema, create: () => schema,
});
const method = (name: string, parameters: Array<{ name: string; schema: z.ZodType }>, result: z.ZodType) => ({
  id: `dsh-context-memory#contextMemory/${name}`, service: 'contextMemory', namespace: 'contextMemory', method: name,
  invocation: { kind: 'direct' as const }, parameters: parameters.map(parameter => ({
    name: parameter.name, wire: parameter.name, source: 'json' as const, codec: codec(`${name}:${parameter.name}`, parameter.schema),
  })), result: codec(`${name}:result`, result),
});
export const UI_METHODS = [
  method('knowledge', [{ name: 'request', schema: knowledgeRequest }], z.string()),
  method('getState', [{ name: 'projectId', schema: z.string().max(80) }], uiStateSchema),
  method('act', [{ name: 'request', schema: uiActionSchema }], uiActionResultSchema),
  method('getSources', [{ name: 'projectId', schema: projectId }, { name: 'memoryId', schema: memoryId }], z.array(source)),
  method('getEvidence', [{ name: 'projectId', schema: projectId }, { name: 'sourceIds', schema: z.array(z.string().max(300)).max(20) }], z.array(source)),
];
export const UI_REMOTE = { package: 'dsh-context-memory', descriptors: UI_METHODS };
export const UI_HOST = { package: 'dsh-context-memory', face: 'host' as const, schemas: [],
  invocations: UI_METHODS, model: { services: [], events: [], objects: [] } };

type RemoteResult<T> = { ok: true; value: T } | { ok: false; error: { message?: string; code?: string } };
export interface MemoryRemote {
  knowledge(request: KnowledgeRequest): Promise<RemoteResult<string>>;
  getState(projectId: string): Promise<RemoteResult<UiState>>;
  act(request: UiAction): Promise<RemoteResult<UiActionResult>>;
  getSources(projectId: string, memoryId: string): Promise<RemoteResult<z.infer<typeof source>[]>>;
  getEvidence(projectId: string, sourceIds: string[]): Promise<RemoteResult<z.infer<typeof source>[]>>;
}
