import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { callBridge } from './botmux-client.js';

const token = process.env.BOTMUX_PLUGIN_CARD_ACTION_TOKEN;
if (!token) throw new Error('缺少 botmux 宿主回调凭据');
const port = Number(process.env.PORT || 19846);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('无效端口');
createServer(async (request, response) => {
  response.setHeader('content-type', 'application/json; charset=utf-8');
  if (request.method === 'GET' && request.url === '/health') { response.end('{"ok":true}'); return; }
  const supplied = Buffer.from(request.headers.authorization ?? '');
  const expected = Buffer.from(`Bearer ${token}`);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) { response.writeHead(401).end('{}'); return; }
  if (request.method !== 'POST' || request.url !== '/botmux/commands/v1') { response.writeHead(404).end('{}'); return; }
  try {
    let size = 0; const chunks: Buffer[] = [];
    for await (const chunk of request) {
      const buffer = Buffer.from(chunk); size += buffer.length;
      if (size > 64000) throw new Error('payload too large');
      chunks.push(buffer);
    }
    const result = await callBridge('/command', JSON.parse(Buffer.concat(chunks).toString('utf8')));
    response.end(JSON.stringify(result));
  } catch {
    // Botmux should deliver a useful, non-sensitive failure instead of falling back to an Agent.
    response.end(JSON.stringify({ schemaVersion: 1, reply: { text: '记忆中心暂不可用。请打开 DSH，确认记忆插件和 botmux 桥接已启用，再重试。' } }));
  }
}).listen(port, '127.0.0.1');
