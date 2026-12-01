import { execFile } from 'node:child_process';
import { z } from 'zod';
import { rawPageSchema, rawMessageSchema, searchPageSchema } from './lark-user-contract.js';
import type { LarkAccount, LarkUserApi, LarkPageRequest } from './lark-user-contract.js';

export class LarkReadError extends Error {
  constructor(readonly category: 'account' | 'permission' | 'restricted' | 'request' | 'format') { super(`lark read: ${category}`); }
}

export function createLarkUserApi(executable: string, profile: string, nodeExecutable?: string): LarkUserApi {
  async function call(args: string[], signal?: AbortSignal): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      const child = execFile(nodeExecutable || executable, [...(nodeExecutable ? [executable] : []), '--profile', profile, ...args], { signal, timeout: 30000,
        maxBuffer: 4 * 1024 * 1024, env: { ...process.env,
          LARKSUITE_CLI_NO_UPDATE_NOTIFIER: '1', LARKSUITE_CLI_NO_SKILLS_NOTIFIER: '1' } }, (error, stdout, stderr) => {
        try {
          const value = JSON.parse(error ? stderr : stdout) as Record<string, unknown>;
          if (error || (args[0] === 'auth' ? value.verified !== true : value.ok !== true)) {
            const detail = value.error as { type?: string; code?: number | string } | undefined;
            reject(new LarkReadError(String(detail?.code) === '231203' ? 'restricted' : detail?.type === 'authorization' ? 'permission' : 'request')); return;
          }
          resolve(value);
        } catch { reject(new LarkReadError(error ? 'request' : 'format')); }
      });
      child.stdin?.end();
    });
  }
  return {
    async search(request, signal) {
      const time = (value: string) => new Date(Number(value) * 1000 + 8 * 3600000).toISOString().slice(0, 19) + '+08:00';
      const response = await call(['api', 'POST', '/open-apis/im/v1/messages/search', '--as', 'user',
        '--params', JSON.stringify({ page_size: '50', ...(request.pageToken ? { page_token: request.pageToken } : {}) }),
        '--data', JSON.stringify({ query: '', filter: { chat_type: 'group', chat_ids: request.chatIds,
          ...(request.mode === 'sent' ? { from_ids: [request.ownerId] } : { is_at_me: true }),
          time_range: { start_time: time(request.start), end_time: time(request.end) } } }), '--format', 'json'], signal);
      if (response.identity !== 'user') throw new LarkReadError('account');
      return searchPageSchema.parse(response.data);
    },
    async messages(ids, signal) {
      if (!ids.length || ids.length > 50) throw new LarkReadError('format');
      const response = await call(['api', 'GET', '/open-apis/im/v1/messages/mget', '--as', 'user',
        '--params', JSON.stringify({ message_ids: ids, with_sender_name: true }), '--format', 'json'], signal);
      if (response.identity !== 'user') throw new LarkReadError('account');
      return z.object({ items: z.array(rawMessageSchema).max(50) }).parse(response.data).items;
    },
    async verify(signal): Promise<LarkAccount> {
      const response = await call(['auth', 'status', '--json', '--verify'], signal);
      const value = z.object({ verified: z.literal(true), appId: z.string(), identities: z.object({ user: z.object({
        available: z.literal(true), openId: z.string(), userName: z.string().optional(),
      }) }) }).safeParse(response);
      if (!value.success) throw new LarkReadError('account');
      return { profile, appId: value.data.appId, openId: value.data.identities.user.openId,
        name: value.data.identities.user.userName ?? '' };
    },
    async page(request: LarkPageRequest, signal) {
      const params = { container_id_type: request.containerType, container_id: request.containerId,
        ...(request.containerType === 'chat' ? { start_time: request.start, end_time: request.end } : {}),
        sort_type: request.containerType === 'thread' ? 'ByCreateTimeDesc' : 'ByCreateTimeAsc',
        page_size: 50, ...(request.pageToken ? { page_token: request.pageToken } : {}) };
      const response = await call(['api', 'GET', '/open-apis/im/v1/messages', '--as', 'user',
        '--params', JSON.stringify(params), '--format', 'json'], signal);
      if (response.identity !== 'user') throw new LarkReadError('account');
      const parsed = rawPageSchema.safeParse(response.data);
      if (!parsed.success) throw new LarkReadError('format');
      return parsed.data;
    },
  };
}
