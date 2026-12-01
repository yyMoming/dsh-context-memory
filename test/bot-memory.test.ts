import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { MemoryStore } from '../src/store.js';
import { MemoryService } from '../src/service.js';
import { KnowledgeService } from '../src/knowledge.js';
import { Retrieval } from '../src/retrieval.js';
import { BotMemoryReader } from '../src/bot-memory.js';
import { createBotMemoryMcp } from '../src/botmux-mcp.js';
import { MemoryRuntime } from '../src/runtime.js';
import { createMemoryUi } from '../src/ui-service.js';
import { Config } from '../src/plugin.js';
import { handleBotmuxCommand } from '../src/bridge.js';
import { AgentService } from '../src/agents.js';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const caller = { requestLarkAppId: 'cli_memory', requestUserOpenId: 'ou_owner', senderType: 'user' };
const access = [{ appId: 'cli_memory', ownerOpenId: 'ou_owner', projectIds: ['toolbox', 'feishu-inbox'] }];
function setup() {
  const store = new MemoryStore(':memory:'); const memory = new MemoryService(store);
  for (const id of ['toolbox', 'feishu-inbox', 'other']) memory.createProject(id, id, `/tmp/${id}`);
  const knowledge = new KnowledgeService(memory, undefined, new Retrieval(store, {
    id: 'fixture', encode: async texts => texts.map(() => [1, 0]),
  }));
  const reader = new BotMemoryReader(() => knowledge, access);
  const capture = (projectId: string, content: string) => memory.capture({ projectId, content,
    origin: 'test', locator: `message:${content}`, actor: 'owner' });
  return { store, memory, knowledge, reader, capture };
}

test('专用 Bot 跨授权项目检索未整理原文，包含来源和时间，不受 cwd 限制', async () => {
  const { store, reader, capture } = setup();
  try {
    const a = capture('toolbox', 'SQLite 项目决定'); const b = capture('feishu-inbox', '今天 SSOT 门户进展');
    capture('other', '禁止读取的另一个项目');
    const result = await reader.read({ caller, operation: 'context', args: { query: 'SSOT 门户' } });
    const text = JSON.stringify(result);
    assert.match(text, /今天 SSOT 门户进展/); assert.match(text, /SQLite 项目决定/);
    assert.match(text, new RegExp(b.id)); assert.match(text, /occurredAt/); assert.match(text, /source/);
    assert.doesNotMatch(text, /禁止读取/);
    assert.equal(store.memories('feishu-inbox').length, 0);
    const audit = store.db.prepare('SELECT sourceIds FROM botmux_memory_reads').get()!;
    assert.ok(JSON.parse(String(audit.sourceIds)).includes(a.id));
  } finally { store.close(); }
});

test('缺少可信身份、其他 Bot、其他用户、自动轮次和越权项目均拒绝', async () => {
  const { store, reader } = setup();
  try {
    for (const identity of [undefined, { ...caller, requestUserOpenId: 'ou_other' }, { ...caller, requestLarkAppId: 'cli_other' },
      { ...caller, senderType: 'bot' }, { ...caller, source: 'schedule_creator' }]) {
      await assert.rejects(reader.read({ caller: identity, operation: 'status', args: {} }));
    }
    await assert.rejects(reader.read({ caller, operation: 'search', args: { query: '消息', projectId: 'other' } }), /授权范围/);
    assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM botmux_memory_reads').get()!.n, 0);
  } finally { store.close(); }
});

test('撤回与归档来源不再返回，显式原文读取也受权限和有效状态校验', async () => {
  const { store, memory, knowledge, reader, capture } = setup();
  try {
    const source = capture('feishu-inbox', '最新待办');
    const request = { caller, operation: 'source', args: { sourceId: source.id } };
    assert.match(JSON.stringify(await reader.read(request)), /最新待办/);
    knowledge.revoke('feishu-inbox', source.id, '测试撤回');
    await assert.rejects(reader.read(request), /撤回/);
    const archived = memory.record({ projectId: 'toolbox', content: '旧决定', origin: 'test', actor: 'owner', locator: 'old' });
    memory.archive('toolbox', archived.id);
    await assert.rejects(reader.read({ ...request, args: { sourceId: archived.sourceIds[0] } }), /失效/);
    const foreign = capture('other', '不可见');
    await assert.rejects(reader.read({ ...request, args: { sourceId: foreign.id } }), /授权范围/);
  } finally { store.close(); }
});

test('跨项目检索期间撤回先前命中时不返回过时资料', async () => {
  const { store, memory, knowledge, capture } = setup();
  try {
    const a = capture('toolbox', '需要撤回'); capture('feishu-inbox', '新消息');
    let searches = 0;
    const retrieval = new Retrieval(store, { id: 'changing', encode: async (texts, mode) => {
      if (mode === 'query' && ++searches === 2) knowledge.revoke('toolbox', a.id, '并发撤回');
      return texts.map(() => [1, 0]);
    } });
    const changing = new KnowledgeService(memory, undefined, retrieval);
    await assert.rejects(changing.retrieveAcross(['toolbox', 'feishu-inbox'], '消息'), /发生变化/);
  } finally { store.close(); }
});

test('MCP 只转发 Gateway 可信身份，模型参数不能自报身份，错误不降级查库', async () => {
  const { store, reader, capture } = setup();
  const server = createBotMemoryMcp((raw, signal) => reader.read(raw, signal));
  const client = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b); await client.connect(a);
  try {
    capture('feishu-inbox', '尚未整理的新消息');
    assert.equal((await client.listTools()).tools.length, 6);
    const noIdentity = await client.callTool({ name: 'memory_context', arguments: { query: '新消息', caller } });
    assert.equal(noIdentity.isError, true);
    assert.match(JSON.stringify(noIdentity.content), /缺少可核验的真人/);
    const reply = await client.callTool({ name: 'memory_context', arguments: { query: '新消息' }, _meta: { botmuxTrustedCaller: caller } });
    assert.notEqual(reply.isError, true); assert.match(JSON.stringify(reply.content), /尚未整理的新消息/);
  } finally { await client.close(); await server.close(); store.close(); }
});

test('读取范围由可信发起人决定，旧绑定和其他管理员不会自动获得收件箱权限', async () => {
  const { store, reader, knowledge, capture } = setup();
  try {
    capture('toolbox', '项目记忆'); capture('feishu-inbox', '个人群消息');
    assert.deepEqual(reader.commandProjects('cli_memory', 'ou_other', 'toolbox'), ['toolbox']);
    assert.deepEqual(reader.commandProjects('cli_other', 'ou_owner', 'toolbox'), ['toolbox']);
    const hits = await knowledge.retrieveAcross(['toolbox', 'feishu-inbox'], '项目');
    const text = knowledge.formatContext(Array.from({ length: 20 }, () => 'x'.repeat(80)), hits, 600);
    assert.ok(text.length <= 600);
    const limited = await reader.read({ caller, operation: 'search', args: { query: '项目', projectId: 'toolbox' } });
    assert.doesNotMatch(JSON.stringify(limited), /个人群消息/);
  } finally { store.close(); }
});

test('飞书 context 和 search 指令及智能体启动均使用授权范围的未整理原文', async () => {
  const { store, memory, knowledge, capture } = setup();
  const runtime = new MemoryRuntime(memory, undefined, '/no-botmux', undefined, undefined, access);
  runtime.knowledge = knowledge;
  const ui = createMemoryUi(memory, Config({ botmuxEnabled: true } as Config), runtime);
  const dir = await mkdtemp(join(tmpdir(), 'memory-read-'));
  try {
    runtime.botmux.bind({ appId: 'cli_memory', chatId: 'chat', projectId: 'toolbox' });
    capture('feishu-inbox', 'SSOT 门户最新消息');
    const request = { schemaVersion: 1, eventId: 'ctx', larkAppId: 'cli_memory', command: '/memory', args: 'context SSOT',
      chat: { chatId: 'chat', chatType: 'p2p' }, sender: { openId: 'ou_owner' }, privileges: { canTalk: true, canOperate: true } };
    assert.match((await handleBotmuxCommand(runtime, ui.api, request)).reply.text, /SSOT 门户最新消息/);
    assert.match((await handleBotmuxCommand(runtime, ui.api, { ...request, eventId: 'search', args: 'search SSOT' })).reply.text, /SSOT 门户最新消息/);
    runtime.botmux.bots = [{ appId: 'cli_memory', name: 'memory', cli: 'codex' }];
    let prompt = '';
    const agents = new AgentService(runtime.botmux, dir, async args => {
      prompt = await readFile(args[args.indexOf('--prompt-file') + 1]!, 'utf8');
      return JSON.stringify({ sessionId: 's1', state: 'running' });
    }, undefined, (projectId, appId, task) => knowledge.contextAcross(runtime.botMemory.agentProjects(appId, projectId), task));
    agents.configure({ id: 'test', projectId: 'toolbox', appId: 'cli_memory', name: '助手', role: '检查进展' });
    agents.start('toolbox', 'test', 'SSOT 进展'); await agents.drain();
    assert.match(prompt, /SSOT 门户最新消息/); assert.match(prompt, /source/);
  } finally { await ui.dispose(); store.close(); await rm(dir, { recursive: true }); }
});
