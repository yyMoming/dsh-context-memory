import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, symlinkSync, statSync, unlinkSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryStore } from '../src/store.js';
import { MemoryService } from '../src/service.js';
import { ObsidianSync } from '../src/obsidian.js';
import { note } from '../src/obsidian-files.js';
import { digest } from '../src/text-index.js';
import { Retrieval } from '../src/retrieval.js';
import { KnowledgeService } from '../src/knowledge.js';

function fixture() {
  const vault = realpathSync(mkdtempSync(join(tmpdir(), 'shared-memory-')));
  const store = new MemoryStore(':memory:'); const memory = new MemoryService(store);
  memory.createProject('a'); memory.createProject('b');
  const sync = new ObsidianSync(memory); sync.bind('a', vault);
  const record = (projectId = 'a') => memory.record({ projectId, content: '项目上线需要回归测试', kind: 'decision', origin: 'test', locator: 'test', actor: 'owner' }, 'confirmed');
  const artifact = (id: string, agent = 'codex', refs: string[] = [], body = '完成搜索模块验证，测试全部通过。', extra = {}) => {
    const path = join(vault, 'Agent产物/a', agent, `${id}.md`); mkdirSync(join(vault, 'Agent产物/a', agent), { recursive: true });
    writeFileSync(path, note({ schema_version: 1, artifact_id: id, project_id: 'a', agent, title: '验证报告', source_ids: refs, ...extra }, body));
    return path;
  };
  const cleanup = () => { store.close(); rmSync(vault, { recursive: true, force: true }); };
  return { vault, store, memory, sync, record, artifact, cleanup };
}

test('增量导出可读来源，重复运行不重写，变化仅更新相关文件', () => {
  const f = fixture(); try {
    const item = f.record(); assert.ok(f.sync.sync('a').written >= 4);
    const path = join(f.vault, `共享记忆/a/记忆/${digest(item.id)}.md`);
    const before = statSync(path).mtimeMs;
    assert.equal(f.sync.sync('a').written, 0); assert.equal(statSync(path).mtimeMs, before);
    f.memory.store.saveMemory({ ...item, content: '上线前必须做灰度验证' }, 'test');
    assert.equal(f.sync.sync('a').written, 2); assert.match(readFileSync(path, 'utf8'), /灰度验证/);
  } finally { f.cleanup(); }
});

test('手工修改形成冲突，删除不重建、不删除数据库记忆', () => {
  const f = fixture(); try {
    const item = f.record(); f.sync.sync('a');
    const path = join(f.vault, `共享记忆/a/记忆/${digest(item.id)}.md`);
    writeFileSync(path, '用户自己的笔记');
    assert.equal(f.sync.sync('a').conflicts.length, 1); assert.equal(readFileSync(path, 'utf8'), '用户自己的笔记');
    unlinkSync(path); assert.equal(f.sync.sync('a').missing.length, 1); assert.equal(f.store.memory(item.id).content, item.content);
  } finally { f.cleanup(); }
});

test('Codex 和 Dots 产物共用项目来源与检索，重复导入幂等', () => {
  const f = fixture(); try {
    const item = f.record(); f.sync.sync('a');
    f.artifact('codex-report', 'codex', item.sourceIds);
    f.artifact('dots-report', 'dots', [], '为下周发布准备了沟通清单。');
    assert.equal(f.sync.sync('a').imported, 2); assert.equal(f.sync.sync('a').imported, 0);
    assert.equal(f.store.db.prepare("SELECT count(*) n FROM sources WHERE origin='obsidian-artifact'").get()!.n, 2);
    assert.ok(new Retrieval(f.store).lexical('a', '沟通清单').length > 0);
    assert.match(readFileSync(join(f.vault, '共享记忆/a/产物收据.md'), 'utf8'), /dots-report/);
    assert.equal(f.store.memories('a').length, 1); // Reports do not confirm new facts or close tasks.
  } finally { f.cleanup(); }
});

test('跨项目引用、伪造项目、未知字段和相同产物 ID 修订被拒绝', () => {
  const f = fixture(); try {
    const other = f.record('b');
    f.artifact('cross-project', 'dots', other.sourceIds);
    f.artifact('wrong-project', 'dots', [], '正文', { project_id: 'b' });
    f.artifact('extra', 'dots', [], '正文', { verification: 'confirmed' });
    f.artifact('stable'); assert.equal(f.sync.sync('a').imported, 1);
    f.artifact('stable', 'codex', [], '不同的正文');
    const result = f.sync.sync('a'); assert.equal(result.imported, 0); assert.equal(result.errors.length, 4);
  } finally { f.cleanup(); }
});

test('撤回来源后导出失效占位，归档记忆不会继续作为有效内容显示', () => {
  const f = fixture(); try {
    const item = f.record(); f.sync.sync('a');
    new KnowledgeService(f.memory).revoke('a', item.sourceIds[0]!, '测试撤回');
    f.sync.sync('a');
    assert.doesNotMatch(readFileSync(join(f.vault, `共享记忆/a/来源/${digest(item.sourceIds[0]!)}.md`), 'utf8'), /上线需要回归/);
    assert.match(readFileSync(join(f.vault, `共享记忆/a/记忆/${digest(item.id)}.md`), 'utf8'), /unavailable/);
  } finally { f.cleanup(); }
});

test('符号链接无法逃逸 Vault 或导入外部文件', () => {
  const f = fixture(); const outside = mkdtempSync(join(tmpdir(), 'shared-memory-outside-'));
  try {
    symlinkSync(outside, join(f.vault, '共享记忆'));
    assert.ok(f.sync.sync('a').errors.length > 0);
    mkdirSync(join(f.vault, 'Agent产物/a/codex'), { recursive: true });
    writeFileSync(join(outside, 'secret.md'), 'secret');
    symlinkSync(join(outside, 'secret.md'), join(f.vault, 'Agent产物/a/codex/leak.md'));
    assert.throws(() => f.sync.sync('a'), /符号链接/);
    assert.equal(f.store.db.prepare('SELECT count(*) n FROM sources').get()!.n, 0);
  } finally { f.cleanup(); rmSync(outside, { recursive: true, force: true }); }
});

test('暂停绑定停止轮询；新进程能沿用文件指纹和产物收据', () => {
  const f = fixture(); try {
    f.record(); f.artifact('persist'); f.sync.poll();
    const restarted = new ObsidianSync(f.memory);
    assert.equal(restarted.sync('a').written, 0); assert.equal(restarted.sync('a').imported, 0);
    restarted.pause('a'); f.artifact('paused'); restarted.poll();
    assert.equal(f.store.db.prepare('SELECT count(*) n FROM obsidian_artifacts').get()!.n, 1);
    assert.throws(() => restarted.sync('a'), /暂停/);
  } finally { f.cleanup(); }
});

test('引用失效递归暂停派生产物，重复扫描不会复活已撤回报告', () => {
  const f = fixture(); try {
    const item = f.record(); f.artifact('first', 'codex', item.sourceIds); f.sync.sync('a');
    const first = String(f.store.db.prepare("SELECT sourceId FROM obsidian_artifacts WHERE artifactId='first'").get()!.sourceId);
    f.artifact('second', 'dots', [first]); f.sync.sync('a');
    new KnowledgeService(f.memory).revoke('a', item.sourceIds[0]!, '来源撤回');
    f.sync.sync('a'); f.sync.sync('a');
    const ids = new Retrieval(f.store).availableSourceIds('a');
    assert.equal(ids.size, 0);
    assert.match(readFileSync(join(f.vault, '共享记忆/a/产物收据.md'), 'utf8'), /来源已失效/);
  } finally { f.cleanup(); }
});
