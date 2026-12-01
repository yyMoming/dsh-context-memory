import type { MemoryService } from './service.js';
import { kindOf, nonEmpty } from './types.js';
import { KnowledgeService } from './knowledge.js';

export const HELP = `项目记忆助手
创建项目：/项目 项目ID 项目名称
切换项目：/切换 项目ID
查看项目：/项目列表
直接发送文字：收录为当前项目的原始资料，等待 dreaming
明确记住：/记住 fact|decision|todo|preference|note 内容
查找记忆：/查找 关键词
证据问答：/问 问题，或直接发送以问号结尾的问题
生成交接：/上下文 当前任务
整理记忆：/dream
查看整理：/整理记录
同步状态：/状态
确认候选：/确认 记忆ID
归档记忆：/归档 记忆ID
恢复记忆：/恢复 记忆ID
查看来源：/来源 记忆ID
所有操作均限定当前项目。`;

export interface BotMessage {
  id: string;
  userId: string;
  text: string;
  occurredAt?: string;
}

function preview(value: unknown, budget = 8000): string {
  const text = JSON.stringify(value, null, 2);
  return text.length <= budget ? text : `${text.slice(0, budget)}\n（内容已截断；完整来源可通过 Agent 的 memory_source 工具读取。）`;
}

export class BotRouter {
  private tail: Promise<unknown> = Promise.resolve();

  constructor(readonly service: MemoryService, readonly ownerOpenId: string, readonly knowledge = new KnowledgeService(service)) {
    nonEmpty(ownerOpenId, 'Bot 所有者 open_id', 200);
  }

  handle(message: BotMessage, signal?: AbortSignal): Promise<string | undefined> {
    // Serial dispatch keeps project switching, duplicate events and writes in order.
    const run = this.tail.then(() => this.dispatch(message, signal));
    this.tail = run.catch(() => undefined);
    return run;
  }

  private async dispatch(message: BotMessage, signal?: AbortSignal): Promise<string | undefined> {
    if (message.userId !== this.ownerOpenId) return undefined;
    const cached = this.service.store.receipt(message.id);
    if (cached !== undefined) return cached;
    const text = nonEmpty(message.text, '消息', 16000);
    const execute = () => this.command({ ...message, text }, signal);
    // Dreaming awaits the model; SQLite transactions must never span an await.
    const response = /^\/(dream|dreaming)\s*$/i.test(text) || isQuestion(text)
      ? await execute()
      : this.service.store.atomic(() => {
        const result = execute();
        if (typeof result !== 'string') throw new Error('指令未同步完成');
        this.service.store.saveReceipt(message.id, result);
        return result;
      });
    this.service.store.saveReceipt(message.id, response);
    return response;
  }

  private command(message: BotMessage, signal?: AbortSignal): string | Promise<string> {
    const [command = '', ...parts] = message.text.split(/\s+/u);
    const args = parts.join(' ');
    if (['/帮助', '/help', '帮助'].includes(command)) return HELP;
    if (command === '/项目列表') {
      return this.service.store.projects().map(project => `${project.id}：${project.name}`).join('\n') || '尚无项目，使用 /项目 项目ID 项目名称 创建。';
    }
    if (command === '/项目') {
      const id = nonEmpty(parts[0], '项目 ID', 80);
      const project = this.service.createProject(id, parts.slice(1).join(' ') || id);
      this.service.store.bind(message.userId, project.id);
      return `已创建并切换到 ${project.name}（${project.id}）`;
    }
    if (command === '/切换') {
      const id = nonEmpty(parts[0], '项目 ID', 80);
      this.service.store.bind(message.userId, id);
      return `已切换到 ${this.service.store.project(id).name}`;
    }
    const projectId = this.service.store.binding(message.userId);
    if (!projectId) return '请先使用 /项目 项目ID 项目名称，或 /切换 项目ID。';
    if (isQuestion(message.text)) return this.knowledge.ask(projectId, command === '/问' ? args : message.text, {}, signal).then(result =>
      result.claims.length ? result.claims.map(claim => `${claim.text}\n来源：${claim.sourceIds.join('、')}`).join('\n\n')
        : result.reason === 'answer_model_unconfigured' ? `未配置回答模型，以下仅为相关原文：\n${result.evidence.slice(0, 3).map(hit => `${hit.body}\n来源：${hit.sourceIds.join('、')}`).join('\n\n')}` : '现有资料不足以回答这个问题。');
    if (command === '/记住') {
      const memory = this.service.record({ projectId, kind: kindOf(parts[0]),
        content: nonEmpty(parts.slice(1).join(' '), '记忆内容'), origin: 'feishu-owner',
        locator: message.id, actor: message.userId, sourceId: `feishu:${message.id}`,
        occurredAt: message.occurredAt }, 'confirmed');
      return `已记住（已确认）：${memory.content}\nID：${memory.id}`;
    }
    if (command === '/查找') {
      const memories = this.service.search(projectId, args).slice(0, 20);
      return memories.map(memory => `[${memory.verification}] ${memory.kind}：${memory.content}\nID：${memory.id}`).join('\n\n') || '未找到活跃记忆。';
    }
    if (command === '/上下文') return this.service.context(projectId, args);
    if (command === '/状态') return JSON.stringify({ project: this.service.store.project(projectId),
      sync: this.service.store.syncStates(projectId),
      pending: this.service.store.pendingSources(projectId, 1001).length }, null, 2);
    if (/^\/(dream|dreaming)$/i.test(command)) {
      if (args) throw new Error('/dream 不接受参数；先切换到目标项目');
      return this.service.dream(projectId, signal).then(result =>
        `整理${result.complete ? '完成' : '尚有积压'}：处理 ${result.processed} 条来源，新增 ${result.added} 条候选，归档 ${result.archived} 条临时记忆。\n${result.summaries.join('\n').slice(0, 5000)}\n使用 /查找 查看候选，再用 /确认 记忆ID 确认。`);
    }
    if (command === '/整理记录') {
      return preview(this.service.store.dreams(projectId));
    }
    if (['/确认', '/归档', '/恢复'].includes(command)) {
      const id = nonEmpty(args, '记忆 ID', 80);
      const memory = command === '/确认' ? this.service.confirm(projectId, id)
        : command === '/归档' ? this.service.archive(projectId, id) : this.service.restore(projectId, id);
      return `${command.slice(1)}完成：${memory.content}\nID：${memory.id}`;
    }
    if (command === '/来源') {
      const memory = this.service.store.memory(nonEmpty(args, '记忆 ID', 80));
      if (memory.projectId !== projectId) throw new Error('该记忆不属于当前项目');
      return preview({ memory, sources: memory.sourceIds.map(id => this.service.store.source(id)) });
    }
    if (command.startsWith('/')) throw new Error('未知指令，发送 /帮助 查看用法');
    this.service.capture({ projectId, content: message.text, origin: 'feishu-owner',
      locator: message.id, actor: message.userId, sourceId: `feishu:${message.id}`, occurredAt: message.occurredAt });
    return `已收录到 ${projectId}，将在 dreaming 时整理。需要立即形成确认记忆，可用 /记住。`;
  }
}

function isQuestion(text: string) {
  if (text.startsWith('/')) return /^\/问(?:\s|$)/.test(text);
  return /[?？]$/.test(text) || /^(为什么|如何|怎么|上次为什么|帮我找|查一下)/.test(text);
}
