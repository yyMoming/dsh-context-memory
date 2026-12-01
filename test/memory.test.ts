import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../src/store.js';
import { MemoryService } from '../src/service.js';
import type { Dreamer } from '../src/types.js';

function setup(dreamer?: Dreamer, time = '2026-11-30T16:00:00.000Z') {
  const store = new MemoryStore(':memory:');
  const service = new MemoryService(store, 'Asia/Shanghai', dreamer, () => new Date(time));
  service.createProject('alpha', '项目甲', '/tmp/project-alpha');
  service.createProject('beta', '项目乙', '/tmp/project-beta');
  return { store, service };
}
const observation = (content = '测试通过', sourceId = 's1') => ({
  projectId: 'alpha', content, sourceId, origin: 'test', locator: 'test:1', actor: 'agent',
});
const propose: Dreamer = async input => ({ summary: '已根据原始记录整理', candidates: input.sources.map(source => ({
  content: source.body.slice(0, 2000), kind: 'fact', sourceIds: [source.id],
})) });

test('来源去重、ID 冲突拒绝、写入失败整体回滚', () => {
  const { store, service } = setup();
  try {
    const first = service.record(observation());
    assert.equal(service.record(observation()).id, first.id);
    assert.equal(store.pendingSources('alpha', 100).length, 1);
    assert.throws(() => service.capture(observation('其他内容')), /来源 ID/);
    assert.throws(() => service.record(observation('x'.repeat(5000), 'bad')), /记忆内容/);
    assert.equal(store.source('bad'), undefined);
  } finally { store.close(); }
});

test('项目隔离、候选状态、来源追溯和明确确认', () => {
  const { store, service } = setup();
  try {
    const first = service.record(observation());
    assert.equal(first.verification, 'candidate');
    assert.throws(() => service.confirm('beta', first.id), /当前项目/);
    assert.equal(store.source(first.sourceIds[0]!)?.body, '测试通过');
    assert.equal(service.confirm('alpha', first.id).verification, 'confirmed');
    assert.equal(service.search('beta').length, 0);
  } finally { store.close(); }
});

test('非法模型来源引用不会写入记忆或推进整理进度', async () => {
  const { store, service } = setup(async () => ({ summary: '错误输出', candidates: [
    { kind: 'fact', content: '无证据', sourceIds: ['invented'] },
  ] }));
  try {
    service.capture(observation());
    await assert.rejects(service.dream('alpha'), /原始来源/);
    assert.equal(store.memories('alpha').length, 0);
    assert.equal(store.pendingSources('alpha', 100).length, 1);
    assert.equal(store.dreams('alpha').length, 0);
  } finally { store.close(); }
});

test('整理期间有新写入时拒绝过期结果，保留新状态和待处理来源', async () => {
  let release!: (value: unknown) => void;
  let entered!: () => void;
  const ready = new Promise<void>(resolve => { entered = resolve; });
  const { store, service } = setup(async () => {
    entered();
    return new Promise(resolve => { release = resolve; });
  });
  try {
    service.capture(observation());
    const work = service.dream('alpha');
    await ready;
    service.record(observation('新进展', 's2'), 'confirmed');
    release({ summary: '旧输入', candidates: [] });
    await assert.rejects(work, /发生变化/);
    assert.equal(store.pendingSources('alpha', 100).length, 2);
    assert.equal(service.search('alpha')[0]?.content, '新进展');
  } finally { store.close(); }
});

test('批次始终读取连续来源，不会跳过大消息后推进检查点', async () => {
  const batches: string[][] = [];
  const { store, service } = setup(async input => {
    batches.push(input.sources.map(source => source.id));
    return { summary: '本批次整理完成', candidates: [] };
  });
  try {
    service.capture(observation('a'.repeat(16000), 'one'));
    service.capture(observation('b'.repeat(15999), 'two'));
    service.capture(observation('cc', 'three'));
    service.capture(observation('d', 'four'));
    const result = await service.dream('alpha');
    assert.deepEqual(batches, [['one', 'two'], ['three', 'four']]);
    assert.equal(result.processed, 4);
    assert.equal(store.pendingSources('alpha', 100).length, 0);
  } finally { store.close(); }
});

test('重复 dreaming 不重复处理来源或再次调用模型', async () => {
  let calls = 0;
  const { store, service } = setup(async input => { calls++; return propose(input); });
  try {
    service.capture(observation());
    assert.equal((await service.dream('alpha')).added, 1);
    assert.equal((await service.dream('alpha')).processed, 0);
    assert.equal(calls, 1);
    assert.equal(store.memories('alpha')[0]?.verification, 'candidate');
  } finally { store.close(); }
});

test('替代建议在用户确认后才使旧决策失效，并保留变更记录', async () => {
  let oldId = '';
  const { store, service } = setup(async () => ({ summary: '发现方案变化', candidates: [
    { kind: 'decision', content: '采用方案 B', sourceIds: ['new'], supersedesId: oldId },
  ] }));
  try {
    oldId = service.record({ ...observation('采用方案 A', 'old'), kind: 'decision' }, 'confirmed').id;
    service.capture(observation('准备改用方案 B', 'new'));
    await service.dream('alpha');
    assert.equal(store.memory(oldId).status, 'active');
    const candidate = store.memories('alpha').find(memory => memory.supersedesId === oldId)!;
    service.confirm('alpha', candidate.id);
    assert.equal(store.memory(oldId).status, 'superseded');
    assert.equal(store.memory(candidate.id).verification, 'confirmed');
    assert.equal(store.history(oldId).length, 2);
  } finally { store.close(); }
});

test('自动归档只处理过期临时 note，归档可以恢复', async () => {
  const { store, service } = setup(propose);
  try {
    const expired = '2026-11-01T00:00:00Z';
    const note = service.record({ ...observation('临时想法', 'n'), expiresAt: expired });
    const todo = service.record({ ...observation('待完成事项', 't'), kind: 'todo' });
    const decision = service.record({ ...observation('确定的约束', 'd'), kind: 'decision' }, 'confirmed');
    assert.throws(() => service.record({ ...observation('待办不能过期', 'bad'), kind: 'todo', expiresAt: expired }), /仅待确认/);
    await service.dream('alpha');
    assert.equal(store.memory(note.id).status, 'archived');
    assert.ok(!service.search('alpha').some(memory => memory.content === '临时想法'));
    assert.equal(store.memory(todo.id).status, 'active');
    assert.equal(store.memory(decision.id).status, 'active');
    service.restore('alpha', note.id);
    assert.equal(store.memory(note.id).status, 'active');
    assert.equal(store.memory(note.id).expiresAt, null);
  } finally { store.close(); }
});

test('上下文遵守预算并保留完整条目、来源和待确认标签', () => {
  const { store, service } = setup();
  try {
    for (let i = 0; i < 20; i++) service.record(observation(`条目 ${i} ${'x'.repeat(100)}`, `s${i}`));
    const context = service.context('alpha', '', 1000);
    assert.ok(context.length <= 1000);
    assert.match(context, /candidate/);
    assert.match(context, /省略/);
    for (const line of context.split('\n').filter(line => line.startsWith('{'))) {
      assert.ok(JSON.parse(line).sources.length > 0);
    }
    assert.throws(() => service.context('alpha', '', 100), /预算/);
    assert.ok(service.context('alpha', '很长的任务描述'.repeat(500), 600).length <= 600);
  } finally { store.close(); }
});
