import { createServer, get } from 'node:http';
import { chmod, lstat, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import type { createMemoryUi } from './ui-service.js';
import type { MemoryRuntime } from './runtime.js';
import { kindOf } from './types.js';

const commandSchema = z.object({ schemaVersion: z.literal(1), eventId: z.string().min(1).max(160),
  larkAppId: z.string().min(1).max(160), command: z.literal('/memory'), args: z.string().max(16000),
  chat: z.object({ chatId: z.string().min(1).max(160), chatType: z.string() }),
  sender: z.object({ openId: z.string().min(1).max(160) }),
  privileges: z.object({ canOperate: z.boolean(), canTalk: z.boolean() }) });
export const BRIDGE_HELP = `记忆助手：
/memory projects — 查看项目
/memory bind 项目ID — 把本对话绑定到项目
/memory status — 查看采集和任务状态
/memory capture 内容 — 收录资料
/memory remember 类型 内容 — 保存已确认记忆
/memory search 关键词 — 搜索记忆
/memory ask 问题 — 按来源回答
/memory confirm 记忆ID — 确认候选
/memory context 当前任务 — 生成交接上下文
/memory dream — 后台整理候选记忆
/memory insight — 后台生成洞察
/memory insights — 查看最近洞察
/memory agents — 查看智能体配置
/memory run 智能体ID 任务 — 带项目上下文启动任务
智能体配置和证据详情可在 DSH「记忆中心」查看。`;

export function handleBotmuxCommand(runtime: MemoryRuntime, ui: ReturnType<typeof createMemoryUi>['api'], raw: unknown):
  { schemaVersion: number; reply: { text: string } } | Promise<{ schemaVersion: number; reply: { text: string } }> {
  const request = commandSchema.parse(raw);
  if (!request.privileges.canOperate || !request.privileges.canTalk) throw new Error('仅 Bot 管理者可以操作或读取项目记忆');
  const store = runtime.memory.store;
  const receiptId = `botmux-command:${request.larkAppId}:${request.eventId}`;
  const cached = store.receipt(receiptId);
  if (cached !== undefined) return { schemaVersion: 1, reply: { text: cached } };
  const [verb = 'help', ...parts] = request.args.trim().split(/\s+/u);
  const args = parts.join(' ');
  const binding = runtime.botmux.bindings().find(item => item.appId === request.larkAppId && item.chatId === request.chat.chatId);
  let response: string;
  if (verb === 'help' || !verb) response = BRIDGE_HELP;
  else if (verb === 'projects') response = store.projects().map(project => `${project.id}：${project.name}`).join('\n') || '请先在记忆中心新建项目';
  else if (verb === 'bind') {
    runtime.botmux.bind({ appId: request.larkAppId, chatId: request.chat.chatId, projectId: args });
    response = `本对话已绑定到 ${args}。之后的文字对话和受支持的智能体记录会按项目收录。`;
  } else {
    if (!binding) throw new Error('请先发送 /memory bind 项目ID，绑定本对话的资料归属');
    const projectId = binding.projectId;
    const projects = runtime.botMemory.commandProjects(request.larkAppId, request.sender.openId, projectId);
    if (verb === 'ask') return runtime.knowledge.askAcross(projects, args).then(result => {
      const reply = result.claims.length ? result.claims.map(claim => `${claim.text}\n来源：${claim.sourceIds.join('、')}`).join('\n\n')
        : result.reason === 'answer_model_unconfigured' ? `以下仅为检索证据，未生成结论：\n${result.evidence.slice(0,3).map(hit => `${hit.body}\n来源：${hit.sourceIds.join('、')}`).join('\n\n')}` : '现有资料不足以回答这个问题。';
      const text = reply.slice(0, 3900); store.saveReceipt(receiptId, text);
      return { schemaVersion: 1, reply: { text } };
    });
    if (verb === 'status') {
      const state = ui.getState(projectId);
      response = `资料写入项目：${projectId}\n可读项目：${projects.join('、')}\n原始资料 ${state.counts.sources} 条，待整理 ${state.counts.pending} 条\n活跃记忆 ${state.counts.active} 条，待确认 ${state.counts.candidates} 条\nDreaming：${state.dreamRunning ? '运行中' : '空闲'}\n洞察：${state.insightRunning ? '生成中' : state.insights[0]?.createdAt ?? '尚无'}\n智能体任务：${state.agentRuns.slice(0, 3).map(run => `${run.id} ${run.state}`).join('\n') || '尚无'}`;
    } else if (verb === 'capture' || verb === 'remember') {
      const input = { projectId, content: verb === 'capture' ? args : parts.slice(1).join(' '),
        origin: 'botmux-feishu', actor: request.sender.openId,
        sourceId: `botmux-command-source:${request.larkAppId}:${request.eventId}`,
        locator: JSON.stringify({ chatId: request.chat.chatId, messageId: request.eventId }) };
      if (verb === 'capture') runtime.memory.capture(input);
      else {
        runtime.memory.record({ ...input, kind: kindOf(parts[0]) }, 'confirmed');
      }
      response = verb === 'capture' ? '资料已收录，等待 dreaming' : '记忆已保存并确认';
    } else if (verb === 'search') return runtime.knowledge.retrieveAcross(projects, args).then(hits => {
      const text = (hits.map(hit => `[${hit.projectId} · ${hit.verification}] ${hit.body}\n来源：${hit.sourceIds.join('、')}`).join('\n\n') || '未找到相关资料').slice(0, 3900);
      store.saveReceipt(receiptId, text); return { schemaVersion: 1, reply: { text } };
    });
    else if (verb === 'context') return runtime.knowledge.contextAcross(projects, args, 3500).then(text => {
      store.saveReceipt(receiptId, text); return { schemaVersion: 1, reply: { text } };
    });
    else if (verb === 'confirm') response = `已确认：${runtime.memory.confirm(projectId, args).content}`;
    else if (verb === 'dream') response = ui.act({ action: 'dream', projectId }).message;
    else if (verb === 'insight') response = ui.act({ action: 'insight', projectId }).message;
    else if (verb === 'insights') {
      const report = runtime.insights.list(projectId)[0];
      response = report ? `${report.createdAt}（洞察为推断与建议，需核对）\n${report.summary}\n${report.findings.map(finding => `[${finding.kind}] ${finding.content}\n证据：${finding.sourceIds.join(', ')}`).join('\n\n')}` : '尚无洞察，先发送 /memory insight';
    } else if (verb === 'agents') response = runtime.agents.presets(projectId).map(agent => `${agent.id}：${agent.name}`).join('\n') || '请先在记忆中心配置智能体';
    else if (verb === 'run') {
      const task = parts.slice(1).join(' ');
      if (!task || task.length > 4000 || !parts[0]) throw new Error('用法：/memory run 智能体ID 任务，任务最长 4000 字符');
      response = ui.act({ action: 'runAgent', projectId, presetId: parts[0], task }).message;
    } else response = BRIDGE_HELP;
  }
  response = response.slice(0, 3900);
  store.saveReceipt(receiptId, response);
  return { schemaVersion: 1, reply: { text: response } };
}

export async function startBridge(path: string, runtime: MemoryRuntime, ui: ReturnType<typeof createMemoryUi>['api']) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const parent = await lstat(dirname(path));
  if (!parent.isDirectory() || parent.uid !== process.getuid?.() || (parent.mode & 0o077)) throw new Error('桥接目录必须属于当前用户且权限为 0700');
  try {
    await lstat(path);
    // Never remove an existing socket: another DSH instance may own it.
    throw new Error('记忆桥接 socket 已存在，请先核对旧实例');
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const server = createServer(async (request, response) => {
    response.setHeader('content-type', 'application/json; charset=utf-8');
    try {
      if (request.method === 'GET' && request.url === '/health') {
        response.writeHead(204).end();
        return;
      }
      if (request.method !== 'POST' || !['/command', '/hook', '/read', '/tasks'].includes(request.url ?? '')) {
        response.writeHead(404).end('{}'); return;
      }
      let size = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of request) {
        const buffer = Buffer.from(chunk); size += buffer.length;
        if (size > 256000) throw new Error('事件过大');
        chunks.push(buffer);
      }
      const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const controller = new AbortController();
      response.once('close', () => { if (!response.writableEnded) controller.abort(); });
      const result = request.url === '/command' ? await handleBotmuxCommand(runtime, ui, payload)
        : request.url === '/read' ? await runtime.botMemory.read(payload, controller.signal)
        : request.url === '/tasks' ? await runtime.botTasks.handle(payload, controller.signal) : runtime.botmux.ingest(payload);
      response.end(JSON.stringify(result));
    } catch {
      response.writeHead(400).end(JSON.stringify({ schemaVersion: 1, reply: { text: '操作未完成。请核对管理权限、项目绑定和参数，再到记忆中心查看状态。' } }));
    }
  });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(path, resolve); });
  await chmod(path, 0o600);
  async function probe() {
    const reachable = await new Promise<boolean>(resolve => {
      const request = get({ socketPath: path, path: '/health', agent: false, timeout: 2000 }, response => {
        response.resume();
        resolve(response.statusCode === 204);
      });
      request.on('timeout', () => request.destroy(new Error('bridge probe timeout')));
      request.on('error', () => resolve(false));
    });
    if (server.listening) {
      runtime.bridgeOnline = reachable;
      runtime.bridgeError = reachable ? null : '本机桥接未响应健康检查';
    }
  }
  await probe();
  const timer = setInterval(() => void probe(), 15000);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await new Promise<void>(resolve => server.close(() => resolve()));
    runtime.bridgeOnline = false;
  };
}
