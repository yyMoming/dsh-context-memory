import type { MemoryStore } from './store.js';
import type { Memory } from './types.js';
import { taskProgress } from './task-state.js';
import { isoTime, nonEmpty } from './types.js';
import { terms } from './text-index.js';
import type { Embedder } from './local-embedding.js';

export interface SearchOptions { asOf?: string; limit?: number; confirmedOnly?: boolean }
export interface Hit {
  id: string; projectId: string; body: string; memoryId: string | null; sourceIds: string[];
  verification: 'candidate' | 'confirmed' | 'source'; score: number;
  lexical: boolean; similarity: number | null; validFrom: string; validTo: string | null;
  task?: { owner: string; dueAt: string | null; state: string; evidenceSourceId: string | null };
  relatedTasks?: Array<{ memoryId: string; owner: string; dueAt: string | null; state: string; evidenceSourceId: string | null }>;
}
type Chunk = { id: string; projectId: string; body: string; memoryId: string | null; sourceId: string | null; contentHash: string };

export class Retrieval {
  constructor(readonly store: MemoryStore, readonly embedder?: Embedder) {}

  availableSourceIds(projectId: string): Set<string> {
    return new Set(this.eligible(projectId).filter(hit => !hit.memoryId).flatMap(hit => hit.sourceIds));
  }

  availableSource(projectId: string, sourceId: string): boolean {
    return this.eligible(projectId).some(hit => hit.sourceIds.includes(sourceId));
  }

  private eligible(projectId: string, options: SearchOptions = {}): Hit[] {
    this.store.project(projectId);
    const when = options.asOf ? isoTime(options.asOf) : new Date().toISOString();
    const rows = this.store.db.prepare(`SELECT c.* FROM knowledge_chunks c WHERE c.projectId=? OR
      c.memoryId IN (SELECT memoryId FROM memory_grants WHERE projectId=?)`).all(projectId, projectId) as unknown as Chunk[];
    return rows.flatMap<Hit>(row => {
      if (row.memoryId) {
        const memory = this.store.memory(row.memoryId);
        const detail = this.store.db.prepare('SELECT * FROM memory_details WHERE memoryId=?').get(memory.id)!;
        const revoked = this.store.db.prepare(`SELECT 1 FROM memory_evidence e JOIN revoked_sources r ON r.sourceId=e.sourceId WHERE e.memoryId=?`).get(memory.id);
        if (revoked || memory.status === 'archived' || (!options.asOf && memory.status !== 'active') ||
          String(detail.validFrom) > when || (detail.validTo && String(detail.validTo) <= when) ||
          (memory.expiresAt && memory.expiresAt <= when) || (options.confirmedOnly && memory.verification !== 'confirmed')) return [];
        const task = memory.kind === 'todo' ? taskProgress(this.store, memory) : undefined;
        return [{ ...row, sourceIds: memory.sourceIds, verification: memory.verification, ...(task ? { task } : {}),
          score: 0, lexical: false, similarity: null, validFrom: String(detail.validFrom), validTo: detail.validTo as string | null }];
      }
      if (!row.sourceId || options.confirmedOnly) return [];
      const source = this.store.source(row.sourceId)!;
      if (source.occurredAt > when || this.store.db.prepare('SELECT 1 FROM revoked_sources WHERE sourceId=?').get(source.id)) return [];
      // Keep original detail alongside a usable summary. If every derived memory is inactive,
      // do not let the raw source resurrect an archived or superseded statement.
      const linked = this.store.db.prepare('SELECT memoryId FROM memory_evidence WHERE sourceId=?').all(source.id);
      if (linked.length && !linked.some(item => {
        const memory = this.store.memory(String(item.memoryId));
        const detail = this.store.db.prepare('SELECT validFrom,validTo FROM memory_details WHERE memoryId=?').get(memory.id)!;
        return memory.status !== 'archived' && (options.asOf || memory.status === 'active') && String(detail.validFrom) <= when &&
          (!detail.validTo || String(detail.validTo) > when) && (!memory.expiresAt || memory.expiresAt > when);
      })) return [];
      return [{ ...row, sourceIds: [source.id], verification: 'source' as const,
        score: 0, lexical: false, similarity: null, validFrom: source.occurredAt, validTo: null }];
    });
  }

  lexical(projectId: string, query: string, options: SearchOptions = {}): Hit[] {
    const tokens = terms(nonEmpty(query, '查询', 2000)).slice(0, 48);
    if (!tokens.length) return [];
    const eligible = new Map(this.eligible(projectId, options).map(hit => [hit.id, hit]));
    const match = tokens.map(token => `"${token.replaceAll('"', '""')}"`).join(' OR ');
    // Scope filtering happens before LIMIT, so another project's popular terms cannot crowd this out.
    const rows = this.store.db.prepare(`SELECT f.id,bm25(knowledge_fts) AS rank FROM knowledge_fts f
      JOIN knowledge_chunks c ON c.id=f.id WHERE knowledge_fts MATCH ? AND (c.projectId=? OR
      c.memoryId IN (SELECT memoryId FROM memory_grants WHERE projectId=?)) ORDER BY rank,c.memoryId IS NULL`).all(match, projectId, projectId);
    return rows.flatMap((row, rank) => {
      const hit = eligible.get(String(row.id));
      return hit ? [{ ...hit, score: 1 / (60 + rank + 1), lexical: true }] : [];
    }).slice(0, options.limit ?? 20);
  }

  async index(projectId: string, options: SearchOptions = {}, signal?: AbortSignal) {
    if (!this.embedder) throw new Error('尚未配置本地 embedding，不能执行语义检索');
    const eligible = this.eligible(projectId, options);
    const missing = eligible.filter(hit => !this.store.db.prepare(`SELECT 1 FROM knowledge_vectors v JOIN knowledge_chunks c
      ON c.id=v.chunkId WHERE v.chunkId=? AND v.model=? AND v.contentHash=c.contentHash`).get(hit.id, this.embedder!.id));
    for (let start = 0; start < missing.length; start += 8) {
      signal?.throwIfAborted();
      const batch = missing.slice(start, start + 8);
      const hashes = batch.map(hit => String(this.store.db.prepare('SELECT contentHash FROM knowledge_chunks WHERE id=?').get(hit.id)!.contentHash));
      const vectors = await this.embedder.encode(batch.map(hit => hit.body), 'passage');
      signal?.throwIfAborted();
      if (vectors.length !== batch.length) throw new Error('embedding 数量错误');
      this.store.atomic(() => batch.forEach((hit, i) => {
        const vector = checkedVector(vectors[i]!);
        const current = this.store.db.prepare('SELECT contentHash FROM knowledge_chunks WHERE id=?').get(hit.id);
        if (!current || current.contentHash !== hashes[i]) throw new Error('索引期间资料发生变化，请重试');
        this.store.db.prepare('INSERT OR REPLACE INTO knowledge_vectors VALUES(?,?,?,?,?)')
          .run(hit.id, this.embedder!.id, hashes[i]!, vector.length, Buffer.from(vector.buffer));
      }));
    }
    return { indexed: missing.length, total: eligible.length, model: this.embedder.id };
  }

  async search(projectId: string, query: string, options: SearchOptions = {}, signal?: AbortSignal): Promise<Hit[]> {
    nonEmpty(query, '查询', 2000);
    if (!this.embedder) throw new Error('语义检索需要本地模型，请先运行 model-install');
    await this.index(projectId, options, signal);
    const [raw] = await this.embedder.encode([query], 'query');
    signal?.throwIfAborted();
    const vector = checkedVector(raw!);
    // Re-read eligibility after awaits: revocation/grants/time changes must take effect immediately.
    const eligible = this.eligible(projectId, options);
    const semantic = eligible.map(hit => {
      const row = this.store.db.prepare('SELECT vector,dimensions FROM knowledge_vectors WHERE chunkId=? AND model=?').get(hit.id, this.embedder!.id);
      if (!row) return { ...hit, similarity: null };
      if (Number(row.dimensions) !== vector.length) throw new Error('向量维度不一致，请重建索引');
      const stored = Buffer.from(row.vector as Uint8Array);
      const values = Array.from({ length: vector.length }, (_, i) => stored.readFloatLE(i * 4));
      return { ...hit, similarity: values.reduce((score, value, i) => score + value * vector[i]!, 0) };
    }).filter(hit => hit.similarity !== null).toSorted((a, b) => b.similarity! - a.similarity! || Number(a.verification === 'source') - Number(b.verification === 'source'));
    const lexical = uniqueEvidence(this.lexical(projectId, query, { ...options, limit: 120 }));
    const scores = new Map<string, Hit>();
    [lexical.slice(0, 60), uniqueEvidence(semantic).slice(0, 60)].forEach(list => list.forEach((hit, rank) => {
      const key = [...hit.sourceIds].sort().join(':');
      const previous = scores.get(key);
      const representative = previous?.lexical && !hit.lexical ? previous : hit;
      scores.set(key, { ...representative, task: hit.task ?? previous?.task, lexical: hit.lexical || previous?.lexical || false,
        similarity: hit.similarity ?? previous?.similarity ?? null, score: (previous?.score ?? 0) + 1 / (61 + rank) });
    }));
    const ordered = [...scores.values()].toSorted((a, b) => b.score - a.score || (b.similarity ?? -1) - (a.similarity ?? -1) ||
      Number(a.verification === 'source') - Number(b.verification === 'source') || a.id.localeCompare(b.id));
    return uniqueEvidence(ordered).slice(0, Math.min(50, Math.max(1, options.limit ?? 10))).map(hit => ({ ...hit,
      relatedTasks: eligible.filter(item => item.memoryId && item.task && (item.sourceIds.some(id => hit.sourceIds.includes(id)) ||
        Boolean(item.task.evidenceSourceId && hit.sourceIds.includes(item.task.evidenceSourceId))))
        .filter((item, index, all) => all.findIndex(other => other.memoryId === item.memoryId) === index)
        .map(item => ({ memoryId: item.memoryId!, ...item.task! })),
    }));
  }

  memories(projectId: string, query: string): Memory[] {
    const tokens = terms(query);
    return this.store.memories(projectId).filter(memory => !memory.expiresAt || memory.expiresAt > new Date().toISOString())
      .map(memory => ({ memory, score: tokens.filter(token => terms(memory.content).includes(token)).length }))
      .filter(item => !tokens.length || item.score > 0).toSorted((a, b) => b.score - a.score ||
        Number(b.memory.verification === 'confirmed') - Number(a.memory.verification === 'confirmed') || b.memory.updatedAt.localeCompare(a.memory.updatedAt))
      .map(item => item.memory);
  }
}

function uniqueEvidence(hits: Hit[]): Hit[] {
  const seen = new Set<string>();
  return hits.filter(hit => {
    const key = [...hit.sourceIds].sort().join(':');
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
}

function checkedVector(values: number[]): Float32Array {
  if (!values?.length || values.some(value => !Number.isFinite(value))) throw new Error('无效 embedding');
  const norm = Math.hypot(...values);
  if (!norm) throw new Error('embedding 不能为零向量');
  return Float32Array.from(values.map(value => value / norm));
}
