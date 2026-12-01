import { startFeishu as connectFeishu } from './feishu.js';
import type { BotRouter } from './bot.js';
import type { WatchedChat } from './feishu.js';

// Keep the entry name separate from the SDK-facing adapter for host integration tests.
export function startFeishu(router: BotRouter, config: {
  appId: string; appSecret: string; watchedChats: WatchedChat[]; onError: (message: string) => void;
}) {
  return connectFeishu({ router, service: router.service, ...config });
}
