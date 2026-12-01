import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { hookSchema, type BotmuxConnector } from './botmux.js';

export const defaultSocket = () => process.env.DSH_MEMORY_SOCKET || join(homedir(), '.dsh/context-memory/bridge.sock');

// Persist before attempting delivery. Only chats in the owner's saved allowlist can enter the inbox.
export async function enqueueEvent(raw: unknown, socket = defaultSocket()): Promise<string | undefined> {
  const event = hookSchema.parse(raw);
  const directory = dirname(socket);
  const bindings = JSON.parse(await readFile(join(directory, 'botmux-bindings.json'), 'utf8')) as Array<{ appId: string; chatId: string }>;
  if (!bindings.some(binding => binding.appId === event.larkAppId && binding.chatId === event.chatId)) return undefined;
  const parent = await lstat(directory);
  if (!parent.isDirectory() || parent.uid !== process.getuid?.() || (parent.mode & 0o077)) throw new Error('insecure inbox directory');
  const inbox = join(directory, 'botmux-inbox');
  await mkdir(inbox, { recursive: true, mode: 0o700 });
  const text = JSON.stringify(event);
  const key = createHash('sha256').update(text).digest('hex');
  const path = join(inbox, `${key}.json`);
  try { await writeFile(path, text, { mode: 0o600, flag: 'wx' }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  return path;
}

export async function drainInbox(connector: BotmuxConnector, socket: string): Promise<void> {
  const directory = join(dirname(socket), 'botmux-inbox');
  let files: string[];
  try { files = await readdir(directory); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  for (const file of files.filter(name => /^[a-f0-9]{64}\.json$/.test(name)).sort().slice(0, 100)) {
    const path = join(directory, file);
    try {
      const info = await lstat(path);
      if (!info.isFile() || info.size > 256000) throw new Error('invalid event file');
      connector.ingest(JSON.parse(await readFile(path, 'utf8')));
      await unlink(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      await rename(path, `${path}.rejected`);
      throw new Error('有事件未能收录，原文保留在 botmux-inbox 的 rejected 文件中');
    }
  }
}
