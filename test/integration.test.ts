import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../src/store.js';
import { MemoryService } from '../src/service.js';
import { BotRouter } from '../src/bot.js';
import { syncChat, ingestChatMessage } from '../src/feishu.js';
import { runDueDreams } from '../src/scheduler.js';
import type { DreamInput } from '../src/types.js';

const now = new Date('2026-11-30T19:05:00Z'); // 上海时间 12 月 1 日 03:05
function setup() {
  const store = new MemoryStore(':memory:');
  const service = new MemoryService(store, 'Asia/Shanghai', async (input: DreamInput) => ({
    summary: '已整理本批次来源', candidates: input.sources.map(source => ({
      kind: 'todo', content: source.body, sourceIds: [source.id],
    })),
  }), () => now);
  return { store, service, router: new BotRouter(service, 'owner') };
}

test('Bot 所有者限制、重复消息去重、确认记忆与上下文交接形成闭环', async () => {
  const { store, service, router } = setup();
  try {
    assert.equal(await router.handle({ id: 'intruder', userId: 'other', text: '/项目 secret 偷建' }), undefined);
    assert.equal(store.projects().length, 0);
    const create = { id: 'create', userId: 'owner', text: '/项目 alpha 项目甲' };
    const response = await router.handle(create);
    assert.equal(await router.handle(create), response);
    assert.equal(store.projects().length, 1);
    await router.handle({ id: 'input', userId: 'owner', text: '周三前补充验证结果' });
    assert.equal(store.memories('alpha').length, 0);
    const dream = await router.handle({ id: 'dream', userId: 'owner', text: '/dream' });
    assert.match(dream!, /新增 1 条候选/);
    const memory = store.memories('alpha')[0]!;
    assert.equal(memory.verification, 'candidate');
    await router.handle({ id: 'confirm', userId: 'owner', text: `/确认 ${memory.id}` });
    const context = await router.handle({ id: 'handoff', userId: 'owner', text: '/上下文 继续项目' });
    assert.match(context!, /周三前补充验证结果/);
    assert.match(context!, /confirmed/);
    assert.equal(service.search('alpha').length, 1);
  } finally { store.close(); }
});

test('Bot 项目切换后无法读取或更改其他项目的记忆', async () => {
  const { store, router } = setup();
  try {
    await router.handle({ id: 'a', userId: 'owner', text: '/项目 alpha 项目甲' });
    await router.handle({ id: 'note', userId: 'owner', text: '/记住 decision 采用方案 A' });
    const memory = store.memories('alpha')[0]!;
    await router.handle({ id: 'b', userId: 'owner', text: '/项目 beta 项目乙' });
    await assert.rejects(router.handle({ id: 'wrong', userId: 'owner', text: `/来源 ${memory.id}` }), /当前项目/);
    await assert.rejects(router.handle({ id: 'wrong2', userId: 'owner', text: `/归档 ${memory.id}` }), /当前项目/);
    assert.equal(store.memory(memory.id).status, 'active');
  } finally { store.close(); }
});

test('历史同步分页失败不推进检查点，重试不重复收录成功的页', async () => {
  const { store, service } = setup();
  service.createProject('alpha');
  const first = { message_id: 'om_1', create_time: '1796065500000', msg_type: 'text',
    body: { content: JSON.stringify({ text: '第一条' }) }, sender: { id: 'user', sender_type: 'user' } };
  let pageCalls = 0;
  try {
    await assert.rejects(syncChat(service, { chatId: 'oc_1', projectId: 'alpha' }, async () => {
      pageCalls++;
      if (pageCalls === 1) return { items: [first], hasMore: true, pageToken: 'second' };
      throw new Error('模拟断网');
    }, now), /模拟断网/);
    assert.equal(store.syncState('feishu-bot:oc_1')?.checkpoint, undefined);
    assert.equal(store.pendingSources('alpha', 100).length, 1);
    const requested: Array<{ start: string; end: string }> = [];
    await syncChat(service, { chatId: 'oc_1', projectId: 'alpha' }, async (_, start, end, token) => {
      requested.push({ start, end });
      return token ? { items: [{ ...first, message_id: 'om_2', body: { content: '{"text":"第二条"}' } }], hasMore: false }
        : { items: [first], hasMore: true, pageToken: 'second' };
    }, now);
    assert.equal(store.pendingSources('alpha', 100).length, 2);
    assert.equal(store.syncState('feishu-bot:oc_1')?.checkpoint, String(Math.floor(now.getTime() / 1000)));
    assert.ok(requested.every(item => item.end.length === 10));
    assert.equal(store.syncState('feishu-bot:oc_1')?.error, undefined);
  } finally { store.close(); }
});

test('分页 hasMore 缺失游标会报错，无法把部分采集误标为完成', async () => {
  const { store, service } = setup();
  service.createProject('alpha');
  try {
    await assert.rejects(syncChat(service, { chatId: 'oc_1', projectId: 'alpha' },
      async () => ({ items: [], hasMore: true }), now), /分页不完整/);
    assert.equal(store.syncState('feishu-bot:oc_1')?.checkpoint, undefined);
  } finally { store.close(); }
});

test('实时与历史消息去重，保留话题关系，编辑内容作为新版本收录', () => {
  const { store, service } = setup();
  service.createProject('alpha');
  try {
    const message = { message_id: 'om_1', create_time: '1796065500000', thread_id: 'omt_1',
      root_id: 'om_root', parent_id: 'om_parent', msg_type: 'text',
      body: { content: '{"text":"旧内容"}' }, sender: { id: 'user', sender_type: 'user' } };
    ingestChatMessage(service, 'alpha', 'oc_1', message);
    ingestChatMessage(service, 'alpha', 'oc_1', message);
    ingestChatMessage(service, 'alpha', 'oc_1', { ...message, body: { content: '{"text":"新内容"}' } });
    const sources = store.pendingSources('alpha', 100);
    assert.equal(sources.length, 2);
    assert.equal(JSON.parse(sources[0]!.locator).threadId, 'omt_1');
    assert.equal(sources[1]?.body, '新内容');
  } finally { store.close(); }
});

test('长消息完整分段保存，重复接收不会重复分段', () => {
  const { store, service } = setup();
  service.createProject('alpha');
  try {
    const body = '😀'.repeat(17000);
    const message = { message_id: 'om_long', create_time: '1796065500000', msg_type: 'text',
      body: { content: JSON.stringify({ text: body }) } };
    ingestChatMessage(service, 'alpha', 'oc_1', message);
    ingestChatMessage(service, 'alpha', 'oc_1', message);
    const sources = store.pendingSources('alpha', 100);
    assert.equal(sources.length, 3);
    assert.equal(sources.map(source => source.body).join(''), body);
    assert.ok(sources.every(source => source.body.length <= 16000));
  } finally { store.close(); }
});

test('每日整理使用上海日期，未到时间不执行，成功后当天不重复', async () => {
  const { store, service } = setup();
  service.createProject('alpha');
  try {
    service.capture({ projectId: 'alpha', content: '待跟进', origin: 'test', locator: 's', actor: 'u' });
    await runDueDreams(service, '03:00', new Date('2026-11-30T18:59:00Z'));
    assert.equal(store.dreams('alpha').length, 0);
    await runDueDreams(service, '03:00', now);
    assert.ok(store.hasDream('alpha', '2026-12-01', 'complete'));
    const count = store.dreams('alpha').length;
    await runDueDreams(service, '03:00', now);
    assert.equal(store.dreams('alpha').length, count);
  } finally { store.close(); }
});

test('采集存在失败时不自动生成当天整理完成标记', async () => {
  const { store, service } = setup();
  service.createProject('alpha');
  try {
    store.saveSyncState('feishu-bot:oc_1', { projectId: 'alpha', error: '历史同步失败' });
    await runDueDreams(service, '03:00', now);
    assert.ok(!store.hasDream('alpha', '2026-12-01', 'complete'));
  } finally { store.close(); }
});
