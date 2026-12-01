import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { MemoryStore } from '../src/store.js';
import { MemoryService } from '../src/service.js';
import { InsightStatisticsService } from '../src/statistics.js';
import { insightStatisticsSchema } from '../src/statistics-contract.js';
import { AgentService } from '../src/agents.js';
import { BotmuxConnector } from '../src/botmux.js';

const NOW = Date.parse('2026-12-01T08:30:00Z');
function setup() {
  const store = new MemoryStore(':memory:'); const memory = new MemoryService(store, 'Asia/Shanghai', undefined, () => new Date(NOW));
  memory.createProject('a', '甲', '/tmp/stats-a'); memory.createProject('b', '乙');
  return { store, memory, statistics: new InsightStatisticsService(memory, () => new Date(NOW)) };
}

test('24小时统计按消息去重，排除旧消息、未来消息、撤回资料和其他项目，保留关联构成与小时总和', () => {
  const { store, memory, statistics } = setup(); const from = NOW - 86400000;
  const capture = (id: string, messageId: string, chatId: string, time: number, reason?: string, projectId = 'a', actor = 'owner', origin = 'lark-user-personal') => memory.capture({
    sourceId: `lark-personal:cli_test:${chatId}:${messageId}:${id}`, projectId, actor, origin, occurredAt: new Date(time).toISOString(),
    locator: JSON.stringify({ chatId, messageId, reason }), content: 'PRIVATE_BODY_NOT_FOR_STATISTICS' });
  try {
    capture('v1:0', 'om_own', 'oc_a', from, 'sent'); capture('v1:1', 'om_own', 'oc_a', from, 'sent'); capture('v2:0', 'om_own', 'oc_a', from, 'sent');
    capture('v1:0', 'om_at', 'oc_a', NOW - 3600000, 'mentioned', 'a', 'peer');
    capture('v1:0', 'om_reply', 'oc_b', NOW, 'reply', 'a', 'peer');
    capture('v1:0', 'om_old', 'oc_a', from - 1, 'sent'); capture('v1:0', 'om_future', 'oc_a', NOW + 1, 'sent');
    const revoked = capture('v1:0', 'om_revoked', 'oc_a', NOW - 1, 'sent');
    store.db.prepare('INSERT INTO revoked_sources VALUES(?,?,?)').run(revoked.id, new Date(NOW).toISOString(), '暂停使用');
    capture('v1:0', 'om_legacy', 'oc_a', NOW - 1, 'sent', 'a', 'owner', 'lark-user-group');
    memory.capture({ projectId: 'a', sourceId: 'broken', origin: 'lark-user-personal', actor: 'owner', occurredAt: new Date(NOW - 1).toISOString(), locator: 'not-json', content: 'PRIVATE_BODY_NOT_FOR_STATISTICS' });
    capture('v1:0', 'om_other', 'oc_b', NOW - 7200000, undefined, 'a', 'bot');
    capture('v1:0', 'om_foreign', 'oc_x', NOW - 1, 'sent', 'b');
    const stats = insightStatisticsSchema.parse(statistics.get('a'));
    assert.deepEqual(stats.messages, { sent: 1, mentioned: 1, reply: 1, other: 1, total: 4, groups: 2, actors: 3, invalidSources: 1 });
    assert.equal(stats.hourly.length, 24); assert.equal(stats.hourly.reduce((n, hour) => n + hour.total, 0), 4);
    assert.equal(stats.hourly[0]?.sent, 1); assert.equal(stats.hourly[23]?.reply, 1);
    assert.equal(stats.groups.reduce((n, group) => n + group.total, 0), 4);
    assert.equal(stats.memory.sources, 10); assert.equal(stats.memory.pendingSources, 10);
    assert.equal(stats.timezone, 'Asia/Shanghai'); assert.equal(stats.from, new Date(from).toISOString());
    assert.doesNotMatch(JSON.stringify(stats), /PRIVATE_BODY|om_foreign/);
  } finally { store.close(); }
});

test('记忆快照不受24小时来源窗口截断，区分确认与候选并排除归档和撤回来源', () => {
  const { store, memory, statistics } = setup();
  try {
    const input = { projectId: 'a', content: '项目记忆', origin: 'test', actor: 'owner', locator: 'test:1' };
    memory.record({ ...input, kind: 'decision' }, 'confirmed'); memory.record({ ...input, kind: 'todo', locator: 'test:2' });
    const archived = memory.record({ ...input, kind: 'fact', locator: 'test:3' }, 'confirmed'); memory.archive('a', archived.id);
    const revoked = memory.record({ ...input, kind: 'note', locator: 'test:4' });
    store.db.prepare('INSERT INTO revoked_sources VALUES(?,?,?)').run(revoked.sourceIds[0]!, new Date(NOW).toISOString(), '暂停使用');
    store.db.prepare('UPDATE projects SET processedSeq=1 WHERE id=?').run('a');
    const stats = statistics.get('a');
    assert.deepEqual(stats.memory, { active: 2, confirmed: 1, candidates: 1, todos: 1, sources: 3, pendingSources: 2 });
    assert.equal(stats.messages.total, 0);
  } finally { store.close(); }
});

test('缺少历史计时保持null，任务状态按项目和提交时间计数，不根据正文推算耗时', () => {
  const { store, memory, statistics } = setup(); const connector = new BotmuxConnector(memory, '/no-botmux');
  new AgentService(connector, '/tmp/unused-stats');
  try {
    for (const [id, state, projectId, createdAt, durationMs] of [
      ['old', 'completed', 'a', NOW - 86400001, undefined], ['legacy', 'completed', 'a', NOW - 10000, undefined],
      ['timed', 'failed', 'a', NOW - 20000, 12345], ['unknown', 'unknown', 'a', NOW - 1000, undefined],
      ['foreign', 'completed', 'b', NOW - 1000, 500], ['future', 'running', 'a', NOW + 1, undefined],
    ] as const) store.db.prepare('INSERT INTO agent_runs VALUES(?,?,?)').run(id, projectId, JSON.stringify({ id, projectId, presetId: 'p', task: '模型与工具分钟数不能从这段话推测', state, createdAt: new Date(createdAt).toISOString(), durationMs }));
    const stats = statistics.get('a').agents;
    assert.equal(stats.total, 3); assert.equal(stats.completed, 1); assert.equal(stats.failed, 1); assert.equal(stats.unknown, 1);
    assert.equal(stats.tasks.find(task => task.id === 'legacy')?.durationMs, null); assert.equal(stats.tasks.find(task => task.id === 'timed')?.durationMs, 12345);
    assert.equal(stats.tasks.some(task => task.id === 'foreign'), false);
  } finally { store.close(); }
});

test('空项目显示真实零值，不创建演示资料或虚构耗时', () => {
  const { store, statistics } = setup();
  try { const stats = insightStatisticsSchema.parse(statistics.get(''));
    assert.equal(stats.messages.total, 0); assert.equal(stats.agents.total, 0); assert.equal(stats.memory.sources, 0);
    assert.equal(stats.hourly.every(hour => hour.total === 0), true); assert.equal(store.projects().length, 2); }
  finally { store.close(); }
});

test('新智能体任务在结果核验时保存真实总耗时，运行中不提前记录完成时间', async () => {
  const { store, memory } = setup(); const connector = new BotmuxConnector(memory, '/no-botmux');
  connector.bots = [{ appId: 'cli_test', name: 'test', cli: 'codex' }];
  const directory = await mkdtemp(join(tmpdir(), 'stats-agent-')); let now = NOW;
  const agents = new AgentService(connector, directory, async args => {
    if (args[1] === 'start') { now += 2500; return JSON.stringify({ sessionId: 'hl_test', state: 'running' }); }
    return JSON.stringify({ sessionId: 'hl_test', state: 'completed', output: { content: '核验结果' } });
  }, () => new Date(now));
  try {
    agents.configure({ id: 'p', projectId: 'a', name: '统计验证', appId: 'cli_test', role: '只读' });
    agents.start('a', 'p', '核对统计'); await agents.drain();
    assert.equal(agents.runs('a')[0]?.durationMs, undefined); assert.equal(agents.runs('a')[0]?.finishedAt, undefined);
    now = NOW + 10000; await agents.poll();
    assert.equal(agents.runs('a')[0]?.durationMs, 10000); assert.equal(agents.runs('a')[0]?.finishedAt, new Date(now).toISOString());
    await agents.poll(); assert.equal(agents.runs('a')[0]?.durationMs, 10000);
  } finally { await agents.drain(); store.close(); await rm(directory, { recursive: true }); }
});
