import { constants, copyFileSync, chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { MemoryStore } from './store.js';
import { digest } from './text-index.js';

export function exportProject(store: MemoryStore, projectId: string) {
  return store.atomic(() => {
    const project = store.project(projectId);
    const sources = store.db.prepare('SELECT * FROM sources WHERE projectId=? ORDER BY seq').all(projectId);
    const memories = store.memories(projectId, true);
    const details = store.db.prepare('SELECT d.* FROM memory_details d JOIN memories m ON m.id=d.memoryId WHERE m.projectId=?').all(projectId);
    const payload = { format: 'dsh-memory-project', version: 1, project, sources, memories, details,
      history: memories.flatMap(memory => store.history(memory.id)),
      metadataHistory: store.db.prepare('SELECT h.* FROM memory_metadata_history h JOIN memories m ON m.id=h.memoryId WHERE m.projectId=?').all(projectId),
      tasks: store.db.prepare('SELECT t.* FROM memory_tasks t JOIN memories m ON m.id=t.memoryId WHERE m.projectId=?').all(projectId),
      taskProgress: store.db.prepare('SELECT t.* FROM task_progress t JOIN memories m ON m.id=t.memoryId WHERE m.projectId=?').all(projectId),
      taskSuggestions: store.db.prepare('SELECT t.* FROM task_suggestions t JOIN memories m ON m.id=t.memoryId WHERE m.projectId=?').all(projectId),
      taskEvents: store.db.prepare('SELECT t.* FROM task_events t JOIN memories m ON m.id=t.memoryId WHERE m.projectId=?').all(projectId),
      feedback: store.db.prepare('SELECT * FROM memory_feedback WHERE projectId=?').all(projectId),
      outgoingGrants: store.db.prepare('SELECT g.* FROM memory_grants g JOIN memories m ON m.id=g.memoryId WHERE m.projectId=?').all(projectId),
      incomingGrants: store.db.prepare('SELECT * FROM memory_grants WHERE projectId=?').all(projectId),
      reminderSettings: store.db.prepare('SELECT * FROM memory_reminder_settings WHERE projectId=?').all(projectId),
      notifications: store.db.prepare('SELECT * FROM memory_notifications WHERE projectId=?').all(projectId),
      watches: store.db.prepare('SELECT * FROM session_watches WHERE projectId=?').all(projectId),
      revokedSources: store.db.prepare('SELECT r.* FROM revoked_sources r JOIN sources s ON s.id=r.sourceId WHERE s.projectId=?').all(projectId) };
    return { ...payload, checksum: digest(JSON.stringify(payload)) };
  });
}

export function backup(store: MemoryStore, destination: string) {
  const path = resolve(destination);
  if (existsSync(path)) throw new Error('备份目标已存在，请指定新路径');
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, '', { flag: 'wx', mode: 0o600 });
  // VACUUM INTO produces a consistent SQLite snapshot including committed WAL data.
  store.db.prepare('VACUUM INTO ?').run(path);
  chmodSync(path, 0o600);
  return { path, verified: verifyDatabase(path) };
}

export function restoreSnapshot(source: string, destination: string) {
  if (!verifyDatabase(source)) throw new Error('备份校验失败');
  const target = resolve(destination);
  if (existsSync(target)) throw new Error('恢复目标必须为新文件，不覆盖运行中的数据库');
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
  copyFileSync(source, target, constants.COPYFILE_EXCL);
  chmodSync(target, 0o600);
  return { path: target, verified: verifyDatabase(target), activation: '在插件配置中显式切换到新数据库后生效' };
}

function verifyDatabase(path: string): boolean {
  const db = new DatabaseSync(path, { readOnly: true });
  try { return db.prepare('PRAGMA quick_check').get()?.quick_check === 'ok' && db.prepare('PRAGMA foreign_key_check').all().length === 0; }
  finally { db.close(); }
}
