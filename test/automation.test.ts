import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryStore } from '../src/store.js';
import { MemoryService } from '../src/service.js';
import { InsightService } from '../src/insights.js';
import { BotmuxConnector } from '../src/botmux.js';
import { AgentService } from '../src/agents.js';
import { MemoryRuntime } from '../src/runtime.js';
import { createMemoryUi } from '../src/ui-service.js';
import { Config } from '../src/plugin.js';
import { handleBotmuxCommand, startBridge } from '../src/bridge.js';
import { callBridge } from '../src/botmux-client.js';

function setup() {
  const store = new MemoryStore(':memory:'); const memory = new MemoryService(store);
  memory.createProject('a', '甲', '/tmp/memory-a'); memory.createProject('b', '乙');
  const connector = new BotmuxConnector(memory, '/no-botmux');
  return { store, memory, connector };
}
const event = { event: 'prompt.submit', emittedAt: '2026-11-30T12:00:00Z', larkAppId: 'cli_test', chatId: 'oc_test',
  senderOpenId: 'ou_owner', messageId: 'om_test', sessionId: 'session-1', content: '下周需要完成飞书接入' };

test('botmux 仅收录绑定对话，事件去重且不会静默改变项目归属', () => {
  const { store, connector } = setup();
  try {
    assert.equal(connector.ingest(event).captured, 0);
    connector.bind({ appId: 'cli_test', chatId: 'oc_test', projectId: 'a' });
    assert.equal(connector.ingest(event).captured, 1);
    assert.equal(connector.ingest(event).captured, 0);
    assert.equal(store.pendingSources('a', 20).length, 1);
    assert.equal(store.pendingSources('b', 20).length, 0);
    assert.match(store.pendingSources('a', 20)[0]!.locator, /session-1/);
    assert.throws(() => connector.bind({ appId: 'cli_test', chatId: 'oc_test', projectId: 'b' }), /归属/);
    assert.throws(() => connector.ingest({ ...event, messageId: 'truncated', contentTruncated: true }), /截断/);
  } finally { store.close(); }
});

test('会话记录排除卡片原始结构，结束状态不代表成果已验证', () => {
  const { store, connector } = setup();
  try {
    connector.bind({ appId: 'cli_test', chatId: 'oc_test', projectId: 'a' });
    assert.equal(connector.ingest({ ...event, event: 'outbound.reply', msgType: 'interactive', content: '{"thinking":"private"}' }).captured, 0);
    connector.ingest({ ...event, event: 'outbound.reply', msgType: 'text', content: '{"text":"最终答复"}' });
    connector.ingest({ ...event, event: 'turn.finished', content: undefined, turnId: 't1', terminalStatus: 'completed' });
    const text = JSON.stringify(store.pendingSources('a', 20));
    assert.match(text, /最终答复/); assert.match(text, /不代表任务成果已验证/); assert.doesNotMatch(text, /private/);
  } finally { store.close(); }
});

test('洞察必须引用本项目本批原始资料，保留观察范围而不自动写入事实', async () => {
  const { store, memory } = setup();
  try {
    const source = memory.capture({ projectId: 'a', content: '依赖审批还没完成', origin: 'test', actor: 'owner', locator: 'msg:1' });
    const insights = new InsightService(memory, async () => ({ summary: '审批是阻塞项', findings: [
      { kind: 'risk', content: '建议先确认审批负责人', sourceIds: [source.id] },
    ] }));
    const report = await insights.generate('a');
    assert.equal(report.sourceCount, 1); assert.equal(report.findings[0]?.kind, 'risk');
    assert.equal(memory.search('a').length, 0);
    const invalid = new InsightService(memory, async () => ({ summary: '伪造引用', findings: [
      { kind: 'progress', content: '已经完成', sourceIds: ['foreign'] },
    ] }));
    await assert.rejects(invalid.generate('a'), /以外的来源/);
    assert.equal(insights.list('a').length, 1);
  } finally { store.close(); }
});

test('洞察生成期间资料发生变化则拒绝保存，模型失败不修改整理检查点', async () => {
  const { store, memory } = setup();
  try {
    memory.capture({ projectId: 'a', content: '资料', actor: 'owner', origin: 'test', locator: '1' });
    const insights = new InsightService(memory, async () => {
      memory.capture({ projectId: 'a', content: '新资料', actor: 'owner', origin: 'test', locator: '2' });
      return { summary: '过时的观察', findings: [] };
    });
    await assert.rejects(insights.generate('a'), /发生变化/);
    assert.equal(insights.list('a').length, 0); assert.equal(store.pendingSources('a', 20).length, 2);
  } finally { store.close(); }
});

test('智能体使用项目目录与上下文，收录最终答复且重复轮询不重复导入', async () => {
  const { store, memory, connector } = setup();
  const dir = await mkdtemp(join(tmpdir(), 'memory-agent-'));
  try {
    connector.bots = [{ appId: 'cli_test', name: 'test', cli: 'codex' }];
    memory.record({ projectId: 'a', content: '第一版不做模型分类', kind: 'decision', actor: 'owner', origin: 'test', locator: '1' }, 'confirmed');
    let starts = 0;
    const agents = new AgentService(connector, dir, async args => {
      if (args[1] === 'start') {
        starts++; assert.equal(args[args.indexOf('--working-dir') + 1], '/tmp/memory-a');
        const path = args[args.indexOf('--prompt-file') + 1]!;
        assert.equal((await stat(path)).mode & 0o777, 0o600);
        const prompt = await readFile(path, 'utf8');
        assert.match(prompt, /第一版不做模型分类/); assert.match(prompt, /只检查，不修改/);
        return JSON.stringify({ sessionId: 'hl_test', triggerId: 't1', state: 'running' });
      }
      return JSON.stringify({ sessionId: 'hl_test', triggerId: 't1', state: 'completed', output: { content: '已检查，仍有一个待核实问题' } });
    });
    agents.configure({ id: 'a-research', projectId: 'a', appId: 'cli_test', name: '研究助手', role: '只检查，不修改' });
    agents.start('a', 'a-research', '检查现状');
    assert.throws(() => agents.start('a', 'a-research', '再检查'), /已有/);
    await agents.drain(); await agents.poll(); await agents.poll();
    assert.equal(starts, 1); assert.equal(agents.runs('a')[0]?.state, 'completed');
    assert.equal(store.pendingSources('a', 20).filter(source => source.origin === 'botmux-session').length, 1);
    assert.equal(memory.search('a').length, 1); // the Agent answer has not become confirmed memory
    assert.throws(() => agents.configure({ id: 'a-research', projectId: 'b', appId: 'cli_test', name: 'bad', role: 'role' }), /目录/);
  } finally { store.close(); await rm(dir, { recursive: true }); }
});

test('飞书插件指令验证宿主管理权限，按对话绑定隔离，并按事件幂等', async () => {
  const { store, memory } = setup(); const runtime = new MemoryRuntime(memory);
  const ui = createMemoryUi(memory, Config({ botmuxEnabled: true } as Config), runtime);
  const request = { schemaVersion: 1, eventId: 'e1', larkAppId: 'cli_test', command: '/memory', args: 'bind a',
    chat: { chatId: 'oc_test', chatType: 'p2p' }, sender: { openId: 'owner' }, privileges: { canTalk: true, canOperate: true } };
  try {
    assert.throws(() => handleBotmuxCommand(runtime, ui.api, { ...request, privileges: { canTalk: true, canOperate: false } }), /管理者/);
    handleBotmuxCommand(runtime, ui.api, request);
    const capture = { ...request, eventId: 'e2', args: 'capture 需要确认权限' };
    assert.deepEqual(handleBotmuxCommand(runtime, ui.api, capture), handleBotmuxCommand(runtime, ui.api, capture));
    assert.equal(store.pendingSources('a', 20).length, 1);
    assert.throws(() => handleBotmuxCommand(runtime, ui.api, { ...request, eventId: 'e3', args: 'context', chat: { chatId: 'other', chatType: 'p2p' } }), /绑定/);
    assert.throws(() => ui.api.getEvidence('b', [store.pendingSources('a', 20)[0]!.id]), /当前项目/);
  } finally { await ui.dispose(); store.close(); }
});

test('本机桥接只监听私有 socket，拒绝重复实例并响应真实客户端请求', async () => {
  const { store, memory } = setup(); const runtime = new MemoryRuntime(memory);
  const ui = createMemoryUi(memory, Config({ botmuxEnabled: true } as Config), runtime);
  const dir = await mkdtemp(join(tmpdir(), 'cm-')); const socket = join(dir, 'b.sock');
  const previous = process.env.DSH_MEMORY_SOCKET; process.env.DSH_MEMORY_SOCKET = socket;
  const close = await startBridge(socket, runtime, ui.api);
  try {
    assert.equal((await stat(socket)).mode & 0o777, 0o600);
    await assert.rejects(startBridge(socket, runtime, ui.api), /已存在/);
    const result = await callBridge('/hook', event) as { captured: number };
    assert.equal(result.captured, 0);
  } finally {
    if (previous === undefined) delete process.env.DSH_MEMORY_SOCKET; else process.env.DSH_MEMORY_SOCKET = previous;
    await close(); await ui.dispose(); store.close(); await rm(dir, { recursive: true });
  }
});

test('普通飞书轮次只导入已核验身份的最终答复，未就绪时继续等待', async () => {
  const { TurnResultCollector } = await import('../src/turn-results.js');
  const { store, memory } = setup();
  let calls = 0;
  const collector = new TurnResultCollector(memory, async reference => {
    calls++;
    if (calls === 1) return { status: 'not_ready' };
    return { status: 'ready', result: { ref: { botId: reference.appId, sessionId: reference.sessionId, turnId: reference.turnId },
      source: { chatId: reference.chatId }, execution: { status: 'completed' },
      output: { status: 'available', content: '最终答复：验证仍待完成' } } };
  });
  try {
    const ref = { appId: 'cli_test', chatId: 'oc_test', sessionId: 's1', turnId: 'om_1', projectId: 'a' };
    collector.queue(ref); collector.queue(ref);
    await collector.poll(); assert.equal(collector.states('a')[0]?.status, 'pending');
    await collector.poll(); await collector.poll();
    assert.equal(calls, 2); assert.equal(collector.states('a')[0]?.status, 'imported');
    assert.equal(store.pendingSources('a', 20).length, 1);
    assert.equal(memory.search('a').length, 0);
    const wrong = new TurnResultCollector(memory, async () => ({ status: 'ready', result: {
      ref: { botId: 'cli_other', sessionId: 's1', turnId: 'om_2' }, source: { chatId: 'other' },
      execution: { status: 'completed' }, output: { status: 'available', content: '不应导入' },
    } }));
    wrong.queue({ ...ref, turnId: 'om_2' }); await wrong.poll();
    assert.equal(collector.states('a')[0]?.status, 'identity_mismatch');
    assert.equal(store.pendingSources('a', 20).length, 1);
  } finally { store.close(); }
});

test('DSH 离线时只为已绑定对话保存事件，重放收件箱保持幂等', async () => {
  const { enqueueEvent, drainInbox } = await import('../src/event-inbox.js');
  const { store, memory } = setup();
  const dir = await mkdtemp(join(tmpdir(), 'cm-inbox-'));
  const socket = join(dir, 'b.sock'); const connector = new BotmuxConnector(memory, '/no-botmux', socket);
  try {
    connector.bind({ appId: 'cli_test', chatId: 'oc_test', projectId: 'a' });
    assert.equal(await enqueueEvent({ ...event, chatId: 'unbound' }, socket), undefined);
    const path = await enqueueEvent(event, socket);
    assert.ok(path); assert.equal((await stat(path)).mode & 0o777, 0o600);
    await enqueueEvent(event, socket); await drainInbox(connector, socket);
    assert.equal(store.pendingSources('a', 20).length, 1);
    await enqueueEvent(event, socket); await drainInbox(connector, socket);
    assert.equal(store.pendingSources('a', 20).length, 1);
  } finally { store.close(); await rm(dir, { recursive: true }); }
});

test('CLI 启动预算和模型等待参数相互独立，超时保持未知并禁止自动重试', async () => {
  const { runBotmuxCli } = await import('../src/agents.js');
  const args = ['-e', 'process.stdin.resume(); process.stdin.on("end", () => setTimeout(() => process.stdout.write("ready"), 180))'];
  await assert.rejects(runBotmuxCli(process.execPath, args, 40));
  assert.equal(await runBotmuxCli(process.execPath, args, 2000), 'ready');
  const { store, connector } = setup(); const dir = await mkdtemp(join(tmpdir(), 'cm-timeout-'));
  try {
    connector.bots = [{ appId: 'cli_test', name: 'test', cli: 'codex' }]; let starts = 0;
    const agents = new AgentService(connector, dir, async () => { starts++; throw Object.assign(new Error('startup timeout'), { killed: true, signal: 'SIGTERM' }); });
    agents.configure({ id: 'agent', projectId: 'a', appId: 'cli_test', name: 'test', role: 'read only' });
    agents.start('a', 'agent', '检查'); await agents.drain();
    assert.equal(agents.runs('a')[0]?.state, 'unknown');
    assert.throws(() => agents.start('a', 'agent', '重试'), /状态待核验/); assert.equal(starts, 1);
  } finally { store.close(); await rm(dir, { recursive: true }); }
});

test('桥接分别报告用户消息时间与已提交资料时间，拒收、重放和其他项目互不污染', () => {
  const { store, connector } = setup();
  try {
    connector.bind({ appId: 'cli_test', chatId: 'oc_test', projectId: 'a' });
    const activity = (id = 'a') => connector.activity(id, ['cli_test']);
    connector.ingest(event);
    const first = activity();
    assert.equal(first.lastReceivedAt, new Date(event.emittedAt).toISOString());
    assert.equal(typeof first.lastStoredAt, 'string');
    const rejected = { ...event, emittedAt: '2026-12-01T08:00:00Z', contentTruncated: true };
    assert.throws(() => connector.ingest(rejected), /截断/);
    connector.ingest(event);
    assert.equal(activity().lastReceivedAt, new Date(rejected.emittedAt).toISOString());
    assert.equal(activity().lastStoredAt, first.lastStoredAt);
    assert.equal(activity('b').lastStoredAt, null);
    assert.equal(activity('b').lastReceivedAt, null);
    store.db.exec('DELETE FROM botmux_last_received');
    assert.equal(activity().lastReceivedAt, first.lastReceivedAt);
  } finally { store.close(); }
});
