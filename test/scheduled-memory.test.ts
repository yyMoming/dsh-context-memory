import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { MemoryStore } from '../src/store.js';
import { MemoryService } from '../src/service.js';
import { KnowledgeService } from '../src/knowledge.js';
import { Retrieval } from '../src/retrieval.js';
import { BotMemoryReader } from '../src/bot-memory.js';
import { BotTasks } from '../src/bot-tasks.js';
import { TaskService } from '../src/tasks.js';
import { createBotMemoryMcp } from '../src/botmux-mcp.js';

const access = [{ appId: 'cli_memory', ownerOpenId: 'ou_owner', projectIds: ['a', 'b'] }];
const scheduled = [{ ...access[0]!, taskId: '4afad446', projectIds: ['a'] }];
const caller = { requestLarkAppId: 'cli_memory', requestUserOpenId: 'ou_owner', senderType: 'user',
  source: 'schedule_creator', taskId: '4afad446', turnId: 'scheduled-turn' };
function setup() {
  const store = new MemoryStore(':memory:'); const memory = new MemoryService(store);
  for (const id of ['a', 'b']) memory.createProject(id, id);
  const knowledge = new KnowledgeService(memory, undefined, new Retrieval(store, {
    id: 'fixture', encode: async texts => texts.map(() => [1, 0]),
  }));
  memory.capture({ projectId: 'a', content: '需要跟进的部署', origin: 'test', locator: 'a', actor: 'owner' });
  memory.capture({ projectId: 'b', content: '未委托的项目', origin: 'test', locator: 'b', actor: 'owner' });
  return { store, memory, knowledge, reader: new BotMemoryReader(() => knowledge, access, scheduled) };
}

test('指定定时任务经真实 MCP 接缝可只读授权子集，保留来源与审计', async () => {
  const { store, memory, reader } = setup();
  const tasks = new BotTasks(() => new TaskService(memory), access, access, scheduled);
  const server = createBotMemoryMcp((raw, signal) => reader.read(raw, signal), (raw, signal) => tasks.handle(raw, signal));
  const client = new Client({ name: 'schedule-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair(); await server.connect(b); await client.connect(a);
  try {
    const result = await client.callTool({ name: 'memory_context', arguments: { query: '部署' }, _meta: { botmuxTrustedCaller: caller } });
    assert.notEqual(result.isError, true, JSON.stringify(result));
    assert.match(JSON.stringify(result), /需要跟进的部署/);
    assert.doesNotMatch(JSON.stringify(result), /未委托的项目/);
    const list = await client.callTool({ name: 'memory_tasks', arguments: {}, _meta: { botmuxTrustedCaller: caller } });
    assert.notEqual(list.isError, true, JSON.stringify(list));
    const audit = store.db.prepare('SELECT taskId,source FROM botmux_memory_reads').get()!;
    assert.equal(audit.taskId, '4afad446'); assert.equal(audit.source, 'schedule_creator');
    const write = await client.callTool({ name: 'memory_task_update', arguments: {
      memoryId: 'unused', sourceId: 'unused', state: 'done', version: 0,
    }, _meta: { botmuxTrustedCaller: caller } });
    assert.equal(write.isError, true);
  } finally { await client.close(); await server.close(); store.close(); }
});

test('委托拒绝其他任务、身份、来源、越权项目及已撤销授权', async () => {
  const { store, knowledge, reader, memory } = setup();
  try {
    for (const identity of [undefined, { ...caller, taskId: undefined }, { ...caller, taskId: 'other' },
      { ...caller, requestUserOpenId: 'other' }, { ...caller, requestLarkAppId: 'other' },
      { ...caller, senderType: 'bot' }, { ...caller, source: 'failed_turn_recovery' },
      { ...caller, source: undefined }, { ...caller, turnId: undefined }]) {
      await assert.rejects(reader.read({ caller: identity, operation: 'status', args: {} }));
    }
    await assert.rejects(reader.read({ caller, operation: 'status', args: { projectId: 'b' } }));
    const revoked = new BotMemoryReader(() => knowledge, access, []);
    await assert.rejects(revoked.read({ caller, operation: 'status', args: {} }));
    const tasks = new BotTasks(() => new TaskService(memory), access, access, scheduled);
    await assert.rejects(tasks.handle({ caller, operation: 'update', args: {} }), /定时|自动|只读/);
    assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM botmux_memory_reads').get()!.n, 0);
  } finally { store.close(); }
});

test('定时授权必须属于同一 Bot 和用户的现有读取范围，任务配置不得重复', () => {
  const { store, knowledge } = setup();
  try {
    for (const grants of [[{ ...scheduled[0]!, projectIds: ['c'] }], [{ ...scheduled[0]!, ownerOpenId: 'other' }],
      [scheduled[0]!, scheduled[0]!]]) {
      assert.throws(() => new BotMemoryReader(() => knowledge, access, grants));
    }
  } finally { store.close(); }
});

test('旧六列审计表可迁移，未授权项目原文读取与模型自报身份均拒绝', async () => {
  const { store, memory, knowledge } = setup();
  store.db.exec('DROP TABLE botmux_memory_reads; CREATE TABLE botmux_memory_reads(id TEXT PRIMARY KEY,appId TEXT,operation TEXT,projectIds TEXT,sourceIds TEXT,createdAt TEXT)');
  const reader = new BotMemoryReader(() => knowledge, access, scheduled);
  const server = createBotMemoryMcp((raw, signal) => reader.read(raw, signal));
  const client = new Client({ name: 'untrusted-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair(); await server.connect(b); await client.connect(a);
  try {
    const foreign = memory.capture({ projectId: 'b', content: '禁止读取', origin: 'test', locator: 'foreign', actor: 'owner' });
    await assert.rejects(reader.read({ caller, operation: 'source', args: { sourceId: foreign.id } }));
    const fake = await client.callTool({ name: 'memory_status', arguments: { caller } });
    assert.equal(fake.isError, true);
    await reader.read({ caller, operation: 'status', args: {} });
    assert.equal(store.db.prepare('SELECT taskId FROM botmux_memory_reads').get()!.taskId, caller.taskId);
  } finally { await client.close(); await server.close(); store.close(); }
});
