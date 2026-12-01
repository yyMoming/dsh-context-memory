import { callBridge } from './botmux-client.js';
import { enqueueEvent } from './event-inbox.js';
import { unlink } from 'node:fs/promises';

try {
  let size = 0; const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    const buffer = Buffer.from(chunk); size += buffer.length;
    if (size > 256000) throw new Error('hook too large');
    chunks.push(buffer);
  }
  const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const queued = await enqueueEvent(payload);
  if (queued) {
    try {
      await callBridge('/hook', payload);
      await unlink(queued).catch(error => { if (error.code !== 'ENOENT') throw error; });
    } catch { console.error('DSH 桥接暂不可用；事件已保存在本机收件箱，恢复后重试。'); }
  }
} catch (error) {
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
  console.error(code === 'ENOENT'
    ? '记忆绑定文件尚未生成；请重新启动 DSH 并检查对话绑定。事件尚未进入收件箱。'
    : '记忆事件收录失败；请检查事件格式或本机权限。正文和凭据不会写入此日志。');
  process.exitCode = 1;
}
