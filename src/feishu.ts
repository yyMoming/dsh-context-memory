import * as lark from '@larksuiteoapi/node-sdk';
import { createHash } from 'node:crypto';
import type { BotRouter } from './bot.js';
import type { MemoryService } from './service.js';

export interface WatchedChat { chatId: string; projectId: string }
interface ChatMessage {
  message_id?: string; chat_id?: string; create_time?: string; update_time?: string;
  msg_type?: string; deleted?: boolean; root_id?: string; parent_id?: string; thread_id?: string;
  body?: { content: string }; sender?: { id: string; sender_type: string };
}
export interface HistoryPage { items: ChatMessage[]; hasMore: boolean; pageToken?: string }
export type FetchHistory = (chatId: string, start: string, end: string, pageToken?: string) => Promise<HistoryPage>;

const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 32);

export function messageText(content: string, type: string): string {
  if (type === 'text') {
    const value = JSON.parse(content) as { text?: unknown };
    if (typeof value.text !== 'string') throw new Error('飞书文本消息格式错误');
    return value.text;
  }
  // Preserve structured messages as source material without claiming to understand attachments.
  return `[${type}，仅收录结构，附件尚未解析]\n${content}`;
}

export function ingestChatMessage(service: MemoryService, projectId: string, chatId: string, message: ChatMessage): void {
  if (!message.message_id || !message.body || message.deleted) return;
  const text = messageText(message.body.content, message.msg_type ?? 'unknown');
  const locator = JSON.stringify({ chatId, messageId: message.message_id,
    threadId: message.thread_id, rootId: message.root_id, parentId: message.parent_id });
  if (!text.trim()) return;
  const chunks = text.match(/[\s\S]{1,8000}/gu) ?? [];
  for (let index = 0; index < chunks.length; index++) {
    const chunk = chunks[index]!;
    if (!chunk.trim()) continue;
    service.capture({ projectId, content: chunk, origin: 'feishu-group',
      locator: chunks.length === 1 ? locator : JSON.stringify({ source: JSON.parse(locator), part: index + 1, totalParts: chunks.length }),
      actor: message.sender?.id ?? 'unknown',
      sourceId: `feishu:${message.message_id}:${hash(text)}${chunks.length === 1 ? '' : `:part-${index + 1}`}`,
      occurredAt: new Date(Number(message.create_time)).toISOString() });
  }
}

export async function syncChat(service: MemoryService, watch: WatchedChat,
  fetchHistory: FetchHistory, now = new Date(), signal?: AbortSignal): Promise<void> {
  const key = `feishu-bot:${watch.chatId}`;
  const previous = service.store.syncState(key);
  if (previous && previous.projectId !== watch.projectId) throw new Error('会话已经归属其他项目，需明确处理旧同步记录后再调整');
  const end = String(Math.floor(now.getTime() / 1000));
  const start = String(Math.floor(previous?.checkpoint
    ? Number(previous.checkpoint) - 300 : now.getTime() / 1000 - 86400));
  let token: string | undefined;
  const seenTokens = new Set<string>();
  try {
    do {
      signal?.throwIfAborted();
      const page = await fetchHistory(watch.chatId, start, end, token);
      signal?.throwIfAborted();
      for (const item of page.items) ingestChatMessage(service, watch.projectId, watch.chatId, item);
      if (!page.hasMore) break;
      if (!page.pageToken || seenTokens.has(page.pageToken)) throw new Error('飞书历史消息分页不完整');
      seenTokens.add(page.pageToken);
      token = page.pageToken;
    } while (true);
    service.store.saveSyncState(key, { projectId: watch.projectId, checkpoint: end });
  } catch (error) {
    service.store.saveSyncState(key, { projectId: watch.projectId,
      ...(previous?.checkpoint ? { checkpoint: previous.checkpoint } : {}), error: '同步未完成，保留原检查点，等待重试' });
    throw error;
  }
}

export function startFeishu(options: {
  appId: string; appSecret: string; router: BotRouter; service: MemoryService;
  watchedChats: WatchedChat[]; onError: (message: string) => void;
}): { close: () => Promise<void>; sync: () => Promise<void> } {
  const { router, service, watchedChats, onError } = options;
  const logger = { error: () => onError('飞书 SDK 请求或连接异常'),
    warn: () => undefined, info: () => undefined, debug: () => undefined, trace: () => undefined };
  const client = new lark.Client({ appId: options.appId, appSecret: options.appSecret, logger });
  const socket = new lark.WSClient({ appId: options.appId, appSecret: options.appSecret, logger });
  const lifecycle = new AbortController();
  const pending = new Set<Promise<unknown>>();
  const dispatcher = new lark.EventDispatcher({}).register({
    'im.message.receive_v1': event => {
      const operation = (async () => {
        if (lifecycle.signal.aborted || event.sender.sender_type !== 'user') return;
        const message = event.message;
        if (message.chat_type === 'group') {
          const watch = watchedChats.find(item => item.chatId === message.chat_id);
          if (watch) ingestChatMessage(service, watch.projectId, watch.chatId, {
            ...message, msg_type: message.message_type, body: { content: message.content },
            sender: { id: event.sender.sender_id?.open_id ?? 'unknown', sender_type: 'user' },
          });
          return;
        }
        if (message.chat_type !== 'p2p' || event.sender.sender_id?.open_id !== router.ownerOpenId) return;
        let response: string | undefined;
        try {
          response = message.message_type !== 'text' ? '当前 Bot 指令仅支持文字；图片、文件和合并转发暂不解析。'
            : await router.handle({ id: message.message_id, userId: router.ownerOpenId,
              text: messageText(message.content, 'text'),
              occurredAt: new Date(Number(message.create_time)).toISOString() }, lifecycle.signal);
        } catch {
          response = '处理失败，记录未必已整理完成。请检查项目、指令参数或 dreaming 配置；可用 /状态 查看采集情况。';
          onError('飞书 Bot 指令处理失败');
        }
        if (!response || lifecycle.signal.aborted) return;
        const characters = [...response];
        for (let offset = 0; offset < characters.length; offset += 3000) {
          lifecycle.signal.throwIfAborted();
          const result = await client.im.message.reply({ path: { message_id: message.message_id },
            data: { msg_type: 'text', content: JSON.stringify({ text: characters.slice(offset, offset + 3000).join('') }),
              uuid: hash(`${message.message_id}:${offset}`) } });
          if (result.code !== 0) throw new Error('飞书回复未成功');
        }
      })();
      pending.add(operation);
      return operation.catch(() => onError('飞书事件处理或回复失败')).finally(() => pending.delete(operation));
    },
  });
  const startup = socket.start({ eventDispatcher: dispatcher });
  pending.add(startup);
  void startup.catch(() => onError('飞书长连接启动失败')).finally(() => pending.delete(startup));
  const fetchHistory: FetchHistory = async (chatId, start, end, pageToken) => {
    const result = await client.im.message.list({ params: { container_id_type: 'chat',
      container_id: chatId, start_time: start, end_time: end, sort_type: 'ByCreateTimeAsc',
      page_size: 50, page_token: pageToken, only_thread_root_messages: false } });
    if (result.code !== 0 || !result.data || typeof result.data.has_more !== 'boolean') {
      throw new Error('飞书历史消息读取失败或分页信息不完整');
    }
    return { items: result.data.items ?? [], hasMore: result.data.has_more,
      pageToken: result.data.page_token };
  };
  return {
    sync: async () => {
      for (const watch of watchedChats) {
        try { await syncChat(service, watch, fetchHistory, new Date(), lifecycle.signal); }
        catch { onError(`飞书会话 ${watch.chatId} 同步失败，未推进检查点`); }
      }
    },
    close: async () => {
      lifecycle.abort();
      socket.close();
      await Promise.allSettled([...pending]);
    },
  };
}
