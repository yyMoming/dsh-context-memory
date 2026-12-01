import { z } from 'zod';

export const larkAccountSchema = z.object({ profile: z.string().min(1).max(160), appId: z.string().min(1).max(160),
  openId: z.string().min(1).max(160), name: z.string().max(120).default('') }).strict();
export type LarkAccount = z.infer<typeof larkAccountSchema>;
export const groupPlanSchema = z.object({ paginationComplete: z.literal(true), projectId: z.string().min(1).max(80),
  groups: z.array(z.object({ chat_id: z.string().regex(/^oc_[a-zA-Z0-9]+$/), name: z.string().max(500),
    chat_mode: z.literal('group'), chat_status: z.enum(['normal', 'dissolved_save', 'dissolved']), external: z.boolean().optional() })).max(100000) });
export const groupSummarySchema = z.object({ enabled: z.boolean(), running: z.boolean(), accountName: z.string(),
  error: z.string().nullable(), total: z.number(), active: z.number(), archived: z.number(), synced: z.number(),
  failed: z.number(), blocked: z.number(), captured: z.number(), threads: z.number(),
  queryTotal: z.number(), querySynced: z.number(), queryFailed: z.number(), windowHours: z.literal(24),
  items: z.array(z.object({ chatId: z.string(), name: z.string(), status: z.string(), checkpoint: z.string(),
    lastSuccessAt: z.string().nullable(), error: z.string().nullable() })) });
export type GroupSummary = z.infer<typeof groupSummarySchema>;

export const rawMessageSchema = z.object({ message_id: z.string().min(1).max(160), chat_id: z.string().optional(),
  create_time: z.string().regex(/^\d{10,16}$/), update_time: z.string().optional(), msg_type: z.string(),
  deleted: z.boolean().optional(), thread_id: z.string().max(160).optional(), root_id: z.string().optional(), parent_id: z.string().optional(),
  body: z.object({ content: z.string().max(1024 * 1024) }).optional(),
  mentions: z.array(z.object({ id: z.string(), key: z.string().optional() })).optional(),
  sender: z.object({ id: z.string(), name: z.string().optional(), sender_type: z.string().optional(),
    open_bot_id: z.string().optional() }).optional() });
export const rawPageSchema = z.object({ has_more: z.boolean(), page_token: z.string().max(4000).optional(),
  items: z.array(rawMessageSchema).max(200).default([]) });
export type RawPage = z.infer<typeof rawPageSchema>;
export type RawMessage = z.infer<typeof rawMessageSchema>;
export const searchPageSchema = z.object({ has_more: z.boolean(), page_token: z.string().max(4000).optional(),
  items: z.array(z.object({ meta_data: z.object({ message_id: z.string().min(1).max(160), chat_id: z.string(),
    from_id: z.string(), create_time: z.string(), is_p2p_chat: z.boolean() }) })).max(50).default([]) });
export type SearchPage = z.infer<typeof searchPageSchema>;
export interface PersonalSearchRequest { mode: 'sent' | 'mentioned'; ownerId: string; chatIds: string[];
  start: string; end: string; pageToken?: string }

export interface LarkPageRequest {
  containerType: 'chat' | 'thread'; containerId: string; start: string; end: string; pageToken?: string;
}
export interface LarkUserApi {
  verify(signal?: AbortSignal): Promise<LarkAccount>;
  page(request: LarkPageRequest, signal?: AbortSignal): Promise<RawPage>;
  search(request: PersonalSearchRequest, signal?: AbortSignal): Promise<SearchPage>;
  messages(ids: string[], signal?: AbortSignal): Promise<RawMessage[]>;
}
