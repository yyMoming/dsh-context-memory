import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import type { MemoryService } from './service.js';
import { digest, redactSecrets, chunks } from './text-index.js';
import { z } from 'zod';

export type Host = 'codex' | 'claude';
const MAX_BYTES = 8 * 1024 * 1024;
class SessionProjectMismatch extends Error {}
const messageSchema = z.object({ role: z.string().optional(), type: z.string().optional(), phase: z.string().optional(),
  cwd: z.string().optional(), content: z.unknown().optional() }).passthrough();
const sessionRow = z.object({ type: z.string().optional(), cwd: z.string().optional(), payload: messageSchema.optional(),
  message: messageSchema.optional(), timestamp: z.union([z.string(),z.number()]).optional(), isSidechain: z.boolean().optional() }).passthrough();
const textPartSchema = z.object({ type: z.string(), text: z.string().optional() }).passthrough();
export class SessionImporter {
  constructor(readonly memory: MemoryService) {}

  async file(projectId: string, host: Host, path: string) {
    const project = this.memory.store.project(projectId);
    const absolute = await realpath(path);
    if ((await stat(absolute)).size > MAX_BYTES) throw new Error('会话文件超过 8 MiB，请先按轮次拆分');
    const data = await readFile(absolute, 'utf8');
    const fingerprint = digest(data);
    const id = digest(`${projectId}:${host}:${absolute}`);
    const previous = this.memory.store.db.prepare('SELECT fingerprint FROM session_imports WHERE id=?').get(id);
    if (previous?.fingerprint === fingerprint) return { imported: 0, unchanged: true };
    const records = data.split('\n').filter(line => line.trim()).map(line => sessionRow.parse(JSON.parse(line)));
    // Verify session ownership before capturing any content, even if a watcher was misconfigured.
    const directories = records.flatMap(row => [row.cwd, row.type === 'session_meta' ? row.payload?.cwd : undefined]).filter(Boolean);
    if (!project.cwd || !directories.length || directories.some(cwd => resolve(String(cwd)) !== project.cwd)) throw new SessionProjectMismatch('会话工作目录与项目不一致或缺少可核验的目录');
    const messages = records.flatMap((row, index) => {
      const message = host === 'codex' && row.type === 'response_item' && row.payload?.type === 'message' ? row.payload
        : host === 'claude' && ['user','assistant'].includes(String(row.type)) ? row.message : undefined;
      if (!message || !['user','assistant'].includes(message.role ?? '') || message.phase === 'analysis' || row.isSidechain) return [];
      const content = typeof message.content === 'string' ? message.content : Array.isArray(message.content)
        ? message.content.flatMap(part => { const value = textPartSchema.safeParse(part);
          return value.success && ['text','input_text','output_text'].includes(value.data.type) ? [value.data.text ?? ''] : []; }).join('\n') : '';
      if (!content.trim()) return [];
      return [{ content, actor: String(message.role), index, occurredAt: typeof row.timestamp === 'string' ? row.timestamp : undefined }];
    });
    return this.memory.store.atomic(() => {
      let imported = 0;
      for (const message of messages) {
        for (const [part, original] of chunks(message.content, 8000, 0).entries()) {
          const content = redactSecrets(original);
          const sourceId = `session:${id}:${message.index}:${part}:${digest(content).slice(0, 16)}`;
          if (this.memory.store.source(sourceId)) continue;
          this.memory.capture({ projectId, sourceId, content, actor: message.actor,
            origin: `${host}-session${content === original ? '' : '-redacted'}`, locator: `${absolute}#record=${message.index}&part=${part}`, occurredAt: message.occurredAt });
          imported++;
        }
      }
      this.memory.store.db.prepare('INSERT OR REPLACE INTO session_imports VALUES(?,?,?,?,?,?)')
        .run(id, projectId, host, absolute, fingerprint, new Date().toISOString());
      return { imported, unchanged: false };
    });
  }

  async watch(projectId: string, host: Host, directory: string) {
    this.memory.store.project(projectId);
    const path = await realpath(directory);
    if (!(await stat(path)).isDirectory()) throw new Error('监听路径必须为目录');
    this.memory.store.db.prepare('INSERT OR REPLACE INTO session_watches VALUES(?,?,?,?,NULL)')
      .run(digest(`${projectId}:${host}:${path}`), projectId, host, path);
    return { projectId, host, directory: path };
  }

  async poll(signal?: AbortSignal) {
    for (const watch of this.memory.store.db.prepare('SELECT * FROM session_watches').all()) {
      signal?.throwIfAborted();
      try {
        const files = await sessionFiles(String(watch.directory));
        for (const file of files) {
          signal?.throwIfAborted();
          try { await this.file(String(watch.projectId), watch.host as Host, file); }
          catch (error) { if (!(error instanceof SessionProjectMismatch)) throw error; }
        }
        this.memory.store.db.prepare('UPDATE session_watches SET error=NULL WHERE id=?').run(String(watch.id));
      } catch { this.memory.store.db.prepare('UPDATE session_watches SET error=? WHERE id=?').run('会话采集未完成，请检查路径、目录归属和文件格式', String(watch.id)); }
    }
  }
}

async function sessionFiles(directory: string, depth = 0): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    if (entry.isFile() && entry.name.endsWith('.jsonl')) files.push(join(directory, entry.name));
    if (entry.isDirectory() && depth < 3) files.push(...await sessionFiles(join(directory, entry.name), depth + 1));
    if (files.length > 500) throw new Error('监听目录超过 500 个会话文件，请缩小目录范围');
  }
  return files;
}
