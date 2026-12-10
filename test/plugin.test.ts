import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Context } from '@deepseek-ai/cordis';
import type { ToolDefinition } from '@deepseek-ai/dsh-tools';
import * as plugin from '../src/plugin.js';
import { hostDreamer } from '../src/dreamer.js';

test('Cordis 加载插件、注册工具、按工作目录隔离，并只在记忆变化时注入', async () => {
  const ctx = new Context();
  const tools = new Map<string, ToolDefinition>();
  ctx.provide('tools', { register: (tool: ToolDefinition) => tools.set(tool.name, tool) });
  ctx.provide('llm', {});
  const fiber = ctx.plugin(plugin, plugin.Config({ databasePath: ':memory:', projects: [
    { id: 'alpha', name: '甲', cwd: '/tmp/alpha' }, { id: 'beta', name: '乙', cwd: '/tmp/beta' },
  ] } as plugin.Config));
  await fiber;
  try {
    assert.equal(tools.size, 5);
    assert.ok(tools.has('memory_ask'));
    const agent = { session: { header: { cwd: '/tmp/alpha' } } };
    const exec = { agent, signal: new AbortController().signal } as never;
    const record = await tools.get('memory_record')!.execute({ content: '有待核实的结果', kind: 'fact', source: 'test:1' }, exec);
    assert.equal(JSON.parse(record as string).verification, 'candidate');
    const context = await tools.get('memory_context')!.execute({}, exec);
    assert.match(String(context), /有待核实的结果/);
    const otherExec = { agent: { session: { header: { cwd: '/tmp/beta' } } } } as never;
    const other = await tools.get('memory_context')!.execute({}, otherExec);
    assert.doesNotMatch(String(other), /有待核实的结果/);
    await assert.rejects(tools.get('memory_context')!.execute({}, { agent: { session: { header: { cwd: '/tmp/unbound' } } } } as never), /尚未绑定/);
    const payload = { agent, step: 1, turn: 1, messages: [], signal: new AbortController().signal } as never;
    const next = async () => ({ kind: 'enter' as const, messages: [] });
    const first = await ctx.waterfall('agent/pre-step', payload, next);
    assert.equal(first.kind === 'enter' && first.messages.length, 1);
    assert.deepEqual(first.kind === 'enter' ? first.messages[0]?.source.kind : undefined, 'context-memory');
    assert.equal(first.kind === 'enter' && 'form' in first.messages[0]!.source ? first.messages[0]!.source.form : undefined, 'snapshot');
    const second = await ctx.waterfall('agent/pre-step', payload, next);
    assert.equal(second.kind === 'enter' && second.messages.length, 0);
    await tools.get('memory_record')!.execute({ content: '新增进展', kind: 'note', source: 'test:2' }, exec);
    const third = await ctx.waterfall('agent/pre-step', payload, next);
    assert.equal(third.kind === 'enter' && third.messages.length, 1);
  } finally { await fiber.dispose(); }
});

test('模型流异常、截断或非 JSON 输出不会被当作有效 dreaming', async () => {
  const ctx = new Context();
  const input = { project: { id: 'a', name: 'a', cwd: null, revision: 0 }, sources: [], memories: [] };
  let seenSourceKind: string | undefined;
  ctx.provide('llm', { async *stream(options: { messages: Array<{ source: { kind: string } }> }) {
    seenSourceKind = options.messages[0]?.source.kind;
    yield { type: 'text-delta', text: '{"summary":"ok","candidates":[]}' };
  } });
  await assert.rejects(hostDreamer(ctx, 'test', 'test')(input), /输出不完整/);
  assert.equal(seenSourceKind, 'context-memory');
  ctx.set('llm', { async *stream() {
    yield { type: 'text-delta', text: '不是 JSON' };
    yield { type: 'finish', reason: { kind: 'stop' } };
  } });
  await assert.rejects(hostDreamer(ctx, 'test', 'test')(input), /有效 JSON/);
});
