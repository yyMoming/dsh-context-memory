import { DatabaseSync } from 'node:sqlite';
import { chmodSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Memory, Project, Source } from './types.js';
import { migrateKnowledge } from './retrieval-schema.js';
import { indexText, digest } from './text-index.js';

type Row = Record<string, unknown>;

export class MemoryStore {
  readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') {
      mkdirSync(dirname(resolve(path)), { recursive: true, mode: 0o700 });
    }
    this.db = new DatabaseSync(path);
    if (path !== ':memory:') chmodSync(path, 0o600);
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA foreign_keys=ON;
      PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, cwd TEXT UNIQUE,
        revision INTEGER NOT NULL DEFAULT 0, processedSeq INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS sources (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
        projectId TEXT NOT NULL REFERENCES projects(id), origin TEXT NOT NULL,
        locator TEXT NOT NULL, actor TEXT NOT NULL, body TEXT NOT NULL,
        occurredAt TEXT NOT NULL, observedAt TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS sources_project ON sources(projectId, seq);
      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id),
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS memories_project ON memories(projectId);
      CREATE TABLE IF NOT EXISTS memory_history (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, memoryId TEXT NOT NULL,
        beforeData TEXT, afterData TEXT NOT NULL, reason TEXT NOT NULL, createdAt TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS dream_runs (
        id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id),
        date TEXT NOT NULL, fingerprint TEXT NOT NULL, data TEXT NOT NULL,
        UNIQUE(projectId, date, fingerprint)
      );
      CREATE TABLE IF NOT EXISTS bot_bindings (
        userId TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id)
      );
      CREATE TABLE IF NOT EXISTS receipts (
        id TEXT PRIMARY KEY, response TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sync_state (
        id TEXT PRIMARY KEY, data TEXT NOT NULL
      );
    `);
    migrateKnowledge(this.db);
    // Backfill projections transactionally. Existing payloads/history are never rewritten.
    if (!this.db.prepare('SELECT 1 FROM knowledge_schema WHERE version=2').get()) this.atomic(() => {
      for (const source of this.db.prepare('SELECT * FROM sources').all() as unknown as Source[]) {
        indexText(this.db, source.projectId, 'source', source.id, source.body);
      }
      for (const row of this.db.prepare('SELECT data FROM memories').all()) this.projectMemory(JSON.parse(String(row.data)) as Memory);
      this.db.prepare('INSERT INTO knowledge_schema VALUES(2)').run();
    });
  }

  close(): void { this.db.close(); }

  atomic<T>(run: () => T): T {
    const savepoint = `op_${randomUUID().replaceAll('-', '')}`;
    this.db.exec(`SAVEPOINT ${savepoint}`);
    try {
      const result = run();
      this.db.exec(`RELEASE ${savepoint}`);
      return result;
    } catch (error) {
      this.db.exec(`ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`);
      throw error;
    }
  }

  project(id: string): Project {
    const row = this.db.prepare('SELECT id, name, cwd, revision FROM projects WHERE id=?').get(id);
    if (!row) throw new Error(`项目不存在：${id}`);
    return row as unknown as Project;
  }

  projects(): Project[] {
    return this.db.prepare('SELECT id, name, cwd, revision FROM projects ORDER BY id').all() as unknown as Project[];
  }

  projectForCwd(cwd: string): Project | undefined {
    return this.projects().find(project => project.cwd === resolve(cwd));
  }

  createProject(id: string, name: string, cwd?: string): Project {
    this.db.prepare('INSERT INTO projects(id,name,cwd) VALUES(?,?,?)')
      .run(id, name, cwd ? resolve(cwd) : null);
    return this.project(id);
  }

  bump(projectId: string): void {
    this.db.prepare('UPDATE projects SET revision=revision+1 WHERE id=?').run(projectId);
  }

  bindCwd(projectId: string, cwd: string): void {
    this.project(projectId);
    this.db.prepare('UPDATE projects SET cwd=?,revision=revision+1 WHERE id=?').run(resolve(cwd), projectId);
  }

  capture(source: Omit<Source, 'seq'>): Source {
    return this.atomic(() => {
      const existing = this.source(source.id);
      if (existing) {
        if (existing.projectId !== source.projectId || existing.body !== source.body ||
            existing.origin !== source.origin || existing.locator !== source.locator ||
            existing.actor !== source.actor) {
          throw new Error('来源 ID 已用于其他内容，请为修订后的来源使用新的版本 ID');
        }
        return existing;
      }
      if (this.db.prepare('SELECT 1 FROM privacy_tombstones WHERE locatorHash=? AND bodyHash=?')
        .get(digest(`${source.origin}:${source.locator}`), digest(source.body))) throw new Error('该资料已被明确遗忘，不会再次收录');
      this.db.prepare(`INSERT INTO sources
        (id,projectId,origin,locator,actor,body,occurredAt,observedAt) VALUES(?,?,?,?,?,?,?,?)`)
        .run(source.id, source.projectId, source.origin, source.locator, source.actor,
          source.body, source.occurredAt, source.observedAt);
      this.bump(source.projectId);
      indexText(this.db, source.projectId, 'source', source.id, source.body);
      return this.source(source.id)!;
    });
  }

  source(id: string): Source | undefined {
    return this.db.prepare('SELECT * FROM sources WHERE id=?').get(id) as unknown as Source | undefined;
  }

  pendingSources(projectId: string, limit: number): Source[] {
    return this.db.prepare(`SELECT * FROM sources WHERE projectId=? AND id NOT IN (SELECT sourceId FROM revoked_sources) AND seq >
      (SELECT processedSeq FROM projects WHERE id=?) ORDER BY seq LIMIT ?`)
      .all(projectId, projectId, limit) as unknown as Source[];
  }

  memory(id: string): Memory {
    const row = this.db.prepare('SELECT data FROM memories WHERE id=?').get(id);
    if (!row) throw new Error(`记忆不存在：${id}`);
    return JSON.parse(String(row.data)) as Memory;
  }

  memories(projectId: string, includeInactive = false): Memory[] {
    this.project(projectId);
    const rows = this.db.prepare('SELECT data FROM memories WHERE projectId=? ORDER BY id').all(projectId);
    return rows.map(row => JSON.parse(String(row.data)) as Memory)
      .filter(memory => includeInactive || memory.status === 'active');
  }

  saveMemory(memory: Memory, reason: string): void {
    this.atomic(() => {
      const previous = this.db.prepare('SELECT data FROM memories WHERE id=?').get(memory.id);
      this.db.prepare(`INSERT INTO memories(id,projectId,data) VALUES(?,?,?)
        ON CONFLICT(id) DO UPDATE SET data=excluded.data`)
        .run(memory.id, memory.projectId, JSON.stringify(memory));
      this.db.prepare(`INSERT INTO memory_history
        (memoryId,beforeData,afterData,reason,createdAt) VALUES(?,?,?,?,?)`)
        .run(memory.id, previous ? String(previous.data) : null,
          JSON.stringify(memory), reason, memory.updatedAt);
      this.bump(memory.projectId);
      this.projectMemory(memory);
      for (const grant of this.db.prepare('SELECT projectId FROM memory_grants WHERE memoryId=?').all(memory.id)) this.bump(String(grant.projectId));
    });
  }

  private projectMemory(memory: Memory): void {
    const firstRecorded = this.db.prepare('SELECT createdAt FROM memory_history WHERE memoryId=? ORDER BY seq LIMIT 1').get(memory.id)?.createdAt;
    this.db.prepare(`INSERT OR IGNORE INTO memory_details(memoryId,validFrom,validTo) VALUES(?,?,?)`)
      .run(memory.id, firstRecorded ? String(firstRecorded) : memory.updatedAt, memory.status === 'superseded' ? memory.updatedAt : null);
    if (memory.status === 'superseded') this.db.prepare('UPDATE memory_details SET validTo=COALESCE(validTo,?) WHERE memoryId=?').run(memory.updatedAt, memory.id);
    for (const sourceId of memory.sourceIds) {
      if (this.source(sourceId)) this.db.prepare('INSERT OR IGNORE INTO memory_evidence VALUES(?,?)').run(memory.id, sourceId);
    }
    indexText(this.db, memory.projectId, 'memory', memory.id, memory.content);
  }

  history(id: string): Row[] {
    return this.db.prepare('SELECT * FROM memory_history WHERE memoryId=? ORDER BY seq').all(id);
  }

  recordDream(projectId: string, date: string, fingerprint: string, data: unknown, throughSeq?: number): void {
    this.db.prepare('INSERT INTO dream_runs(id,projectId,date,fingerprint,data) VALUES(?,?,?,?,?)')
      .run(randomUUID(), projectId, date, fingerprint, JSON.stringify(data));
    if (throughSeq !== undefined) {
      this.db.prepare('UPDATE projects SET processedSeq=MAX(processedSeq,?) WHERE id=?')
        .run(throughSeq, projectId);
    }
  }

  hasDream(projectId: string, date: string, fingerprint?: string): boolean {
    return Boolean(fingerprint === undefined
      ? this.db.prepare('SELECT 1 FROM dream_runs WHERE projectId=? AND date=?').get(projectId, date)
      : this.db.prepare('SELECT 1 FROM dream_runs WHERE projectId=? AND date=? AND fingerprint=?')
        .get(projectId, date, fingerprint));
  }

  dreams(projectId: string): Row[] {
    return this.db.prepare('SELECT date,data FROM dream_runs WHERE projectId=? ORDER BY rowid DESC LIMIT 10')
      .all(projectId).map(row => ({ date: row.date, ...JSON.parse(String(row.data)) }));
  }

  bind(userId: string, projectId: string): void {
    this.project(projectId);
    this.db.prepare(`INSERT INTO bot_bindings(userId,projectId) VALUES(?,?)
      ON CONFLICT(userId) DO UPDATE SET projectId=excluded.projectId`).run(userId, projectId);
  }

  binding(userId: string): string | undefined {
    return this.db.prepare('SELECT projectId FROM bot_bindings WHERE userId=?').get(userId)?.projectId as string | undefined;
  }

  receipt(id: string): string | undefined {
    return this.db.prepare('SELECT response FROM receipts WHERE id=?').get(id)?.response as string | undefined;
  }

  saveReceipt(id: string, response: string): void {
    this.db.prepare('INSERT OR IGNORE INTO receipts(id,response) VALUES(?,?)').run(id, response);
  }

  syncState(id: string): { checkpoint?: string; error?: string; projectId: string } | undefined {
    const row = this.db.prepare('SELECT data FROM sync_state WHERE id=?').get(id);
    return row ? JSON.parse(String(row.data)) : undefined;
  }

  saveSyncState(id: string, data: { checkpoint?: string; error?: string; projectId: string }): void {
    this.db.prepare(`INSERT INTO sync_state(id,data) VALUES(?,?)
      ON CONFLICT(id) DO UPDATE SET data=excluded.data`).run(id, JSON.stringify(data));
  }

  syncStates(projectId: string): Row[] {
    return this.db.prepare('SELECT id,data FROM sync_state').all()
      .map(row => ({ id: row.id, ...JSON.parse(String(row.data)) } as Row))
      .filter(row => row.projectId === projectId);
  }
}
