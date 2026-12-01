import { z } from 'zod';
import { request } from 'node:http';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { MemoryService } from './service.js';

const referenceSchema = z.object({ appId: z.string().regex(/^cli_[a-zA-Z0-9]+$/), chatId: z.string(),
  sessionId: z.string().min(1).max(160), turnId: z.string().min(1).max(160), dispatchAttempt: z.number().int().min(0).optional(),
  projectId: z.string(), queuedAt: z.number(), lastError: z.string().optional() });
type Reference = z.infer<typeof referenceSchema>;
const resultSchema = z.object({ status: z.enum(['ready', 'not_ready', 'unavailable', 'not_found']), reason: z.string().optional(),
  result: z.object({ ref: z.object({ botId: z.string(), sessionId: z.string(), turnId: z.string() }),
    source: z.object({ chatId: z.string() }), execution: z.object({ status: z.string() }),
    output: z.object({ status: z.string(), content: z.string().max(1024 * 1024).optional() }) }).optional() });

// Official read-only TurnResult API. Only final answer text is imported; no terminal scraping.
export class TurnResultCollector {
  constructor(private readonly memory: MemoryService,
    private readonly readResult: (reference: Reference) => Promise<unknown> = readTurnResult) {
    memory.store.db.exec(`CREATE TABLE IF NOT EXISTS botmux_turn_results (
      id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id), status TEXT NOT NULL, data TEXT NOT NULL
    );`);
  }
  queue(reference: Omit<Reference, 'queuedAt' | 'lastError'>): void {
    const value = referenceSchema.parse({ ...reference, queuedAt: Date.now() });
    const key = createHash('sha256').update(JSON.stringify([value.appId, value.sessionId, value.turnId, value.dispatchAttempt ?? null])).digest('hex');
    this.memory.store.db.prepare('INSERT OR IGNORE INTO botmux_turn_results(id,projectId,status,data) VALUES(?,?,?,?)')
      .run(key, value.projectId, 'pending', JSON.stringify(value));
  }
  states(projectId: string) {
    return this.memory.store.db.prepare('SELECT id,status,data FROM botmux_turn_results WHERE projectId=? ORDER BY rowid DESC LIMIT 30')
      .all(projectId).map(row => { const value = referenceSchema.parse(JSON.parse(String(row.data)));
        return { id: String(row.id), status: String(row.status), sessionId: value.sessionId, turnId: value.turnId,
          ...(value.lastError ? { error: value.lastError } : {}) }; });
  }
  async poll(): Promise<void> {
    const store = this.memory.store;
    const pending = store.db.prepare("SELECT id,data FROM botmux_turn_results WHERE status='pending' ORDER BY rowid LIMIT 50").all();
    for (const row of pending) {
      const reference = referenceSchema.parse(JSON.parse(String(row.data)));
      const update = (status: string) => store.db.prepare('UPDATE botmux_turn_results SET status=? WHERE id=?').run(status, String(row.id));
      if (Date.now() - reference.queuedAt > 14 * 60000) { update('expired'); continue; }
      try {
        const response = resultSchema.parse(await this.readResult(reference));
        if (response.status === 'not_ready') continue;
        if (response.status !== 'ready' || !response.result) { update(response.reason || response.status); continue; }
        const result = response.result;
        if (result.ref.botId !== reference.appId || result.ref.sessionId !== reference.sessionId ||
          result.ref.turnId !== reference.turnId || result.source.chatId !== reference.chatId) { update('identity_mismatch'); continue; }
        if (result.execution.status !== 'completed' || result.output.status !== 'available' || !result.output.content) {
          update(`output_${result.output.status}`); continue;
        }
        store.atomic(() => {
          const chunks = result.output.content!.match(/[\s\S]{1,8000}/gu) ?? [];
          chunks.forEach((content, index) => {
            if (content.trim()) this.memory.capture({ projectId: reference.projectId, content,
              sourceId: `botmux-turn:${String(row.id)}:${index}`, origin: 'botmux-session', actor: `agent:${reference.appId}`,
              locator: JSON.stringify({ appId: reference.appId, chatId: reference.chatId, sessionId: reference.sessionId,
                turnId: reference.turnId, dispatchAttempt: reference.dispatchAttempt, part: index + 1 }) });
          });
          update('imported');
        });
      } catch {
        store.db.prepare('UPDATE botmux_turn_results SET data=? WHERE id=?')
          .run(JSON.stringify({ ...reference, lastError: '读取最终答复失败，等待重试；超时后标记为 expired' }), String(row.id));
      }
    }
  }
}

export async function readTurnResult(reference: Reference): Promise<unknown> {
  const home = homedir();
  const recorded = await readFile(join(home, '.botmux/.data-dir'), 'utf8').catch(error => {
    if (error.code === 'ENOENT') return join(home, '.botmux/data');
    throw error;
  });
  const configured = process.env.SESSION_DATA_DIR || recorded.trim();
  const descriptor = z.object({ ipcPort: z.number().int().min(1024).max(65535) }).parse(JSON.parse(
    await readFile(join(configured, 'dashboard-daemons', `${reference.appId}.json`), 'utf8')));
  const secret = (await readFile(join(home, '.botmux/.dashboard-secret'), 'utf8')).trim();
  const pathname = `/api/sessions/${encodeURIComponent(reference.sessionId)}/turns/${encodeURIComponent(reference.turnId)}/result`;
  const query = reference.dispatchAttempt === undefined ? '' : `?dispatchAttempt=${reference.dispatchAttempt}`;
  const ts = String(Math.floor(Date.now() / 1000)); const nonce = randomBytes(8).toString('hex');
  const signature = createHmac('sha256', secret).update(`${ts}:${nonce}:GET ${pathname} ${descriptor.ipcPort}`).digest('base64url');
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: descriptor.ipcPort, path: pathname + query, method: 'GET',
      headers: { 'X-Botmux-Cli-Ts': ts, 'X-Botmux-Cli-Nonce': nonce, 'X-Botmux-Cli-Auth': signature } }, response => {
      let size = 0; const chunks: Buffer[] = [];
      response.on('data', chunk => { size += chunk.length; if (size > 2 * 1024 * 1024) response.destroy(new Error('result too large')); else chunks.push(chunk); });
      response.on('error', reject);
      response.on('end', () => {
        try { if (response.statusCode !== 200) throw new Error('result unavailable'); resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch (error) { reject(error); }
      });
    });
    req.setTimeout(5000, () => req.destroy(new Error('result timeout'))); req.on('error', reject); req.end();
  });
}
