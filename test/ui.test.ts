import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../src/store.js';
import { MemoryService } from '../src/service.js';
import { Config } from '../src/plugin.js';
import { createMemoryUi } from '../src/ui-service.js';
import { UI_HOST, UI_REMOTE, uiStateSchema, uiActionSchema } from '../src/ui-contract.js';
import type { Dreamer } from '../src/types.js';
import { readFileSync } from 'node:fs';

test('插件清单必须同时声明客户端能力和实际导出入口', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(manifest.dsh.client.platform, 'web');
  assert.equal(manifest.exports['./client'], './dist/client.js');
  assert.ok(manifest.files.includes('dist'));
});

function setup(dreamer?: Dreamer) {
  const store = new MemoryStore(':memory:');
  const service = new MemoryService(store, 'Asia/Shanghai', dreamer);
  const config = Config({ provider: 'test', model: 'test' } as Config);
  const bridge = createMemoryUi(service, config);
  return { store, service, bridge, api: bridge.api };
}

test('记忆中心空状态只读，不自动创建项目或伪造记忆', async () => {
  const { store, bridge, api } = setup();
  try {
    const state = api.getState('');
    assert.ok(uiStateSchema.safeParse(state).success);
    assert.equal(state.projectId, '');
    assert.equal(state.counts.total, 0);
    assert.equal(state.projects.length, 0);
    assert.equal(state.statistics.messages.total, 0);
    assert.equal(state.statistics.hourly.length, 24);
    assert.equal(state.settings.feishuEnabled, false);
  } finally { await bridge.dispose(); store.close(); }
});

test('界面创建项目、收录资料、确认归档恢复、来源与交接保持一致', async () => {
  const { store, bridge, api } = setup();
  try {
    api.act({ action: 'create', projectId: 'alpha', name: '项目甲', cwd: '/tmp/ui-alpha' });
    api.act({ action: 'capture', projectId: 'alpha', content: '有待核实的项目进展' });
    const result = api.act({ action: 'record', projectId: 'alpha', content: '先完成消息接入', kind: 'decision', verification: 'candidate' });
    const id = result.state.memories[0]!.id;
    assert.equal(result.state.counts.sources, 2);
    assert.equal(result.state.statistics.memory.sources, 2);
    assert.equal(result.state.statistics.memory.candidates, 1);
    assert.equal(result.state.counts.candidates, 1);
    assert.equal(api.act({ action: 'confirm', projectId: 'alpha', memoryId: id }).state.counts.candidates, 0);
    assert.equal(api.act({ action: 'archive', projectId: 'alpha', memoryId: id }).state.counts.active, 0);
    assert.equal(api.act({ action: 'restore', projectId: 'alpha', memoryId: id }).state.counts.active, 1);
    assert.equal(api.getSources('alpha', id)[0]?.body, '先完成消息接入');
    assert.match(api.act({ action: 'context', projectId: 'alpha', task: '继续工作' }).text!, /先完成消息接入/);
    assert.throws(() => api.getSources('other', id), /当前项目/);
    assert.throws(() => api.act({ action: 'archive', projectId: 'other', memoryId: id }), /项目不存在/);
  } finally { await bridge.dispose(); store.close(); }
});

test('管理入口拒绝额外字段和未知动作，凭据不进入状态响应', async () => {
  const { store, bridge, api } = setup();
  try {
    assert.equal(uiActionSchema.safeParse({ action: 'deleteEverything', projectId: 'alpha' }).success, false);
    assert.equal(uiActionSchema.safeParse({ action: 'capture', projectId: 'alpha', content: 'x', verification: 'confirmed' }).success, false);
    const state = api.getState('');
    assert.equal('appSecret' in state.settings, false);
    assert.equal('appId' in state.settings, false);
    assert.deepEqual(UI_REMOTE.descriptors.map(method => method.id), UI_HOST.invocations.map(method => method.id));
    assert.deepEqual(UI_HOST.invocations.map(method => method.method), ['knowledge', 'getState', 'act', 'getSources', 'getEvidence']);
  } finally { await bridge.dispose(); store.close(); }
});

test('暂停使用的旧采集资料保留原文，但不再计入可用资料和待整理数量', async () => {
  const { store, bridge, api } = setup();
  try {
    api.act({ action: 'create', projectId: 'inbox', name: '收件箱' });
    api.act({ action: 'capture', projectId: 'inbox', content: '旧规则收录的原始资料' });
    const source = store.pendingSources('inbox', 10)[0]!;
    store.db.prepare('INSERT INTO revoked_sources VALUES(?,?,?)').run(source.id, new Date().toISOString(), '筛选范围变更，保留原文待复核');
    assert.equal(api.getState('inbox').counts.sources, 0); assert.equal(api.getState('inbox').counts.pending, 0);
    assert.equal(store.source(source.id)?.body, '旧规则收录的原始资料');
  } finally { await bridge.dispose(); store.close(); }
});

test('界面 dreaming 异步执行，完成后保留候选和原始证据', async () => {
  const { store, bridge, api } = setup(async input => ({ summary: '已提取待办', candidates: [
    { kind: 'todo', content: '完成飞书接入联调', sourceIds: [input.sources[0]!.id] },
  ] }));
  try {
    api.act({ action: 'create', projectId: 'alpha', name: '甲' });
    api.act({ action: 'capture', projectId: 'alpha', content: '接下来需要完成飞书接入联调' });
    const started = api.act({ action: 'dream', projectId: 'alpha' });
    assert.equal(started.state.dreamRunning, true);
    await new Promise(resolve => setImmediate(resolve));
    const state = api.getState('alpha');
    assert.equal(state.dreamRunning, false);
    assert.equal(state.counts.pending, 0);
    assert.equal(state.counts.candidates, 1);
    assert.equal(state.memories[0]?.verification, 'candidate');
  } finally { await bridge.dispose(); store.close(); }
});

test('模型失败时界面保留积压且不暴露模型错误中的敏感内容', async () => {
  const { store, bridge, api } = setup(async () => { throw new Error('credential=do-not-display'); });
  try {
    api.act({ action: 'create', projectId: 'alpha', name: '甲' });
    api.act({ action: 'capture', projectId: 'alpha', content: '待处理资料' });
    api.act({ action: 'dream', projectId: 'alpha' });
    await new Promise(resolve => setImmediate(resolve));
    const state = api.getState('alpha');
    assert.equal(state.counts.pending, 1);
    assert.match(state.dreamError!, /整理失败/);
    assert.doesNotMatch(JSON.stringify(state), /do-not-display/);
  } finally { await bridge.dispose(); store.close(); }
});
