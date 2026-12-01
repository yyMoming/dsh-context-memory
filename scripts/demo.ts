import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryStore } from '../src/store.js';
import { MemoryService } from '../src/service.js';
import { BotRouter } from '../src/bot.js';

// Fixture-only model: this demo makes no network requests and uses no real messages.
const path = join(mkdtempSync(join(tmpdir(), 'dsh-context-memory-demo-')), 'memory.sqlite');
const store = new MemoryStore(path);
const service = new MemoryService(store, 'Asia/Shanghai', async input => ({
  summary: '演示模型从收录资料提取了一条待办，等待用户确认。',
  candidates: [{ kind: 'todo', content: '补充飞书应用配置后验证真实消息收发。',
    sourceIds: input.sources.filter(source => source.body.includes('飞书应用配置')).map(source => source.id) }],
}));
const router = new BotRouter(service, 'demo-owner');
console.log('离线演示：全部为虚构资料，dreaming 使用固定测试模型。');
let sequence = 0;
const say = async (text: string) => {
  sequence++;
  const result = await router.handle({ id: `demo-${sequence}`, userId: 'demo-owner', text });
  console.log(`\n用户：${text}\nBot：${result}`);
};
try {
  await say('/项目 memory 记忆插件');
  await say('/记住 decision 第一版按项目组织记忆，暂不按模型分类。');
  await say('还需要补充飞书应用配置，然后验证真实消息收发。');
  await say('/dream');
  const candidate = store.memories('memory').find(memory => memory.verification === 'candidate')!;
  await say(`/确认 ${candidate.id}`);
} finally { store.close(); }

const restarted = new MemoryStore(path);
try {
  const nextAgent = new MemoryService(restarted);
  console.log('\n重启后，另一个 Agent 读取到的交接上下文：\n');
  console.log(nextAgent.context('memory', '继续实现基础能力'));
  console.log(`\n演示数据库：${path}`);
} finally { restarted.close(); }
