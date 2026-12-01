import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../src/store.js';
import { MemoryService } from '../src/service.js';
import { TaskService } from '../src/tasks.js';
import { taskProgress } from '../src/task-state.js';
import { KnowledgeService } from '../src/knowledge.js';
import { BotTasks } from '../src/bot-tasks.js';
import { Retrieval } from '../src/retrieval.js';
import type { Analyze } from '../src/insights.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createBotMemoryMcp } from '../src/botmux-mcp.js';
import { MemoryRuntime } from '../src/runtime.js';
import { createMemoryUi } from '../src/ui-service.js';
import { Config } from '../src/plugin.js';
import { parseModelJson, hostJson } from '../src/dreamer.js';

function setup(analyze?: Analyze) {
  const store = new MemoryStore(':memory:'); const memory = new MemoryService(store);
  memory.createProject('a', '项目甲'); memory.createProject('b', '项目乙');
  const tasks = new TaskService(memory, analyze, source => source.actor === 'ou_owner' && source.origin !== 'botmux-session');
  const record = (content = '部署 SSOT 到 BOE', projectId = 'a') => memory.record({ projectId, content,
    kind: 'todo', actor: 'owner', origin: 'test', locator: 'initial', occurredAt: '2026-11-30T00:00:00Z' }, 'confirmed');
  const source = (content: string, actor = 'colleague', projectId = 'a', origin = 'lark-user-personal') => memory.capture({
    projectId, content, actor, origin, locator: JSON.stringify({ appId: 'cli_memory', chatId: 'chat', messageId: content }),
  });
  return { store, memory, tasks, record, source };
}

test('确认记忆不等于完成；信息不明的旧待办保留为线索', () => {
  const { store, tasks, record } = setup();
  try {
    record(); record('请帮忙部署，消息未说明具体项目或环境');
    assert.deepEqual(tasks.list('a').map(t => t.state).sort(), ['needs_details', 'open']);
  } finally { store.close(); }
});

test('他人和 Agent 报告完成只形成一条可核实建议，接受后退出活跃状态', async () => {
  let id = ''; let sid = '';
  const { store, tasks, record, source } = setup(async () => ({ signals: [{ memoryId: id, sourceId: sid,
    state: 'done', quote: 'SSOT 已部署完成', unambiguous: true }] }));
  try {
    id = record().id; sid = source('SSOT 已部署完成').id;
    tasks.applySignals(await tasks.interpret(['a'], [store.source(sid)!]));
    tasks.applySignals(await tasks.interpret(['a'], [store.source(sid)!]));
    const pending = tasks.list('a')[0]!;
    assert.equal(pending.state, 'completion_reported'); assert.equal(pending.suggestions.length, 1);
    tasks.review('a', String(pending.suggestions[0]!.id), true, pending.version);
    assert.equal(tasks.list('a')[0]!.state, 'done');
    assert.equal(store.db.prepare('SELECT state FROM memory_tasks WHERE memoryId=?').get(id)!.state, 'done');
  } finally { store.close(); }
});

test('明确本人完成可直接更新；未完成、问句及模糊关联都不能关单', async () => {
  let id = ''; let sid = ''; let unique = true; let quote = '';
  const { store, tasks, record, source } = setup(async () => ({ signals: [{ memoryId: id, sourceId: sid,
    state: 'done', quote, unambiguous: unique }] }));
  try {
    id = record().id; const s = source('SSOT 是否部署完成？', 'ou_owner'); sid = s.id; quote = s.body;
    tasks.applySignals(await tasks.interpret(['a'], [s]));
    assert.equal(tasks.list('a')[0]!.state, 'open'); assert.equal(tasks.list('a')[0]!.suggestions.length, 0);
    const s2 = source('SSOT 已部署完成', 'ou_owner'); sid = s2.id; quote = s2.body; unique = false;
    tasks.applySignals(await tasks.interpret(['a'], [s2])); assert.notEqual(tasks.list('a')[0]!.state, 'done');
    unique = true;
    tasks.applySignals(await tasks.interpret(['a'], [s2])); assert.equal(tasks.list('a')[0]!.state, 'done');
  } finally { store.close(); }
});

test('旧状态版本、输入以外引用和模型失败保留状态与检查点', async () => {
  const { store, tasks, record, source, memory } = setup(async () => { throw new Error('model failed'); });
  try {
    const item = record(); const s = source('SSOT 正在部署');
    tasks.set('a', item.id, 'in_progress', { actor: 'owner', sourceId: s.id, version: 0 });
    assert.throws(() => tasks.userUpdate('a', item.id, 'done', '本人确认完成', 0), /变化/);
    await assert.rejects(tasks.reconcile('a'), /资料和进度已保留/);
    assert.equal(store.db.prepare('SELECT throughSeq FROM task_scan WHERE projectId=?').get('a')!.throughSeq, 0);
    const fake = new TaskService(memory, async () => ({ signals: [{ memoryId: item.id, sourceId: 'foreign', state: 'done', quote: 'fake', unambiguous: true }] }));
    await assert.rejects(fake.interpret(['a'], [s]), /输入以外/);
    assert.equal(tasks.list('a')[0]!.state, 'in_progress');
  } finally { store.close(); }
});

test('完成依据撤回后重新标为待核实，不继续声称已完成', () => {
  const { store, memory, tasks, record, source } = setup();
  try {
    const item = record(); const evidence = source('SSOT 已部署完成', 'ou_owner');
    tasks.set('a', item.id, 'done', { sourceId: evidence.id, actor: 'owner' });
    new KnowledgeService(memory).revoke('a', evidence.id, '原消息撤回');
    const current = tasks.list('a')[0]!;
    assert.equal(current.state, 'completion_reported'); assert.equal(current.evidenceUnavailable, true);
  } finally { store.close(); }
});

test('旧消息不重开已完成事项，取消也有独立状态；用户可以明确重新跟进', () => {
  const { store, tasks, record, source } = setup();
  try {
    const item = record(); const e = source('本人取消 SSOT 部署', 'ou_owner');
    tasks.set('a', item.id, 'cancelled', { sourceId: e.id, actor: 'owner', dedupe: 'cancel' });
    tasks.set('a', item.id, 'cancelled', { sourceId: e.id, actor: 'owner', dedupe: 'cancel', version: 0 });
    tasks.applySignals([{ memoryId: item.id, sourceId: e.id, state: 'open', quote: e.body, unambiguous: true }]);
    assert.equal(tasks.list('a')[0]!.state, 'cancelled');
    tasks.userUpdate('a', item.id, 'open', '重新跟进此部署', 1);
    assert.equal(tasks.list('a')[0]!.state, 'open');
  } finally { store.close(); }
});

test('不明确的旧请求和完成线索不继续发送到期催办', () => {
  const { store, memory, tasks, record, source } = setup();
  try {
    const item = record('帮忙部署，具体环境不明'); const knowledge = new KnowledgeService(memory);
    knowledge.task('a', item.id, '我', '2026-01-01T00:00:00Z');
    tasks.set('a', item.id, 'needs_details', { actor: 'owner' });
    knowledge.brief('a'); assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM memory_notifications').get()!.n, 0);
    const evidence = source('SSOT 已部署完成');
    tasks.applySignals([{ memoryId: item.id, sourceId: evidence.id, quote: evidence.body, state: 'done', unambiguous: true }]);
    knowledge.brief('a'); assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM memory_notifications').get()!.n, 0);
  } finally { store.close(); }
});

test('MCP 更新仅接受已授权本人最新消息，核对唯一关联并保持轮次幂等', async () => {
  let id = ''; let sid = '';
  const { store, tasks, record, source } = setup(async () => ({ signals: [{ memoryId: id, sourceId: sid,
    state: 'done', quote: 'SSOT 已部署完成', unambiguous: true }] }));
  const grants = [{ appId: 'cli_memory', ownerOpenId: 'ou_owner', projectIds: ['a'] }];
  const bot = new BotTasks(() => tasks, grants, grants);
  const caller = { requestLarkAppId: 'cli_memory', requestUserOpenId: 'ou_owner', senderType: 'user', turnId: 'turn1' };
  try {
    id = record().id; const e = source('SSOT 已部署完成', 'ou_owner', 'a', 'botmux-feishu'); sid = e.id;
    const request = { caller, operation: 'update', args: { memoryId: id, sourceId: sid, state: 'done', version: 0 } };
    await assert.rejects(bot.handle({ ...request, caller: { ...caller, requestUserOpenId: 'other' } }), /权限/);
    await assert.rejects(new BotTasks(() => tasks, grants, []).handle(request), /权限/);
    await bot.handle(request); await bot.handle(request);
    assert.equal(taskProgress(store, store.memory(id)).state, 'done');
    assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM task_events').get()!.n, 1);
  } finally { store.close(); }
});

test('原始资料的 RAG 命中也携带关联待办完成状态，供 Bot 排除已办事项', async () => {
  const { store, memory, tasks, record, source } = setup();
  try {
    const item = record(); const done = source('SSOT 已部署完成', 'ou_owner');
    tasks.set('a', item.id, 'done', { sourceId: done.id, actor: 'owner' });
    const retrieval = new Retrieval(store, { id: 'test', encode: async texts => texts.map(() => [1, 0]) });
    const hits = await retrieval.search('a', 'SSOT 部署');
    assert.ok(hits.some(hit => hit.task?.state === 'done' || hit.relatedTasks?.some(task => task.state === 'done')));
  } finally { store.close(); }
});

test('单条消息关联多项时不自动关单；条件句也不能成为完成依据', async () => {
  let ids: string[] = []; let sid = '';
  const { store, tasks, record, source } = setup(async () => ({ signals: ids.map(memoryId => ({ memoryId, sourceId: sid,
    state: 'done', quote: '部署完成', unambiguous: true })) }));
  try {
    ids = [record('部署 SSOT 到 BOE').id, record('部署门户到 BOE').id];
    const s = source('部署完成', 'ou_owner'); sid = s.id;
    assert.equal((await tasks.interpret(['a'], [s])).length, 0);
    tasks.applySignals([{ memoryId: ids[0]!, sourceId: source('如果部署完成后再通知我', 'ou_owner').id,
      state: 'done', quote: '部署完成', unambiguous: true }]);
    assert.ok(tasks.list('a').every(task => task.state === 'open'));
  } finally { store.close(); }
});

test('延期保留原事项与事件依据，重复扫描不会重复生成已驳回建议', async () => {
  const { store, tasks, record, source } = setup();
  try {
    const t = record();
    tasks.userUpdate('a', t.id, 'open', '本人延期至周五', 0, '2026-12-04T10:00:00Z');
    assert.equal(tasks.list('a')[0]!.dueAt, '2026-12-04T10:00:00.000Z');
    const s = source('SSOT 已部署完成');
    const sig = { memoryId: t.id, sourceId: s.id, state: 'done' as const, quote: s.body, unambiguous: true };
    tasks.applySignals([sig]); const pending = tasks.list('a')[0]!;
    tasks.review('a', String(pending.suggestions[0]!.id), false, pending.version);
    tasks.applySignals([sig]);
    assert.equal(tasks.list('a')[0]!.suggestions.length, 0);
    assert.equal(tasks.list('a')[0]!.state, 'open');
    assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM task_suggestions').get()!.n, 1);
  } finally { store.close(); }
});

test('模型对事项版本的异步旧判断不覆盖用户的较新确认', async () => {
  let id = ''; let sid = ''; let finish!: () => void;
  const ready = new Promise<void>(resolve => { finish = resolve; });
  const { store, tasks, record, source } = setup(async () => {
    await ready; return { signals: [{ memoryId: id, sourceId: sid, state: 'done', quote: 'SSOT 已部署完成', unambiguous: true }] };
  });
  try {
    id = record().id; const s = source('SSOT 已部署完成'); sid = s.id;
    const work = tasks.interpret(['a'], [s]);
    tasks.userUpdate('a', id, 'blocked', '本人核实还有阻塞，尚未完成', 0);
    finish(); await assert.rejects(work, /状态已变化/);
    assert.equal(tasks.list('a')[0]!.state, 'blocked');
  } finally { store.close(); }
});

test('跨项目完成依据撤回会使目标项目缓存失效；分片不能用于自动关单', () => {
  const { store, memory, tasks, record, source } = setup();
  try {
    const t = record(); const proof = source('SSOT 已部署完成', 'ou_owner', 'b');
    tasks.set('a', t.id, 'done', { sourceId: proof.id, actor: 'owner' });
    const before = store.project('a').revision;
    new KnowledgeService(memory).revoke('b', proof.id, '收回完成声明');
    assert.ok(store.project('a').revision > before);
    assert.equal(tasks.list('a')[0]!.state, 'completion_reported');
    const fragment = memory.capture({ projectId: 'a', actor: 'ou_owner', origin: 'botmux-feishu', content: '部署完成',
      locator: JSON.stringify({ appId: 'cli_memory', chatId: 'chat', messageId: 'long', part: 2 }) });
    tasks.applySignals([{ memoryId: t.id, sourceId: fragment.id, state: 'done', quote: '部署完成', unambiguous: true }]);
    assert.equal(tasks.list('a')[0]!.state, 'completion_reported');
  } finally { store.close(); }
});

test('MCP 工具链保留宿主轮次身份并允许明确本人更新，缺少身份不写状态', async () => {
  let id = ''; let sid = '';
  const { store, tasks, record, source } = setup(async () => ({ signals: [{ memoryId: id, sourceId: sid,
    state: 'done', quote: 'SSOT 已部署完成', unambiguous: true }] }));
  const grants = [{ appId: 'cli_memory', ownerOpenId: 'ou_owner', projectIds: ['a'] }];
  const bot = new BotTasks(() => tasks, grants, grants);
  const server = createBotMemoryMcp(async () => ({}), (raw, signal) => bot.handle(raw, signal));
  const client = new Client({ name: 'task-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair(); await server.connect(b); await client.connect(a);
  try {
    id = record().id; sid = source('SSOT 已部署完成', 'ou_owner', 'a', 'botmux-feishu').id;
    const args = { memoryId: id, sourceId: sid, state: 'done', version: 0 };
    const rejected = await client.callTool({ name: 'memory_task_update', arguments: args });
    assert.equal(rejected.isError, true); assert.equal(tasks.list('a')[0]!.state, 'open');
    const result = await client.callTool({ name: 'memory_task_update', arguments: args, _meta: {
      botmuxTrustedCaller: { requestLarkAppId: 'cli_memory', requestUserOpenId: 'ou_owner', senderType: 'user', turnId: 'real-turn' },
    } });
    assert.notEqual(result.isError, true); assert.equal(tasks.list('a')[0]!.state, 'done');
  } finally { await client.close(); await server.close(); store.close(); }
});

test('页面更新待办无需填写来源 ID，写入依据并保留独立的记忆确认状态', async () => {
  const { store, memory } = setup();
  const runtime = new MemoryRuntime(memory); const ui = createMemoryUi(memory, Config({} as Config), runtime);
  try {
    const item = memory.record({ projectId: 'a', content: '核对 SSOT 部署', kind: 'todo', origin: 'test', actor: 'owner', locator: 't' });
    await ui.api.knowledge({ operation: 'taskUpdate', projectId: 'a', memoryId: item.id, state: 'done', note: '本人确认部署与验证都已完成', version: 0 });
    const task = ui.api.getState('a').tasks[0]!;
    assert.equal(task.state, 'done'); assert.equal(task.verification, 'candidate');
    assert.match(store.source(task.evidenceSourceId!)!.body, /核对 SSOT 部署/);
    const count = store.db.prepare('SELECT COUNT(*) AS n FROM sources').get()!.n;
    await assert.rejects(ui.api.knowledge({ operation: 'taskUpdate', projectId: 'a', memoryId: item.id, state: 'open', note: '过时操作', version: 0 }), /已变化/);
    assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM sources').get()!.n, count);
  } finally { await ui.dispose(); store.close(); }
});

test('结构化模型输出只规范化完整 JSON 代码块，不接受前后杂文或截断结果', () => {
  assert.deepEqual(parseModelJson('```json\n{"signals":[]}\n```'), { signals: [] });
  assert.deepEqual(parseModelJson('  {"signals":[]}  '), { signals: [] });
  assert.throws(() => parseModelJson('说明：{"signals":[]}'));
  assert.throws(() => parseModelJson('```json\n{"signals":['));
  assert.throws(() => parseModelJson('{"signals":[]}\n{"signals":[]}'));
});

test('模型失败仅暴露受控代码和 HTTP 状态，不记录提供方原始错误消息', async () => {
  const ctx = { llm: { stream: async function* () { yield { type: 'finish', reason: { kind: 'error', failure: {
    code: 'request_failed', status: 400, message: 'secret=do-not-display',
  } } }; } } };
  await assert.rejects(hostJson(ctx as never, 'provider', 'model', 'test')({}), error => {
    assert.match(String(error), /request_failed.*400/); assert.doesNotMatch(String(error), /do-not-display/); return true;
  });
});
