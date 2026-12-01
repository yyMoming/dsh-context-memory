import type { DatabaseSync } from 'node:sqlite';

/** Add retrieval projections and metadata without replacing existing records. Task history is backed up with the database. */
export function migrateKnowledge(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS knowledge_schema (version INTEGER PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS memory_details (
      memoryId TEXT PRIMARY KEY REFERENCES memories(id) ON DELETE CASCADE,
      validFrom TEXT NOT NULL, validTo TEXT, category TEXT NOT NULL DEFAULT 'knowledge',
      pinned INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS memory_evidence (
      memoryId TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
      sourceId TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      PRIMARY KEY(memoryId,sourceId)
    );
    CREATE INDEX IF NOT EXISTS evidence_source ON memory_evidence(sourceId);
    CREATE TABLE IF NOT EXISTS revoked_sources (
      sourceId TEXT PRIMARY KEY REFERENCES sources(id) ON DELETE CASCADE,
      revokedAt TEXT NOT NULL, reason TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS memory_grants (
      memoryId TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      PRIMARY KEY(memoryId,projectId)
    );
    CREATE TABLE IF NOT EXISTS knowledge_chunks (
      id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id),
      memoryId TEXT REFERENCES memories(id) ON DELETE CASCADE,
      sourceId TEXT REFERENCES sources(id) ON DELETE CASCADE,
      body TEXT NOT NULL, contentHash TEXT NOT NULL, ordinal INTEGER NOT NULL,
      CHECK((memoryId IS NULL) <> (sourceId IS NULL))
    );
    CREATE INDEX IF NOT EXISTS chunks_project ON knowledge_chunks(projectId);
    CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_fts USING fts5(id UNINDEXED, terms);
    CREATE TABLE IF NOT EXISTS knowledge_vectors (
      chunkId TEXT NOT NULL REFERENCES knowledge_chunks(id) ON DELETE CASCADE,
      model TEXT NOT NULL, contentHash TEXT NOT NULL, dimensions INTEGER NOT NULL,
      vector BLOB NOT NULL, PRIMARY KEY(chunkId,model)
    );
    CREATE TABLE IF NOT EXISTS memory_feedback (
      id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id),
      memoryId TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('useful','incorrect','outdated')),
      createdAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS memory_tasks (
      memoryId TEXT PRIMARY KEY REFERENCES memories(id) ON DELETE CASCADE,
      owner TEXT NOT NULL, dueAt TEXT, state TEXT NOT NULL CHECK(state IN ('open','done')),
      evidenceSourceId TEXT REFERENCES sources(id) ON DELETE SET NULL
    );
    CREATE TABLE IF NOT EXISTS task_progress (
      memoryId TEXT PRIMARY KEY REFERENCES memories(id) ON DELETE CASCADE,
      state TEXT NOT NULL, owner TEXT NOT NULL, dueAt TEXT,
      evidenceSourceId TEXT REFERENCES sources(id) ON DELETE SET NULL,
      version INTEGER NOT NULL, updatedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS task_suggestions (
      id TEXT PRIMARY KEY, memoryId TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
      sourceId TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
      state TEXT NOT NULL, quote TEXT NOT NULL, version INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', createdAt TEXT NOT NULL,
      UNIQUE(memoryId,sourceId,state)
    );
    CREATE TABLE IF NOT EXISTS task_events (
      id TEXT PRIMARY KEY, memoryId TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
      sourceId TEXT REFERENCES sources(id) ON DELETE CASCADE,
      beforeState TEXT NOT NULL, state TEXT NOT NULL, actor TEXT NOT NULL, createdAt TEXT NOT NULL,
      dedupe TEXT NOT NULL UNIQUE
    );
    CREATE TABLE IF NOT EXISTS task_scan (
      projectId TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      throughSeq INTEGER NOT NULL, fingerprint TEXT NOT NULL, error TEXT
    );
    CREATE TABLE IF NOT EXISTS memory_notifications (
      id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id),
      memoryId TEXT REFERENCES memories(id) ON DELETE CASCADE,
      kind TEXT NOT NULL, body TEXT NOT NULL, createdAt TEXT NOT NULL, acknowledgedAt TEXT
    );
    CREATE TABLE IF NOT EXISTS session_imports (
      id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id),
      host TEXT NOT NULL, filePath TEXT NOT NULL, fingerprint TEXT NOT NULL,
      observedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS session_watches (
      id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id),
      host TEXT NOT NULL, directory TEXT NOT NULL, error TEXT
    );
    CREATE TABLE IF NOT EXISTS privacy_tombstones (locatorHash TEXT NOT NULL,bodyHash TEXT NOT NULL,
      PRIMARY KEY(locatorHash,bodyHash));
    CREATE TABLE IF NOT EXISTS memory_reminder_settings (
      projectId TEXT PRIMARY KEY REFERENCES projects(id), enabled INTEGER NOT NULL, time TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS memory_notification_deliveries (
      notificationId TEXT PRIMARY KEY REFERENCES memory_notifications(id) ON DELETE CASCADE,
      state TEXT NOT NULL, attemptedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS memory_metadata_history (
      id TEXT PRIMARY KEY, memoryId TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
      operation TEXT NOT NULL, beforeData TEXT, afterData TEXT NOT NULL, createdAt TEXT NOT NULL
    );
    INSERT OR IGNORE INTO knowledge_schema VALUES(1);
  `);
}
