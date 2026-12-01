import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { MemoryStore } from '../src/store.js';
import { MemoryService } from '../src/service.js';
import { LarkUserGroups } from '../src/lark-user-groups.js';
import { createLarkUserApi } from '../src/lark-user-cli.js';
import { personalReason } from '../src/lark-personal-sync.js';
import type { LarkAccount, LarkUserApi, RawMessage, SearchPage, PersonalSearchRequest } from '../src/lark-user-contract.js';
import { digest } from '../src/text-index.js';

const account: LarkAccount = { profile: 'fixture', appId: 'cli_fixture', openId: 'ou_fixture', name: '测试用户' };
const epoch = Date.parse('2026-12-01T04:00:00.000Z');
const group = (id = 'oc_a', status: 'normal' | 'dissolved_save' = 'normal') =>
  ({ chat_id: id, name: '测试群', chat_mode: 'group', chat_status: status });
const plan = (groups = [group()], projectId = 'inbox') => ({ paginationComplete: true, projectId, groups });
const message = (overrides: Partial<RawMessage> = {}): RawMessage => ({ message_id: 'om_a', chat_id: 'oc_a',
  create_time: String(epoch - 1123), msg_type: 'text', body: { content: '{"text":"讨论资料"}' }, sender: { id: account.openId }, ...overrides });
const page = (messages: RawMessage[], extra: Partial<SearchPage> = {}): SearchPage => ({ has_more: false,
  items: messages.map(m => ({ meta_data: { message_id: m.message_id, chat_id: m.chat_id!, from_id: m.sender!.id, create_time: m.create_time, is_p2p_chat: false } })), ...extra });
function setup(search?: LarkUserApi['search'], details?: LarkUserApi['messages'], verify?: LarkUserApi['verify']) {
  const store = new MemoryStore(':memory:'); const memory = new MemoryService(store);
  memory.createProject('inbox', '收件箱'); memory.createProject('other', '其他项目'); let now = epoch;
  const requests: PersonalSearchRequest[] = [];
  const api: LarkUserApi = { verify: verify ?? (async () => account), page: async () => { throw new Error('禁止全群正文读取'); },
    search: async request => { requests.push(request); return search ? search(request) : page([]); },
    messages: details ?? (async () => [message()]) };
  const collector = new LarkUserGroups(memory, { enabled: true, account }, api, () => new Date(now));
  const state = () => store.db.prepare("SELECT * FROM lark_personal_queries ORDER BY mode DESC").all();
  return { store, memory, collector, requests, state, advance: (ms = 600001) => { now += ms; } };
}

test('保留普通群绑定，原子拒绝话题群和项目冲突，按50群拆分两种个人查询', () => {
  const s = setup();
  try {
    assert.equal(s.collector.bindPlan(plan(Array.from({ length: 1010 }, (_, i) => group(`oc_${i}`, i === 1009 ? 'dissolved_save' : 'normal'))), account), 1010);
    assert.equal(s.collector.summary('inbox').queryTotal, 42); assert.equal(s.collector.summary('inbox').active, 1009);
    const checkpoint = s.state()[0]!.checkpoint; s.advance(); s.collector.bindPlan(plan(Array.from({ length: 1010 }, (_, i) => group(`oc_${i}`, i === 1009 ? 'dissolved_save' : 'normal'))), account);
    assert.equal(s.state()[0]!.checkpoint, checkpoint);
    assert.throws(() => s.collector.bindPlan(plan([group('oc_new'), group('oc_0')], 'other'), account), /其他项目/);
    assert.equal(s.collector.summary('other').total, 0);
    assert.throws(() => s.collector.bindPlan({ ...plan(), groups: [{ ...group(), chat_mode: 'topic' }] }, account));
    assert.throws(() => s.collector.bindPlan(plan([group(), group()]), account), /重复/);
  } finally { s.store.close(); }
});

test('相关性只认本人身份、直接@和回复关系，@所有人和同名不构成证据', () => {
  assert.equal(personalReason(message(), account.openId, new Set()), 'sent');
  assert.equal(personalReason(message({ sender: { id: 'other' }, mentions: [{ id: account.openId }] }), account.openId, new Set()), 'mentioned');
  assert.equal(personalReason(message({ sender: { id: 'other' }, parent_id: 'om_mine' }), account.openId, new Set(['om_mine'])), 'reply');
  for (const m of [message({ sender: { id: 'other' }, mentions: [{ id: 'all' }] }),
    message({ sender: { id: 'other' }, body: { content: '{"text":"测试用户来看看 @_all"}' } }),
    message({ sender: { id: 'other' }, parent_id: 'om_unknown' })]) assert.equal(personalReason(m, account.openId, new Set()), undefined);
});

test('首次检索覆盖启用前24小时，收录三种个人消息，排除全员广播和无关消息', async () => {
  const own = message(); const mention = message({ message_id: 'om_at', sender: { id: 'other' }, mentions: [{ id: account.openId }] });
  const reply = message({ message_id: 'om_reply', sender: { id: 'other' }, parent_id: own.message_id });
  const broadcast = message({ message_id: 'om_all', sender: { id: 'other' }, mentions: [{ id: 'all' }] });
  const unrelated = message({ message_id: 'om_noise', sender: { id: 'other' } }); const data = [own, mention, reply, broadcast, unrelated];
  const s = setup(async q => page(q.mode === 'sent' ? [own] : data.slice(1)), async ids => data.filter(m => ids.includes(m.message_id)));
  try {
    s.collector.bindPlan(plan(), account); await s.collector.syncBatch();
    assert.equal(Number(s.requests[0]!.start), epoch / 1000 - 86400); assert.equal(s.requests[0]!.end, String(epoch / 1000));
    const sources = s.store.pendingSources('inbox', 10); assert.equal(sources.length, 3);
    assert.equal(sources[0]!.occurredAt, '2026-12-01T03:59:58.877Z'); assert.ok(sources.every(x => x.origin === 'lark-user-personal'));
    assert.equal(s.memory.search('inbox').length, 0); assert.equal(s.collector.summary('inbox').querySynced, 2);
    assert.equal(s.store.syncStates('inbox')[0]?.error, undefined);
  } finally { s.store.close(); }
});

test('超出24小时、未来消息和其他群元数据不会触发详情读取', async () => {
  let details = 0;
  const old = message({ create_time: String(epoch - 86400001) }); const future = message({ message_id: 'om_future', create_time: String(epoch + 1) });
  const s = setup(async () => page([old, future]), async () => { details++; return []; });
  try { s.collector.bindPlan(plan(), account); await s.collector.syncBatch(); assert.equal(details, 0); assert.equal(s.collector.summary('inbox').captured, 0); }
  finally { s.store.close(); }
  const cross = setup(async () => page([message({ chat_id: 'oc_wrong' })]), async () => { details++; return []; });
  try { cross.collector.bindPlan(plan(), account); await cross.collector.syncBatch(); assert.equal(details, 0); assert.equal(cross.collector.summary('inbox').queryFailed, 2); }
  finally { cross.store.close(); }
});

test('飞书搜索的ISO时间与详情的毫秒时间可同时校验，模糊本地时间拒绝', async () => {
  const s = setup(async q => { const result = page(q.mode === 'sent' ? [message()] : []);
    return { ...result, items: result.items.map(item => ({ meta_data: { ...item.meta_data, create_time: '2026-12-01T03:59:58Z' } })) }; });
  try { s.collector.bindPlan(plan(), account); await s.collector.syncBatch(); assert.equal(s.collector.summary('inbox').captured, 1); assert.equal(s.collector.summary('inbox').queryFailed, 0); }
  finally { s.store.close(); }
  let details = 0;
  const bad = setup(async () => ({ has_more: false, items: [{ meta_data: { message_id: 'om_a', chat_id: 'oc_a', from_id: account.openId, create_time: '2026-12-01 03:59', is_p2p_chat: false } }] }), async () => { details++; return [message()]; });
  try { bad.collector.bindPlan(plan(), account); await bad.collector.syncBatch(); assert.equal(details, 0); assert.equal(bad.collector.summary('inbox').queryFailed, 2); }
  finally { bad.store.close(); }
});

test('机器人搜索ID与详情AppID通过同条消息的open_bot_id核对，仍需直接@本人', async () => {
  const bot = message({ sender: { id: 'cli_bot', sender_type: 'app', open_bot_id: 'ou_bot' }, mentions: [{ id: account.openId }] });
  const s = setup(async q => q.mode === 'sent' ? page([]) : { has_more: false, items: [{ meta_data: { message_id: bot.message_id, chat_id: bot.chat_id!, from_id: 'ou_bot', create_time: bot.create_time, is_p2p_chat: false } }] }, async () => [bot]);
  try { s.collector.bindPlan(plan(), account); await s.collector.syncBatch(); assert.equal(s.collector.summary('inbox').captured, 1); assert.equal(s.collector.summary('inbox').queryFailed, 0);
    assert.equal(s.store.pendingSources('inbox', 10)[0]?.actor, 'cli_bot'); }
  finally { s.store.close(); }
});

test('读取前后核验固定账号，账号改变时不保存正文或推进检查点', async () => {
  for (const mismatchAt of [1, 2]) {
    let verifies = 0;
    const s = setup(async q => page(q.mode === 'sent' ? [message()] : []), undefined,
      async () => ++verifies === mismatchAt ? { ...account, openId: 'ou_wrong' } : account);
    try { s.collector.bindPlan(plan(), account); const before = s.state()[0]!.checkpoint; await s.collector.syncBatch();
      assert.equal(s.store.pendingSources('inbox', 10).length, 0); assert.equal(s.state()[0]!.checkpoint, before); assert.match(s.collector.error!, /身份/); }
    finally { s.store.close(); }
  }
});

test('分页失败保留固定窗口和游标，重试末页后才推进检查点', async () => {
  let fail = false;
  const s = setup(async q => { if (q.mode === 'mentioned') return page([]); if (fail) throw new Error('temporary');
    return page([], q.pageToken ? {} : { has_more: true, page_token: 'second' }); });
  try {
    s.collector.bindPlan(plan(), account); await s.collector.syncBatch(); const first = s.requests[0]!;
    assert.equal(s.state()[0]!.pageToken, 'second'); assert.equal(s.collector.summary('inbox').querySynced, 1);
    fail = true; s.advance(15000); await s.collector.syncBatch(); assert.equal(s.state()[0]!.pageToken, 'second');
    fail = false; s.advance(); await s.collector.syncBatch();
    const resumed = s.requests.findLast(q => q.mode === 'sent')!; assert.equal(resumed.start, first.start); assert.equal(resumed.end, first.end);
    assert.equal(resumed.pageToken, 'second'); assert.equal(s.state()[0]!.pageToken, null); assert.equal(s.state()[0]!.checkpoint, Number(first.end));
  } finally { s.store.close(); }
});

test('过期的未完成窗口重新查询最近24小时，不用旧游标追读更早历史', async () => {
  const s = setup(async () => page([], { has_more: true, page_token: 'next' }));
  try { s.collector.bindPlan(plan(), account); await s.collector.syncBatch(); s.advance(86401000); await s.collector.syncBatch();
    assert.equal(s.requests.at(-1)!.pageToken, undefined); assert.equal(Number(s.requests.at(-1)!.start), epoch / 1000 + 1); }
  finally { s.store.close(); }
});

test('详情缺失、跨群、发送者不一致和重复游标都不推进完整检查点', async () => {
  for (const returned of [[], [message({ chat_id: 'oc_wrong' })], [message({ sender: { id: 'wrong' } })]]) {
    const s = setup(async q => page(q.mode === 'sent' ? [message()] : []), async () => returned);
    try { s.collector.bindPlan(plan(), account); const before = s.state()[0]!.checkpoint; await s.collector.syncBatch();
      assert.equal(s.state()[0]!.checkpoint, before); assert.equal(s.collector.summary('inbox').queryFailed, 1); assert.equal(s.store.pendingSources('inbox', 10).length, 0); }
    finally { s.store.close(); }
  }
  const s = setup(async () => page([], { has_more: true, page_token: 'repeat' }));
  try { s.collector.bindPlan(plan(), account); await s.collector.syncBatch(); await s.collector.syncBatch(); assert.equal(s.collector.summary('inbox').queryFailed, 2); }
  finally { s.store.close(); }
});

test('取消操作不写正文，消息重复去重，遗忘内容不会在重叠检索时复活', async () => {
  const controller = new AbortController();
  const canceled = setup(async () => { controller.abort(); return page([message()]); });
  try { canceled.collector.bindPlan(plan(), account); await canceled.collector.syncBatch(20, controller.signal); assert.equal(canceled.store.pendingSources('inbox', 10).length, 0); }
  finally { canceled.store.close(); }
  const s = setup(async q => page(q.mode === 'sent' ? [message()] : []));
  try { s.collector.bindPlan(plan(), account); await s.collector.syncBatch(); s.advance(); await s.collector.syncBatch(); assert.equal(s.store.pendingSources('inbox', 10).length, 1);
    const source = s.store.pendingSources('inbox', 10)[0]!; s.store.db.prepare('INSERT INTO privacy_tombstones VALUES(?,?)').run(digest(`${source.origin}:${source.locator}`), digest(source.body));
    s.store.db.prepare('DELETE FROM sources WHERE id=?').run(source.id); s.store.db.prepare('UPDATE lark_personal_queries SET checkpoint=?,nextAt=0').run(epoch / 1000);
    await s.collector.syncBatch(); assert.equal(s.store.pendingSources('inbox', 10).length, 0); }
  finally { s.store.close(); }
});

test('真实CLI协议保留user身份、结构化筛选和秒级时间，不自动展开话题或附件', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lark-personal-')); const executable = join(dir, 'cli');
  try {
    await writeFile(executable, `#!${process.execPath}\nprocess.stdin.on('end',()=>{ const a=process.argv.slice(2);
      if(a[0]!=='--profile'||a[1]!=='fixture')process.exit(2);
      if(a[2]==='auth'){ console.log(JSON.stringify({appId:'cli_fixture',verified:true,identities:{user:{available:true,openId:'ou_fixture',userName:'测试用户'}}}));return; }
      if(a[a.indexOf('--as')+1]!=='user')process.exit(3);
      if(a.includes('/open-apis/im/v1/messages/search')){const d=JSON.parse(a[a.indexOf('--data')+1]);
        if(d.query!==''||d.filter.chat_ids.length!==1||d.filter.from_ids?.[0]!=='ou_fixture'||!d.filter.time_range.start_time.endsWith('+08:00'))process.exit(4);
        console.log(JSON.stringify({ok:true,identity:'user',data:{has_more:false,items:[]}}));}
      else if(a.includes('/open-apis/im/v1/messages/mget'))console.log(JSON.stringify({ok:true,identity:'user',data:{items:[]}}));else process.exit(5);
    });process.stdin.resume();`, { mode: 0o700 });
    const api = createLarkUserApi(executable, 'fixture'); assert.deepEqual(await api.verify(), account);
    assert.equal((await api.search({mode:'sent',ownerId:account.openId,chatIds:['oc_a'],start:String(epoch/1000-86400),end:String(epoch/1000)})).has_more,false);
    assert.deepEqual(await api.messages(['om_a']), []); assert.deepEqual(await createLarkUserApi(executable,'fixture',process.execPath).verify(),account);
  } finally { await rm(dir, { recursive: true }); }
});
