import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' });
const STOP = new Set(['的','了','是','在','和','与','我','你','我们','什么','怎么','如何','为什么','请','一下','上次','之前','the','a','an','is','was','what','how','why','to','of']);
export const digest = (text: string) => createHash('sha256').update(text).digest('hex');
export function redactSecrets(text: string): string {
  return text.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[已隐藏私钥]')
    .replace(/\b(?:sk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, '[已隐藏疑似凭据]')
    .replace(/((?:api[_-]?key|access[_-]?token|client[_-]?secret|password)\s*[:=]\s*["']?)([^\s"',;}]{12,})/gi, '$1[已隐藏疑似凭据]');
}

export function terms(text: string): string[] {
  const normalized = text.normalize('NFKC').toLowerCase();
  const words = [...segmenter.segment(normalized)].filter(part => part.isWordLike).map(part => part.segment);
  const identifiers = normalized.match(/[a-z0-9][a-z0-9_./:-]+/g) ?? [];
  return [...new Set([...words, ...identifiers])].filter(word => !STOP.has(word));
}

export function chunks(text: string, size = 600, overlap = 80): string[] {
  const points = [...text];
  const result: string[] = [];
  for (let start = 0; start < points.length; start += size - overlap) {
    result.push(points.slice(start, start + size).join(''));
    if (start + size >= points.length) break;
  }
  return result;
}

export function indexText(db: DatabaseSync, projectId: string, type: 'memory' | 'source', id: string, body: string): void {
  const old = db.prepare(`SELECT id FROM knowledge_chunks WHERE ${type === 'memory' ? 'memoryId' : 'sourceId'}=?`).all(id);
  const parts = chunks(body);
  // Equal content leaves expensive embeddings untouched, even after confirmation/status changes.
  const current = db.prepare(`SELECT contentHash FROM knowledge_chunks WHERE ${type === 'memory' ? 'memoryId' : 'sourceId'}=? ORDER BY ordinal`).all(id);
  if (current.length === parts.length && current.every((row, index) => row.contentHash === digest(parts[index]!))) return;
  for (const row of old) db.prepare('DELETE FROM knowledge_fts WHERE id=?').run(String(row.id));
  db.prepare(`DELETE FROM knowledge_chunks WHERE ${type === 'memory' ? 'memoryId' : 'sourceId'}=?`).run(id);
  parts.forEach((part, ordinal) => {
    const chunkId = `${type}:${id}:${ordinal}`;
    db.prepare('INSERT INTO knowledge_chunks VALUES(?,?,?,?,?,?,?)')
      .run(chunkId, projectId, type === 'memory' ? id : null, type === 'source' ? id : null, part, digest(part), ordinal);
    db.prepare('INSERT INTO knowledge_fts(id,terms) VALUES(?,?)').run(chunkId, terms(part).join(' '));
  });
}
