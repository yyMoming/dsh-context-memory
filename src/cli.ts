#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { MemoryStore } from './store.js';
import { MemoryService } from './service.js';
import { kindOf, nonEmpty } from './types.js';
import { KnowledgeService } from './knowledge.js';
import { LocalEmbedding } from './local-embedding.js';
import { DocumentImporter } from './documents.js';
import { SessionImporter } from './session-import.js';
import { exportProject, backup, restoreSnapshot } from './portability.js';
import { ObsidianSync } from './obsidian.js';
import { installSpeechModel } from './local-speech.js';

const HELP = `用法：dsh-memory <指令>
  obsidian-bind <项目ID> <Vault路径>       绑定现有 Vault 并执行首次同步
  obsidian-sync|obsidian-status|obsidian-pause <项目ID>
  obsidian-daemon                         持续同步已绑定项目（每 30 秒）
  project <项目ID> <名称> [工作目录]
  record <项目ID> <类型> <内容>             保存 Agent 候选记忆
  remember <项目ID> <类型> <内容>           保存用户明确确认的记忆
  import <项目ID> <JSONL文件>               导入其他 coding agent 的记录
  context <项目ID> [当前任务]
  search <项目ID> [关键词]
  model-install                           下载并验证本地 embedding 模型
  speech-model-install                    下载本地语音转写模型
  ask|retrieve <项目ID> <问题>             证据问答或本地混合检索
  at <项目ID> <ISO时间> <问题>             查询历史有效期
  index <项目ID>                          建立本地向量索引
  file|url <项目ID> <路径或链接>           导入资料正文
  session|watch <项目ID> codex|claude <路径> 导入会话或登记监听目录
  share|unshare <项目ID> <记忆ID> <目标项目> 显式共享或撤销共享
  task <项目ID> <待办ID> <负责人> <截止时间|none> [完成证据来源ID]
  brief <项目ID>                          查看到期待办与候选简报
  feedback <项目ID> <记忆ID> useful|incorrect|outdated
  revoke <项目ID> <来源ID> <原因>          撤回来源并使派生记忆失效
  forget-preview <项目ID> <来源ID>         预览不可逆遗忘范围
  forget <项目ID> <来源ID> <预览摘要>      执行已确认范围的遗忘
  export <项目ID>                         导出项目 JSON 和校验和
  backup <项目ID> <新文件>                备份整份数据库
  restore <备份文件> <新数据库文件>        校验并恢复到新文件
  source <项目ID> <记忆ID>
  raw-source <项目ID> <来源ID>              展开检索命中的原始正文
  confirm|archive|restore <项目ID> <记忆ID>
数据库路径使用 DSH_MEMORY_DB；默认 ~/.dsh/context-memory/memory.sqlite。
dreaming 在配置好模型的 DSH 插件中通过飞书 /dream 或每日任务执行。`;

const [command, rawProjectId, ...args] = process.argv.slice(2);
if (!command || command === '--help' || command === 'help') {
  console.log(HELP);
} else if (command === 'obsidian-daemon') {
  const store = new MemoryStore(process.env.DSH_MEMORY_DB || resolve(homedir(), '.dsh/context-memory/memory.sqlite'));
  const sync = new ObsidianSync(new MemoryService(store));
  try {
    sync.poll();
    await new Promise<void>(done => {
      const timer = setInterval(() => sync.poll(), 30000);
      const stop = () => { clearInterval(timer); done(); };
      process.once('SIGINT', stop); process.once('SIGTERM', stop);
    });
  } finally { store.close(); }
} else if (command === 'model-install') {
  const model = new LocalEmbedding(true);
  const vectors = await model.encode(['本地模型自检'], 'query');
  console.log(JSON.stringify({ model: model.id, dimensions: vectors[0]!.length, mode: 'local-cpu' }));
} else if (command === 'restore') {
  console.log(JSON.stringify(restoreSnapshot(nonEmpty(rawProjectId, '备份路径'), nonEmpty(args[0], '新数据库路径'))));
} else if (command === 'speech-model-install') {
  console.log(JSON.stringify(await installSpeechModel()));
} else {
  const store = new MemoryStore(process.env.DSH_MEMORY_DB || resolve(homedir(), '.dsh/context-memory/memory.sqlite'));
  const service = new MemoryService(store);
  const knowledge = new KnowledgeService(service);
  try {
    const projectId = nonEmpty(rawProjectId, '项目 ID', 80);
    let output: unknown;
    if (command.startsWith('obsidian-')) {
      const sync = new ObsidianSync(service);
      if (command === 'obsidian-bind') { sync.bind(projectId, nonEmpty(args[0], 'Vault 路径')); output = sync.sync(projectId); }
      else if (command === 'obsidian-sync') output = sync.sync(projectId);
      else if (command === 'obsidian-status') output = sync.status(projectId) ?? { bound: false };
      else if (command === 'obsidian-pause') output = sync.pause(projectId);
      else throw new Error('未知 Obsidian 指令');
    }
    else if (command === 'project') output = service.createProject(projectId, nonEmpty(args[0], '项目名称'), args[1]);
    else if (command === 'context') output = await knowledge.context(projectId, args.join(' '));
    else if (command === 'search') output = service.search(projectId, args.join(' '));
    else if (command === 'retrieve') output = await knowledge.retrieval.search(projectId, args.join(' '));
    else if (command === 'ask') output = await knowledge.ask(projectId, args.join(' '));
    else if (command === 'at') output = await knowledge.retrieval.search(projectId, args.slice(1).join(' '), { asOf: args[0] });
    else if (command === 'index') output = await knowledge.retrieval.index(projectId);
    else if (command === 'file') {
      const language = args[1] ?? 'chinese';
      if (!['chinese','english'].includes(language)) throw new Error('音视频语言支持 chinese 或 english');
      output = await new DocumentImporter(service).file(projectId, nonEmpty(args[0], '文件路径'), language as 'chinese' | 'english');
    }
    else if (command === 'url') output = await new DocumentImporter(service).url(projectId, nonEmpty(args[0], '网页 URL'));
    else if (command === 'session' || command === 'watch') {
      if (!['codex','claude'].includes(args[0] ?? '')) throw new Error('支持 codex 或 claude');
      const importer = new SessionImporter(service);
      output = await importer[command === 'watch' ? 'watch' : 'file'](projectId, args[0] as 'codex' | 'claude', nonEmpty(args[1], '路径'));
    }
    else if (command === 'brief') output = knowledge.brief(projectId);
    else if (command === 'task') output = knowledge.task(projectId, nonEmpty(args[0], '待办 ID'), nonEmpty(args[1], '负责人'), args[2] === 'none' ? null : nonEmpty(args[2], '截止时间'), args[3]);
    else if (command === 'feedback') {
      if (!['useful','incorrect','outdated'].includes(args[1] ?? '')) throw new Error('无效反馈类型');
      output = knowledge.feedback(projectId, nonEmpty(args[0], '记忆 ID'), args[1] as 'useful' | 'incorrect' | 'outdated');
    }
    else if (command === 'share' || command === 'unshare') output = knowledge.share(projectId, nonEmpty(args[0], '记忆 ID'), nonEmpty(args[1], '目标项目'), command === 'share');
    else if (command === 'revoke') output = knowledge.revoke(projectId, nonEmpty(args[0], '来源 ID'), args.slice(1).join(' '));
    else if (command === 'forget-preview') output = knowledge.forgetPreview(projectId, nonEmpty(args[0], '来源 ID'));
    else if (command === 'forget') output = knowledge.forget(projectId, nonEmpty(args[0], '来源 ID'), nonEmpty(args[1], '确认摘要'));
    else if (command === 'export') output = exportProject(store, projectId);
    else if (command === 'backup') { store.project(projectId); output = backup(store, nonEmpty(args[0], '备份路径')); }
    else if (command === 'record' || command === 'remember') {
      output = service.record({ projectId, kind: kindOf(args[0]), content: args.slice(1).join(' '),
        origin: command === 'remember' ? 'user-cli' : 'agent-cli', locator: `cli:${randomUUID()}`,
        actor: command === 'remember' ? 'owner' : 'agent' }, command === 'remember' ? 'confirmed' : 'candidate');
    } else if (command === 'import') {
      const text = readFileSync(nonEmpty(args[0], 'JSONL 路径', 1000), 'utf8');
      if (Buffer.byteLength(text) > 8 * 1024 * 1024) throw new Error('单次导入上限为 8 MiB');
      const records = text.split('\n').filter(line => line.trim()).map(line => {
        const value = JSON.parse(line) as Record<string, unknown>;
        return { projectId, sourceId: nonEmpty(value.id, '来源 ID', 300),
          content: nonEmpty(value.body, '来源内容', 16000),
          origin: nonEmpty(value.origin, '来源类型', 80), locator: nonEmpty(value.locator, '来源位置', 1000),
          actor: nonEmpty(value.actor, '来源作者', 200), occurredAt: nonEmpty(value.occurredAt, '发生时间', 80) };
      });
      output = store.atomic(() => ({ imported: records.map(record => service.capture(record)).length }));
    } else if (['confirm', 'archive', 'restore'].includes(command)) {
      const id = nonEmpty(args[0], '记忆 ID', 80);
      output = command === 'confirm' ? service.confirm(projectId, id)
        : command === 'archive' ? service.archive(projectId, id) : service.restore(projectId, id);
    } else if (command === 'raw-source') {
      const source = store.source(nonEmpty(args[0], '来源 ID', 300));
      if (!source || source.projectId !== projectId) throw new Error('来源不属于当前项目');
      output = source;
    } else if (command === 'source') {
      const memory = store.memory(nonEmpty(args[0], '记忆 ID', 80));
      if (memory.projectId !== projectId) throw new Error('该记忆不属于当前项目');
      output = { memory, sources: memory.sourceIds.map(id => store.source(id)) };
    } else throw new Error('未知指令，使用 --help 查看用法');
    console.log(typeof output === 'string' ? output : JSON.stringify(output, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : '操作失败');
    process.exitCode = 1;
  } finally { store.close(); }
}
