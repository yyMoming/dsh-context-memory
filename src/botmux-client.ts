import { request } from 'node:http';
import { join } from 'node:path';
import { homedir } from 'node:os';

export function callBridge(path: '/command' | '/hook' | '/read' | '/tasks', payload: unknown,
  options: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<unknown> {
  const socketPath = process.env.DSH_MEMORY_SOCKET || join(homedir(), '.dsh/context-memory/bridge.sock');
  return new Promise((resolve, reject) => {
    const raw = JSON.stringify(payload);
    const req = request({ socketPath, path, method: 'POST', signal: options.signal, headers: {
      'content-type': 'application/json', 'content-length': Buffer.byteLength(raw),
    } }, response => {
      const chunks: Buffer[] = []; let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > 256000) { response.destroy(new Error('response too large')); return; }
        chunks.push(chunk);
      });
      response.on('error', reject);
      response.on('end', () => {
        try {
          if (response.statusCode !== 200) throw new Error('记忆桥接拒绝了请求');
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch (error) { reject(error); }
      });
    });
    req.setTimeout(options.timeoutMs ?? (path === '/command' ? 120000 : 7000), () => req.destroy(new Error('记忆桥接超时')));
    req.on('error', reject); req.end(raw);
  });
}
