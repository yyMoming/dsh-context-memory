import type { MemoryService } from './service.js';
import type { Config } from './plugin.js';
import { uiActionSchema, uiStateSchema } from './ui-contract.js';
import type { UiState, UiAction, UiActionResult } from './ui-contract.js';
import { randomUUID } from 'node:crypto';
import { MemoryRuntime } from './runtime.js';
import { knowledgeRequest } from './knowledge-contract.js';
import type { KnowledgeRequest } from './knowledge-contract.js';
import { exportProject } from './portability.js';

export function createMemoryUi(service: MemoryService, config: Config, runtime = new MemoryRuntime(service)) {
  const store = service.store;
  const lifecycle = new AbortController();
  const running = new Map<string, Promise<unknown>>();
  const errors = new Map<string, string>();

  function getState(requestedId: string): UiState {
    const projects = store.projects();
    const projectId = requestedId || projects[0]?.id || '';
    const memories = projectId ? store.memories(projectId, true) : [];
    const active = memories.filter(memory => memory.status === 'active');
    const sourceCount = projectId ? Number(store.db.prepare('SELECT COUNT(*) AS count FROM sources WHERE projectId=? AND id NOT IN (SELECT sourceId FROM revoked_sources)').get(projectId)?.count) : 0;
    const pendingCount = projectId ? Number(store.db.prepare(`SELECT COUNT(*) AS count FROM sources WHERE projectId=? AND id NOT IN (SELECT sourceId FROM revoked_sources)
      AND seq>(SELECT processedSeq FROM projects WHERE id=?)`).get(projectId, projectId)?.count) : 0;
    const botmux = runtime.botmux.state();
    const appIds = [
      ...botmux.bindings.filter(binding => binding.projectId === projectId),
      ...config.botmuxReadAccess.filter(access => access.projectIds.includes(projectId)),
    ].map(binding => binding.appId);
    return uiStateSchema.parse({
      projects, projectId, memories: memories.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 300),
      counts: { total: memories.length, active: active.length,
        candidates: active.filter(memory => memory.verification === 'candidate').length,
        sources: sourceCount, pending: pendingCount },
      dreams: projectId ? store.dreams(projectId) : [],
      dreamRunning: running.has(projectId), dreamError: errors.get(projectId) ?? null,
      insights: projectId ? runtime.insights.list(projectId) : [],
      insightRunning: runtime.insightRunning.has(projectId), insightError: runtime.insightErrors.get(projectId) ?? null,
      botmux: { enabled: config.botmuxEnabled, bridgeOnline: runtime.bridgeOnline, bridgeError: runtime.bridgeError, ...botmux, ...runtime.botmux.activity(projectId, appIds) },
      agents: projectId ? runtime.agents.presets(projectId) : [], agentRuns: projectId ? runtime.agents.runs(projectId) : [],
      turnImports: projectId ? runtime.botmux.turns.states(projectId) : [],
      userGroups: runtime.userGroups.summary(projectId),
      statistics: runtime.statistics.get(projectId),
      tasks: projectId ? runtime.tasks.list(projectId) : [],
      taskReviewError: projectId ? store.db.prepare('SELECT error FROM task_scan WHERE projectId=?').get(projectId)?.error ?? null : null,
      settings: { autoDream: config.autoDream, autoTaskFollowup: config.autoTaskFollowup, dreamTime: config.dreamTime, timezone: config.timezone,
        modelConfigured: Boolean(config.provider && config.model), feishuEnabled: config.feishuEnabled,
        ownerConfigured: Boolean(config.ownerOpenId), appIdConfigured: Boolean(process.env[config.appIdEnv]),
        appSecretConfigured: Boolean(process.env[config.appSecretEnv]), watchedChats: config.watchedChats },
      sync: projectId ? store.syncStates(projectId) : [],
    });
  }

  function startDream(projectId: string): void {
    store.project(projectId);
    if (!config.provider || !config.model) throw new Error('请先在插件配置中设置 dreaming 模型');
    if (running.has(projectId)) return;
    errors.delete(projectId);
    const work = service.dream(projectId, lifecycle.signal).then(result => {
      if (result.processed > 0) runtime.startInsight(projectId);
    }).catch(() => {
      if (!lifecycle.signal.aborted) errors.set(projectId, '整理失败。本批次原始资料已保留，请核对模型配置或稍后重试。');
    }).finally(() => running.delete(projectId));
    running.set(projectId, work);
  }

  function act(raw: UiAction): UiActionResult {
    lifecycle.signal.throwIfAborted();
    const request = uiActionSchema.parse(raw);
    let message = '';
    let text: string | undefined;
    if (request.action === 'create') {
      service.createProject(request.projectId, request.name, request.cwd || undefined);
      message = '项目已创建';
    } else {
      store.project(request.projectId);
      if (request.action === 'capture' || request.action === 'record') {
        const input = { projectId: request.projectId, content: request.content,
          origin: 'owner-ui', actor: 'owner', locator: `ui:${randomUUID()}` };
        if (request.action === 'capture') service.capture(input);
        else service.record({ ...input, kind: request.kind }, request.verification);
        message = request.action === 'capture' ? '资料已收录，等待 dreaming 整理' : '记忆已保存';
      } else if (request.action === 'confirm') {
        service.confirm(request.projectId, request.memoryId); message = '记忆已确认';
      } else if (request.action === 'archive') {
        service.archive(request.projectId, request.memoryId); message = '记忆已归档，可以恢复';
      } else if (request.action === 'restore') {
        service.restore(request.projectId, request.memoryId); message = '记忆已恢复';
      } else if (request.action === 'dream') {
        startDream(request.projectId); message = '已开始整理，结果会在这里更新';
      } else if (request.action === 'context') {
        text = service.context(request.projectId, request.task, config.contextMaxChars); message = '交接上下文已生成';
      } else if (request.action === 'insight') {
        if (!config.provider || !config.model) throw new Error('请先配置洞察模型');
        runtime.startInsight(request.projectId); message = '已开始生成洞察';
      } else if (request.action === 'botmuxRefresh') {
        runtime.refresh(); message = '正在核验 botmux 状态';
      } else if (request.action === 'syncUserGroups') {
        if (!config.larkUserEnabled) throw new Error('尚未启用用户授权群聊采集');
        void runtime.syncUserGroups(); message = '已开始同步一批到期群聊，结果会在这里更新';
      } else if (request.action === 'botmuxBind') {
        if (!config.botmuxEnabled) throw new Error('尚未启用 botmux 接入');
        runtime.botmux.bind(request); message = '对话已绑定到当前项目，之后的受支持事件会收录到这里';
      } else if (request.action === 'configureAgent') {
        if (!config.botmuxEnabled) throw new Error('尚未启用 botmux 接入');
        if (request.preset.projectId !== request.projectId) throw new Error('智能体配置不属于当前项目');
        runtime.agents.configure(request.preset); message = '智能体配置已保存';
      } else if (request.action === 'runAgent') {
        if (!config.botmuxEnabled) throw new Error('尚未启用 botmux 接入');
        runtime.agents.start(request.projectId, request.presetId, request.task); message = '正在启动智能体任务，可在下方查看状态';
      }
    }
    return { message, ...(text !== undefined ? { text } : {}), state: getState(request.projectId) };
  }

  const api = {
    async knowledge(raw: KnowledgeRequest): Promise<string> {
      lifecycle.signal.throwIfAborted();
      const request = knowledgeRequest.parse(raw);
      store.project(request.projectId);
      const knowledge = runtime.knowledge;
      let output: unknown;
      if (request.operation === 'taskUpdate') output = runtime.tasks.userUpdate(request.projectId, request.memoryId, request.state, request.note, request.version, request.dueAt);
      else if (request.operation === 'taskReview') output = runtime.tasks.review(request.projectId, request.suggestionId, request.accept, request.version);
      else if (request.operation === 'taskReconcile') output = await runtime.tasks.reconcile(request.projectId, lifecycle.signal, true);
      else if (request.operation === 'ask') output = await knowledge.ask(request.projectId, request.question, { asOf: request.asOf }, lifecycle.signal);
      else if (request.operation === 'context') output = await knowledge.context(request.projectId, request.question, config.contextMaxChars, lifecycle.signal);
      else if (request.operation === 'index') output = await knowledge.retrieval.index(request.projectId, {}, lifecycle.signal);
      else if (request.operation === 'file') output = await runtime.documents.file(request.projectId, request.path, request.language);
      else if (request.operation === 'url') output = await runtime.documents.url(request.projectId, request.url);
      else if (request.operation === 'session') output = await runtime.sessions.file(request.projectId, request.host, request.path);
      else if (request.operation === 'watch') output = await runtime.sessions.watch(request.projectId, request.host, request.path);
      else if (request.operation === 'feedback') output = knowledge.feedback(request.projectId, request.memoryId, request.kind);
      else if (request.operation === 'share') output = knowledge.share(request.projectId, request.memoryId, request.targetProjectId, request.enabled);
      else if (request.operation === 'annotate') output = knowledge.annotate(request.projectId, request.memoryId, request);
      else if (request.operation === 'task') output = knowledge.task(request.projectId, request.memoryId, request.owner, request.dueAt, request.evidenceSourceId);
      else if (request.operation === 'acknowledge') output = knowledge.acknowledge(request.projectId, request.id);
      else if (request.operation === 'procedure') output = await knowledge.proposeProcedure(request.projectId, request.sourceIds, lifecycle.signal);
      else if (request.operation === 'revoke') output = knowledge.revoke(request.projectId, request.sourceId, request.reason);
      else if (request.operation === 'export') output = exportProject(store, request.projectId);
      else if (request.operation === 'reminders') output = runtime.reminders.configure(request.projectId, request.enabled, request.time);
      else output = { ...knowledge.brief(request.projectId), watches: store.db.prepare('SELECT host,directory,error FROM session_watches WHERE projectId=?').all(request.projectId),
        details: store.db.prepare('SELECT d.* FROM memory_details d JOIN memories m ON m.id=d.memoryId WHERE m.projectId=?').all(request.projectId),
        tasks: runtime.tasks.list(request.projectId) };
      return JSON.stringify(output ?? { ok: true });
    },
    getState, act,
    getEvidence(projectId: string, sourceIds: string[]) {
      if (sourceIds.length > 20) throw new Error('一次最多读取 20 条证据');
      return sourceIds.map(id => {
        const source = store.source(id);
        if (!source || source.projectId !== projectId) throw new Error('来源不属于当前项目；完整来源仅在原项目中可读，共享仅包含选中的记忆内容');
        return source;
      });
    },
    getSources(projectId: string, memoryId: string) {
      const memory = store.memory(memoryId);
      if (memory.projectId !== projectId) throw new Error('记忆不属于当前项目；完整来源仅在原项目中可读，共享仅包含选中的记忆内容');
      return memory.sourceIds.map(id => store.source(id)).filter(source => source !== undefined);
    },
  };
  Object.defineProperty(api, 'typertRemote', { value: { service: api, serviceKey: 'contextMemory', namespace: 'contextMemory' } });
  return { api, dispose: async () => { lifecycle.abort(); await Promise.allSettled([...running.values()]); await runtime.close(); } };
}
