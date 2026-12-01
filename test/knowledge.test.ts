import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryStore } from '../src/store.js';
import { MemoryService } from '../src/service.js';
import { Retrieval } from '../src/retrieval.js';
import { KnowledgeService } from '../src/knowledge.js';
import { SessionImporter } from '../src/session-import.js';
import { backup, restoreSnapshot } from '../src/portability.js';
import { ReminderService } from '../src/reminders.js';

function setup() {
  const store = new MemoryStore(':memory:');
  const service = new MemoryService(store);
  service.createProject('alpha', '甲', '/tmp/alpha'); service.createProject('beta', '乙', '/tmp/beta');
  let calls = 0;
  const embedding = { id: 'fixture-v1', encode: async (texts: string[]) => {
    calls += texts.length;
    return texts.map(text => /sqlite|数据库|存储/i.test(text) ? [1,0,0] : /飞书|bot/i.test(text) ? [0,1,0] : [0,0,1]);
  } };
  const retrieval = new Retrieval(store, embedding);
  const knowledge = new KnowledgeService(service, undefined, retrieval);
  const record = (content: string, projectId = 'alpha', kind: 'fact' | 'todo' | 'decision' | 'note' = 'fact') => service.record({ projectId, content, kind,
    actor: 'owner', origin: 'test', locator: content, occurredAt: '2026-01-01T00:00:00Z' }, 'confirmed');
  return { store, service, knowledge, retrieval, record, calls: () => calls };
}

test('中文分词可命中句中词汇，混合检索覆盖未整理的原始资料', async () => {
  const { store, service, retrieval, record } = setup();
  try {
    const memory = record('项目选择 SQLite 保存记忆，不需要单独部署数据库');
    assert.equal(service.search('alpha', '为什么选择 SQLite 来存储记忆')[0]?.id, memory.id);
    const raw = service.capture({ projectId: 'alpha', content: '飞书 Bot 只读取指定群聊', origin: 'test', actor: 'owner', locator: 'raw' });
    const results = await retrieval.search('alpha', '飞书群聊如何接入');
    assert.ok(results.some(hit => hit.sourceIds.includes(raw.id)));
    assert.ok(retrieval.lexical('alpha', 'SQLite')[0]?.lexical);
  } finally { store.close(); }
});

test('已有摘要也能检索原文遗漏的细节，按来源合并结果而不重复占用名次', async () => {
  const { store, service, retrieval } = setup();
  try {
    const item = service.record({ projectId: 'alpha', content: '数据库使用 SQLite，迁移失败时先检查 external_sync_marker 字段', actor: 'owner', origin: 'test', locator: 'detail' }, 'confirmed');
    store.saveMemory({ ...item, content: '数据库使用 SQLite' }, 'summary');
    const hits = await retrieval.search('alpha', 'external_sync_marker');
    const related = hits.filter(hit => hit.sourceIds.includes(item.sourceIds[0]!));
    assert.equal(related.length, 1); assert.match(related[0]!.body, /external_sync_marker/);
    service.archive('alpha', item.id);
    assert.deepEqual(await retrieval.search('alpha', 'external_sync_marker'), []);
  } finally { store.close(); }
});

test('索引可增量复用，确认状态变化不重新计算向量，模型版本隔离', async () => {
  const { store, service, retrieval, calls } = setup();
  try {
    const item = service.record({ projectId: 'alpha', content: '数据库采用 SQLite', actor: 'agent', origin: 'test', locator: 'candidate' });
    await retrieval.index('alpha'); const count = calls();
    service.confirm('alpha', item.id);
    assert.equal((await retrieval.index('alpha')).indexed, 0); assert.equal(calls(), count);
    const other = new Retrieval(store, { id: 'fixture-v2', encode: async texts => texts.map(() => [1,0,0,0]) });
    assert.ok((await other.index('alpha')).indexed > 0);
    assert.equal(store.db.prepare('SELECT COUNT(DISTINCT model) AS n FROM knowledge_vectors').get()?.n, 2);
  } finally { store.close(); }
});

test('候选不自动跨项目共享，明确共享后可检索，撤销后立即失效', async () => {
  const { store, knowledge, retrieval, record } = setup();
  try {
    const item = record('偏好将数据库放在本地 SQLite');
    assert.equal((await retrieval.search('beta', '数据库')).length, 0);
    knowledge.share('alpha', item.id, 'beta', true);
    assert.equal((await retrieval.search('beta', '数据库'))[0]?.memoryId, item.id);
    knowledge.share('alpha', item.id, 'beta', false);
    assert.equal((await retrieval.search('beta', '数据库')).length, 0);
    assert.throws(() => knowledge.share('beta', item.id, 'alpha', true), /当前项目/);
  } finally { store.close(); }
});

test('时间查询区分旧方案和当前方案，归档资料不会从原始来源复活', async () => {
  const { store, knowledge, retrieval, service, record } = setup();
  try {
    const old = record('数据库采用方案 A');
    knowledge.annotate('alpha', old.id, { validFrom: '2026-01-01Z', validTo: '2026-06-01Z' });
    store.saveMemory({ ...old, status: 'superseded', updatedAt: '2026-06-01T00:00:00Z' }, 'test');
    const current = record('数据库采用方案 B');
    knowledge.annotate('alpha', current.id, { validFrom: '2026-06-01Z' });
    assert.equal((await retrieval.search('alpha', '数据库', { asOf: '2026-03-01Z' }))[0]?.memoryId, old.id);
    assert.equal((await retrieval.search('alpha', '数据库'))[0]?.memoryId, current.id);
    service.archive('alpha', current.id);
    assert.equal((await retrieval.search('alpha', '数据库')).length, 0);
  } finally { store.close(); }
});

test('来源撤回使派生记忆和已共享结果失效，不能通过恢复绕过', async () => {
  const { store, knowledge, retrieval, service, record } = setup();
  try {
    const item = record('数据库验证已经完成');
    knowledge.share('alpha', item.id, 'beta', true);
    knowledge.revoke('alpha', item.sourceIds[0]!, '来源作者撤回');
    assert.equal((await retrieval.search('alpha', '数据库')).length, 0);
    assert.equal((await retrieval.search('beta', '数据库')).length, 0);
    assert.throws(() => service.restore('alpha', item.id), /已撤回/);
  } finally { store.close(); }
});

test('向量生成期间撤销共享，不返回已经失去权限的资料', async () => {
  const { store, knowledge, record } = setup();
  try {
    const item = record('数据库采用 SQLite'); knowledge.share('alpha', item.id, 'beta', true);
    let entered!: () => void; let release!: () => void;
    const ready = new Promise<void>(resolve => { entered = resolve; });
    const pause = new Promise<void>(resolve => { release = resolve; });
    const retrieval = new Retrieval(store, { id: 'delayed', async encode(texts) { entered(); await pause; return texts.map(() => [1,0]); } });
    const work = retrieval.search('beta', '数据库'); await ready;
    knowledge.share('alpha', item.id, 'beta', false); release();
    assert.deepEqual(await work, []);
  } finally { store.close(); }
});

test('生成回答必须引用本批证据，引用不存在或引文不匹配时拒绝', async () => {
  const { store, service, retrieval, record } = setup();
  try {
    const item = record('数据库使用 SQLite');
    const bad = new KnowledgeService(service, async () => ({ abstained: false, claims: [
      { text: '任意结论', sourceIds: item.sourceIds, quote: '不存在的原文' },
    ] }), retrieval);
    await assert.rejects(bad.ask('alpha', '数据库使用什么'), /本批证据/);
    const good = new KnowledgeService(service, async () => ({ abstained: false, claims: [
      { text: '使用 SQLite', sourceIds: item.sourceIds, quote: '数据库使用 SQLite' },
    ] }), retrieval);
    assert.equal((await good.ask('alpha', '数据库使用什么')).claims.length, 1);
  } finally { store.close(); }
});

test('到期提醒幂等，待办完成需要同项目可用来源，知晓后不再重复出现', () => {
  const { store, knowledge, record } = setup();
  try {
    const task = record('核对数据库迁移', 'alpha', 'todo');
    knowledge.task('alpha', task.id, '我', '2026-01-02Z');
    const first = knowledge.brief('alpha'); knowledge.brief('alpha');
    assert.equal(first.notifications.length, 1);
    assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM memory_notifications').get()?.n, 1);
    assert.throws(() => knowledge.task('alpha', task.id, '我', null, 'missing'), /证据不可用/);
    knowledge.acknowledge('alpha', String(first.notifications[0]!.id));
    assert.equal(knowledge.brief('alpha').notifications.length, 0);
    const evidence = record('数据库迁移已通过集成测试');
    knowledge.task('alpha', task.id, '我', '2026-01-02Z', evidence.sourceIds[0]);
    assert.match(knowledge.memory.context('alpha', '迁移'), /"state":"done"/);
    assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM memory_metadata_history WHERE memoryId=?').get(task.id)?.n, 2);
  } finally { store.close(); }
});

test('遗忘必须确认预览摘要，删除来源、派生数据和全文向量索引并阻止再次导入', async () => {
  const { store, service, knowledge, retrieval, record } = setup();
  try {
    const item = record('数据库敏感资料'); await retrieval.index('alpha');
    const source = store.source(item.sourceIds[0]!)!;
    const plan = knowledge.forgetPreview('alpha', source.id);
    assert.throws(() => knowledge.forget('alpha', source.id, 'wrong'), /确认摘要/);
    knowledge.forget('alpha', source.id, plan.digest);
    assert.equal(store.source(source.id), undefined); assert.throws(() => store.memory(item.id));
    assert.deepEqual(await retrieval.search('alpha', '数据库敏感资料'), []);
    assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM knowledge_fts').get()?.n, 0);
    assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM knowledge_vectors').get()?.n, 0);
    assert.throws(() => service.capture({ projectId: 'alpha', sourceId: source.id, content: source.body, origin: source.origin, actor: source.actor, locator: source.locator }), /已被明确遗忘/);
  } finally { store.close(); }
});

test('备份包含已提交数据，恢复到新路径，不覆盖已有数据库', () => {
  const { store, record } = setup();
  const directory = mkdtempSync(join(tmpdir(), 'memory-backup-'));
  try {
    const item = record('数据库备份内容'); const path = join(directory, 'snapshot.sqlite');
    assert.equal(backup(store, path).verified, true);
    assert.throws(() => backup(store, path), /已存在/);
    const destination = join(directory, 'restored.sqlite');
    restoreSnapshot(path, destination);
    const restored = new MemoryStore(destination);
    try { assert.equal(restored.memory(item.id).content, '数据库备份内容'); }
    finally { restored.close(); }
    assert.throws(() => restoreSnapshot(path, destination), /新文件/);
  } finally { store.close(); }
});

test('Codex 与 Claude 导入只采集可核验目录的文字，不采集思考和工具内容，重复导入幂等', async () => {
  const { store, service } = setup();
  const directory = mkdtempSync(join(tmpdir(), 'memory-session-'));
  try {
    const path = join(directory, 'codex.jsonl');
    writeFileSync(path, [
      { type: 'session_meta', payload: { cwd: '/tmp/alpha' } },
      { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '检查数据库' }] } },
      { type: 'response_item', payload: { type: 'message', role: 'assistant', phase: 'analysis', content: [{ type: 'output_text', text: '思考秘密' }] } },
      { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '数据库检查完成' }] } },
    ].map(row => JSON.stringify(row)).join('\n'));
    const importer = new SessionImporter(service);
    assert.equal((await importer.file('alpha', 'codex', path)).imported, 2);
    assert.equal((await importer.file('alpha', 'codex', path)).imported, 0);
    assert.ok(!JSON.stringify(store.pendingSources('alpha', 100)).includes('思考秘密'));
    await assert.rejects(importer.file('beta', 'codex', path), /目录与项目/);
    const claude = join(directory, 'claude.jsonl');
    writeFileSync(claude, JSON.stringify({ cwd: '/tmp/alpha', type: 'assistant', message: { role: 'assistant', content: [{ type: 'thinking', thinking: '秘密' }, { type: 'text', text: '验证失败' }] } }));
    assert.equal((await importer.file('alpha', 'claude', claude)).imported, 1);
    assert.ok(readFileSync(path, 'utf8').includes('思考秘密')); // Original session file is never altered.
  } finally { store.close(); }
});

test('没有回答模型时只显示证据，不把命中的相关文字冒充问题答案', async () => {
  const { store, knowledge, record } = setup();
  try {
    record('数据库采用 SQLite');
    const answer = await knowledge.ask('alpha', '数据库的预算多少钱');
    assert.equal(answer.reason, 'answer_model_unconfigured');
    assert.equal(answer.abstained, true); assert.deepEqual(answer.claims, []);
    assert.ok(answer.evidence.length > 0);
  } finally { store.close(); }
});

test('本机简报默认不发送，开启后同日只尝试一次，失败保留状态', async () => {
  const { store, knowledge } = setup(); let sent = 0;
  try {
    const reminders = new ReminderService(knowledge, async () => { sent++; });
    const now = new Date('2026-12-01T04:00:00Z');
    await reminders.tick(now); assert.equal(sent, 0);
    reminders.configure('alpha', true, '09:00');
    await reminders.tick(now); await reminders.tick(now); assert.equal(sent, 1);
    const failing = new ReminderService(knowledge, async () => { throw new Error('OS denied'); });
    await failing.tick(new Date('2026-12-02T04:00:00Z'));
    assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM memory_notification_deliveries WHERE state='failed'").get()?.n, 1);
    await reminders.tick(new Date('2026-12-02T04:00:00Z')); assert.equal(sent, 1);
  } finally { store.close(); }
});

test('操作经验直接引用原始资料并保存候选，不把旧摘要伪造为新来源', async () => {
  const { store, service, retrieval, record } = setup();
  try {
    const original = record('检查 SQLite 外键，执行迁移，集成测试通过');
    const knowledge = new KnowledgeService(service, undefined, retrieval, async () => ({ title: 'SQLite 迁移检查', steps: '适用条件：本地迁移。步骤：检查外键。验证：执行集成测试。', sourceIds: original.sourceIds }));
    const learned = await knowledge.proposeProcedure('alpha', original.sourceIds);
    assert.equal(learned.verification, 'candidate'); assert.deepEqual(learned.sourceIds, original.sourceIds);
    assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM sources').get()?.n, 1);
    assert.equal(store.db.prepare('SELECT category FROM memory_details WHERE memoryId=?').get(learned.id)?.category, 'procedure');
  } finally { store.close(); }
});
