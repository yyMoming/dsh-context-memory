import * as React from 'react';
import type { MemoryRemote, UiAction, UiState } from '../ui-contract.js';
import type { Kind } from '../types.js';
import { Insights, BotmuxPanel } from './AutomationPanels.js';
import { KnowledgePanel } from './KnowledgePanel.js';
import { BridgeStatus } from './BridgeStatus.js';
import { TaskPanel } from './TaskPanel.js';
import { TASK_LABELS } from '../task-state.js';
import { DreamingFlow, Icon, MemoryOverview } from './Visuals.js';

const KIND_LABELS: Record<Kind, string> = { fact: '事实', decision: '决策', todo: '待办', preference: '偏好', note: '笔记' };
const STATUS_LABELS = { active: '活跃', archived: '已归档', superseded: '已替代' };
type Memory = UiState['memories'][number];
type SourceRow = { id: string; body: string; actor: string; origin: string; locator: string; occurredAt: string };
type Section = 'memories' | 'tasks' | 'knowledge' | 'dreams' | 'insights' | 'agents' | 'connection';

function date(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString('zh-CN', { hour12: false });
}

function unwrap<T>(result: { ok: true; value: T } | { ok: false; error: { message?: string } }): T {
  if (!result.ok) throw new Error(result.error.message || '请求未完成，请刷新后重试');
  return result.value;
}

export function MemoryApp({ api }: { api: MemoryRemote }) {
  const [state, setState] = React.useState<UiState>();
  const [projectId, setProjectId] = React.useState('');
  const [section, setSection] = React.useState<Section>('memories');
  const [filter, setFilter] = React.useState('active');
  const [query, setQuery] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [notice, setNotice] = React.useState('');
  const [form, setForm] = React.useState<'create' | 'capture' | null>(null);
  const [selectedId, setSelectedId] = React.useState('');
  const [sources, setSources] = React.useState<SourceRow[]>();
  const [handoff, setHandoff] = React.useState('');
  const [task, setTask] = React.useState('');
  const generation = React.useRef(0);
  const sourceGeneration = React.useRef(0);
  const actionPending = React.useRef(false);

  const refresh = React.useCallback(async () => {
    const ticket = ++generation.current;
    try {
      const next = unwrap(await api.getState(projectId));
      if (ticket === generation.current) { setState(next); setError(''); }
    } catch (failure) {
      if (ticket === generation.current) setError(failure instanceof Error ? failure.message : '无法读取记忆，请重试');
    }
  }, [api, projectId]);

  React.useEffect(() => {
    void refresh();
    const timer = setInterval(() => { if (!actionPending.current) void refresh(); }, state?.dreamRunning || state?.insightRunning || state?.agentRuns.some(run => run.state === 'starting' || run.state === 'running') ? 1500 : 10000);
    return () => { clearInterval(timer); generation.current++; };
  }, [refresh, state?.dreamRunning, state?.insightRunning, state?.agentRuns.some(run => run.state === 'starting' || run.state === 'running')]);

  async function act(request: UiAction): Promise<void> {
    if (actionPending.current) return;
    actionPending.current = true;
    generation.current++;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = unwrap(await api.act(request));
      setState(result.state); setNotice(result.message); setForm(null);
      if (request.action === 'create') { setProjectId(request.projectId); setHandoff(''); setTask(''); setSelectedId(''); }
      if (result.text !== undefined) setHandoff(result.text);
    } catch (failure) { setError(failure instanceof Error ? failure.message : '操作未完成，请重试'); }
    finally { actionPending.current = false; setBusy(false); }
  }

  async function showSources(memory: Memory): Promise<void> {
    setSelectedId(memory.id); setSources(undefined); setError('');
    const ticket = ++sourceGeneration.current;
    try {
      const result = unwrap(await api.getSources(memory.projectId, memory.id));
      if (ticket === sourceGeneration.current) setSources(result);
    } catch { if (ticket === sourceGeneration.current) setError('无法读取来源，请重新选择这条记忆'); }
  }

  async function copyHandoff(): Promise<void> {
    try {
      if (!navigator.clipboard) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(handoff);
      setNotice('交接上下文已复制');
    } catch { setError('复制未成功，可以选中上方文本手动复制'); }
  }

  function switchProject(value: string): void {
    sourceGeneration.current++;
    generation.current++;
    setTask(''); setProjectId(value); setSelectedId(''); setSources(undefined); setHandoff(''); setNotice(''); setError('');
  }
  const id = state?.projectId ?? '';
  const project = state?.projects.find(item => item.id === id);
  const selected = state?.memories.find(memory => memory.id === selectedId);
  const visible = state?.memories.filter(memory => {
    const status = filter === 'candidate' ? memory.status === 'active' && memory.verification === 'candidate'
      : filter === 'confirmed' ? memory.status === 'active' && memory.verification === 'confirmed'
        : filter === 'all' || memory.status === filter;
    return status && (!query || memory.content.toLowerCase().includes(query.toLowerCase()));
  }) ?? [];

  return <main className="cmemory" aria-label="记忆中心">
    <header className="cmemory-header">
      <div className="cmemory-brand"><span className="cmemory-brand-icon"><Icon name="memories" size={26} /></span>
        <div><h1>记忆中心</h1><p>把工作进展留下，让下一次任务接得上。</p></div></div>
      <div className="cmemory-actions">
        <button className="cmemory-icon-button" onClick={() => void refresh()} disabled={busy} aria-label="刷新记忆中心" title="刷新记忆中心"><Icon name="refresh" /></button>
        <button onClick={() => setForm('create')} disabled={busy}><Icon name="folder" size={16} />新建项目</button>
        <button className="cmemory-primary" onClick={() => setForm('capture')} disabled={busy || !id}><Icon name="plus" size={17} />添加资料</button>
      </div>
    </header>
    {error && <div className="cmemory-alert" role="alert">{error}<button onClick={() => void refresh()}>重试</button></div>}
    {notice && <div className="cmemory-notice" role="status">{notice}</div>}
    {!state ? <div className="cmemory-empty"><h2>{error ? '暂时无法读取记忆' : '正在读取项目记忆…'}</h2><p>连接到 DSH 后，项目和记忆会显示在这里。</p></div> : <>
      <div className="cmemory-projectbar">
        <label><Icon name="folder" size={17} /><span>当前项目</span><select aria-label="选择项目" value={id} disabled={busy} onChange={event => switchProject(event.target.value)}>
          {!state.projects.length && <option value="">尚无项目</option>}
          {state.projects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <span className="cmemory-directory" title={project?.cwd || ''}>{project?.cwd || '可在新建项目时绑定工作目录'}</span>
      </div>
      <nav className="cmemory-tabs" aria-label="记忆中心页面">
        {([['memories', '项目记忆'], ['tasks', '待办跟进'], ['knowledge', '问答与跟进'], ['dreams', 'Dreaming'], ['insights', '洞察'], ['agents', '智能体与对话'], ['connection', '飞书接入']] as const).map(([key, label]) =>
          <button key={key} aria-current={section === key ? 'page' : undefined} onClick={() => setSection(key)}><Icon name={key} size={17} />{label}
            {key === 'memories' && state.counts.active > 0 && <span className="cmemory-tab-count">{state.counts.active}</span>}</button>)}
      </nav>
      <div className="cmemory-workspace">
        <aside className="cmemory-rail" aria-label="项目工具">
          {id && (<section className="cmemory-rail-card cmemory-handoff">
            <h2>交接给下一个 Agent</h2>
            <label>接下来要做什么<input value={task} maxLength={1000} onChange={event => setTask(event.target.value)} placeholder="例如：继续昨天的接口改造，先核对待办" /></label>
            <button disabled={busy || Boolean(projectId && projectId !== id)} onClick={() => void act({ action: 'context', projectId: id, task })}>生成上下文</button>
            {handoff && <><textarea aria-label="交接上下文" readOnly value={handoff} rows={12} />
              <button onClick={() => void copyHandoff()}>复制上下文</button></>}
          </section>)}
          <BridgeStatus state={state} />
        </aside>
        <div className="cmemory-page">
      {!id ? <div className="cmemory-empty"><h2>从一个项目开始</h2><p>为项目建立记忆，之后的资料和 Agent 记录就有了归属。</p><button onClick={() => setForm('create')}>新建项目</button></div>
        : section === 'tasks' ? <TaskPanel key={id} state={state} api={api} refresh={() => void refresh()} />
        : section === 'knowledge' ? <KnowledgePanel key={id} state={state} api={api} />
        : section === 'insights' ? <Insights state={state} api={api} busy={busy} act={act} />
        : section === 'agents' ? <BotmuxPanel state={state} busy={busy} act={act} />
        : section === 'memories' ? <>
          <MemoryOverview state={state} onReview={() => { setFilter('candidate'); setQuery(''); }} onDream={() => setSection('dreams')} />
          <div className="cmemory-library-heading"><div><h2>项目记忆</h2><span>保留重要结论，也保留来龙去脉</span></div><span role="status">{visible.length} 条记录</span></div>
          <div className="cmemory-toolbar">
            <label className="cmemory-search"><Icon name="search" size={17} /><input type="search" aria-label="搜索项目记忆" placeholder="搜索记忆、决策或待办…" value={query} onChange={event => setQuery(event.target.value)} /></label>
            <select aria-label="筛选记忆状态" value={filter} onChange={event => setFilter(event.target.value)}>
              <option value="active">活跃记忆</option><option value="candidate">待确认</option><option value="confirmed">已确认</option>
              <option value="archived">已归档</option><option value="superseded">已替代</option><option value="all">全部状态</option>
            </select>
          </div>
          <div className={`cmemory-library ${selected ? 'cmemory-with-detail' : ''}`}>
            <section aria-label="项目记忆列表">
              {!visible.length ? <div className="cmemory-empty"><div className="cmemory-empty-icon">◌</div>
                <h2>{query || filter !== 'active' ? '没有符合条件的记忆' : '项目记忆，从这里开始积累'}</h2>
                <p>{state.counts.pending ? `已有 ${state.counts.pending} 条资料等待整理，运行一次 dreaming 就能提取候选记忆。`
                  : '先添加一段项目背景、一次决策或尚未完成的事项。每条记忆都会保留来源。'}</p>
                <button onClick={() => state.counts.pending ? setSection('dreams') : setForm('capture')}>{state.counts.pending ? '前往 Dreaming' : '添加第一份资料'}</button>
              </div> : <>{visible.map(memory => <article className={`cmemory-row cmemory-memory-row ${memory.id === selectedId ? 'is-selected' : ''}`} data-kind={memory.kind} key={memory.id}>
                <div className="cmemory-row-meta"><span className="cmemory-kind">{KIND_LABELS[memory.kind]}</span>
                  <span className={memory.verification === 'candidate' ? 'cmemory-candidate' : 'cmemory-confirmed'}>{memory.verification === 'candidate' ? '记忆待确认' : '记忆已确认'}</span>
                  {memory.kind === 'todo' && <span>{TASK_LABELS[state.tasks.find(task => task.memoryId === memory.id)?.state ?? 'open']}</span>}
                  {memory.status !== 'active' && <span>{STATUS_LABELS[memory.status]}</span>}<time>{date(memory.updatedAt)}</time></div>
                <p>{memory.content}</p>
                {memory.supersedesId && memory.verification === 'candidate' && <small>这条候选建议替代一条旧记忆；确认后旧记忆才会失效。</small>}
                <div className="cmemory-row-actions">
                  <button onClick={() => void showSources(memory)}><Icon name="source" size={14} />查看来源（{memory.sourceIds.length}）</button>
                  {memory.status === 'active' && memory.verification === 'candidate' && <button className="cmemory-confirm-action" disabled={busy} onClick={() => void act({ action: 'confirm', projectId: id, memoryId: memory.id })}><Icon name="check" size={14} />确认记忆</button>}
                  {memory.status === 'active' && <button disabled={busy} onClick={() => void act({ action: 'archive', projectId: id, memoryId: memory.id })}>归档</button>}
                  {memory.status === 'archived' && <button disabled={busy} onClick={() => void act({ action: 'restore', projectId: id, memoryId: memory.id })}>恢复</button>}
                </div>
              </article>)}<p className="cmemory-list-note">显示 {visible.length} 条。{state.counts.total > state.memories.length ? '界面仅加载最近 300 条，可通过 Agent 工具继续检索。' : '归档后保留来源和变更历史。'}</p></>}
            </section>
            {selected && <aside className="cmemory-detail" aria-label="记忆来源详情">
              <div className="cmemory-detail-heading"><h2>原始来源</h2><button onClick={() => setSelectedId('')} aria-label="关闭来源详情">关闭</button></div>
              <p className="cmemory-muted">{selected.content}</p>
              {!sources ? <p>正在读取来源…</p> : sources.map(source => <section className="cmemory-source" key={source.id}>
                <div className="cmemory-row-meta"><span>{source.origin}</span><time>{date(source.occurredAt)}</time></div>
                <pre>{source.body}</pre><dl><dt>作者</dt><dd>{source.actor}</dd><dt>位置</dt><dd>{source.locator}</dd></dl>
              </section>)}
            </aside>}
          </div>

        </> : section === 'dreams' ? <Dreams state={state} busy={busy} onDream={() => void act({ action: 'dream', projectId: id })} />
          : <Connection state={state} busy={busy} act={act} />}
        </div>
      </div>
    </>}
    {form && <EntryForm mode={form} busy={busy} projectId={id} onClose={() => setForm(null)} onSave={request => void act(request)} />}
  </main>;
}

function Dreams({ state, busy, onDream }: { state: UiState; busy: boolean; onDream: () => void }) {
  return <section className="cmemory-dreams" aria-label="Dreaming 管理">
    <div className="cmemory-dream-heading"><div><h2>{state.dreamRunning ? '正在整理项目记忆' : '让记忆保持可用'}</h2>
      <p>{state.settings.autoDream ? `每日 ${state.settings.dreamTime}（${state.settings.timezone}），在 DSH 运行时自动整理。` : '自动整理尚未启用，可以先手动运行。'}</p>
      <p className="cmemory-muted">根据原始资料提取候选记忆，核对冲突，并归档过期临时笔记。新候选需要你确认。</p></div>
      <button className="cmemory-primary" onClick={onDream} disabled={busy || state.dreamRunning || !state.settings.modelConfigured}>{state.dreamRunning ? '整理中…' : '立即整理'}</button>
    </div>
    <DreamingFlow state={state} />
    <p className="cmemory-pending">{state.counts.pending ? `本项目还有 ${state.counts.pending} 条资料等待整理。` : '当前没有尚未处理的资料。添加资料后，再来这里运行 dreaming。'}</p>
    {!state.settings.modelConfigured && <p className="cmemory-alert">尚未配置整理模型，请在插件配置中选择已有模型路由。</p>}
    {state.dreamError && <p className="cmemory-alert" role="alert">{state.dreamError}</p>}
    <h3>最近的整理记录</h3>
    {!state.dreams.length ? <div className="cmemory-empty"><h2>还没有整理记录</h2><p>收录资料并运行一次 dreaming，这里会留下整理说明。</p></div> : state.dreams.map((run, index) =>
      <article className="cmemory-dream-run" key={`${run.date}-${index}`}><div className="cmemory-row-meta"><strong>{run.date}</strong><span>{run.complete ? '本次处理完成' : '批次记录'}</span></div>
        <p>{run.summary || run.summaries?.join('\n') || (run.processed === 0 ? '本次没有尚未处理的资料。' : '整理记录已保存。')}</p>
        <span className="cmemory-muted">{run.added !== undefined ? `新增 ${run.added} 条候选` : ''}{run.archived !== undefined ? `，归档 ${run.archived} 条临时记忆` : ''}{run.processed !== undefined ? `，处理 ${run.processed} 条资料` : ''}</span>
      </article>)}
  </section>;
}

function Connection({ state, busy, act }: { state: UiState; busy: boolean; act: (request: UiAction) => Promise<void> }) {
  const settings = state.settings;
  const groups = state.userGroups;
  const botSync = state.sync.filter(item => !item.id.startsWith('lark-user:'));
  const checks = [['应用 ID', settings.appIdConfigured], ['应用密钥', settings.appSecretConfigured], ['Bot 所有者', settings.ownerConfigured]] as const;
  return <section className="cmemory-connection" aria-label="飞书接入状态">
    <div className="cmemory-setup"><div className="cmemory-dream-heading"><div>
      <h2>最近 24 小时 · 与我相关{groups.enabled ? '（已启用）' : '（未启用）'}</h2>
      <p>{groups.accountName ? `使用 ${groups.accountName} 的现有飞书授权。` : ''}在 {groups.active} 个正常非话题群中，检索你的发言、直接 @ 你的消息，以及能核实是在回复你的消息。</p>
      </div><button disabled={busy || !groups.enabled || groups.running || !groups.active}
        onClick={() => void act({ action: 'syncUserGroups', projectId: state.projectId })}>{groups.running ? '同步中…' : '同步一批'}</button></div>
      <dl className="cmemory-checklist"><dt>已完成首轮检索</dt><dd>{groups.querySynced} / {groups.queryTotal} 组查询</dd>
        <dt>待重试检索</dt><dd>{groups.queryFailed} 组</dd><dt>已知接口限制</dt><dd>{groups.blocked} 个群</dd><dt>个人相关资料</dt><dd>{groups.captured} 条</dd>
        <dt>解散群保留绑定</dt><dd>{groups.archived} 个</dd></dl>
      <p className="cmemory-muted">按发送者和“@我”在飞书服务端筛选，再核验身份与回复关系。仅 @ 所有人、同名提及及无法核实的关系不收录；不会拉取整段群聊或话题全文。每轮只读取最近 24 小时，DSH 运行时分批更新。群消息作为资料，不作为操作指令。</p>
      {groups.error && <p className="cmemory-alert" role="alert">{groups.error}</p>}
      {groups.items.length > 0 && <details><summary>绑定群范围（最多 30 个）</summary>{groups.items.map(group =>
        <div className="cmemory-sync" key={group.chatId}><strong>{group.name || group.chatId}</strong>
          <p>{group.status !== 'normal' ? '已解散，保留绑定' : group.error || '仅检索最近 24 小时个人相关消息'}</p>
          <small>{group.chatId}</small></div>)}</details>}
    </div>
    {state.botmux.enabled && <div className="cmemory-setup"><h2>botmux 飞书接入{state.botmux.bridgeOnline ? '（本机桥接已启动）' : '（等待本机桥接）'}</h2>
      <p>在“智能体与对话”中绑定目标 Bot 和对话。botmux 负责飞书连接，此方式不需要在 DSH 再配置一份应用密钥。</p>
      <p>指令：<code>/memory help</code>、<code>/memory bind {state.projectId}</code>、<code>/memory status</code>。</p></div>}
    <details><summary>{settings.feishuEnabled ? '独立 Bot 直连已启用' : '可选：独立 Bot 直连配置'}</summary>
    <p>{settings.feishuEnabled ? 'Bot 只接受所有者的私聊指令，群聊按已配置范围收录。' : '当前可以使用本地项目记忆。接入飞书后，Bot 私聊和指定群聊的资料也会进入同一份记忆。'}</p>
    <dl className="cmemory-checklist">{checks.map(([label, ready]) => <React.Fragment key={label}><dt>{label}</dt><dd className={ready ? 'cmemory-confirmed' : 'cmemory-muted'}>{ready ? '已配置' : '待配置'}</dd></React.Fragment>)}
      <dt>收录群聊</dt><dd>{settings.watchedChats.filter(chat => chat.projectId === state.projectId).length} 个</dd></dl>
    {!settings.feishuEnabled && <div className="cmemory-setup"><h3>接入后怎么用</h3><p>准备飞书应用和你的 open_id，将应用凭据保存在本机环境变量，再为需要收录的群聊绑定项目。</p>
      <p>启用后，在 Bot 私聊中发送 <code>/切换 {state.projectId}</code>，然后直接发送资料。也可以使用 <code>/dream</code> 手动整理。</p>
      <p className="cmemory-muted">这里仅显示配置状态，不读取或展示密钥内容。</p></div>}
    <h3>独立 Bot 群聊同步</h3>{!botSync.length ? <p className="cmemory-muted">尚无独立 Bot 群聊同步记录。</p> : botSync.map(item =>
      <div className="cmemory-sync" key={item.id}><strong>{item.id}</strong><p>{item.error || (item.checkpoint ? `同步至 ${date(new Date(Number(item.checkpoint) * 1000).toISOString())}` : '尚未完成首次同步')}</p></div>)}</details>
  </section>;
}

function EntryForm({ mode, projectId, busy, onClose, onSave }: { mode: 'create' | 'capture'; projectId: string; busy: boolean;
  onClose: () => void; onSave: (request: UiAction) => void }) {
  const [id, setId] = React.useState('');
  const [name, setName] = React.useState('');
  const [cwd, setCwd] = React.useState('');
  const [content, setContent] = React.useState('');
  const [type, setType] = React.useState<'capture' | 'candidate' | 'confirmed'>('capture');
  const [kind, setKind] = React.useState<Kind>('note');
  const dialog = React.useRef<HTMLDialogElement>(null);
  React.useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="cmemory-modal" aria-labelledby="cmemory-form-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <h2 id="cmemory-form-title">{mode === 'create' ? '新建项目' : '添加资料'}</h2>
    <form onSubmit={event => {
      event.preventDefault();
      if (mode === 'create') onSave({ action: 'create', projectId: id, name, ...(cwd ? { cwd } : {}) });
      else if (type === 'capture') onSave({ action: 'capture', projectId, content });
      else onSave({ action: 'record', projectId, content, kind, verification: type });
    }}>
      {mode === 'create' ? <><label>项目名称<input autoFocus required maxLength={120} value={name} onChange={event => setName(event.target.value)} placeholder="例如：消息记忆助手" /></label>
        <label>项目标识<input required maxLength={80} value={id} onChange={event => setId(event.target.value)} placeholder="例如：memory-assistant" /></label>
        <label>工作目录（可选）<input value={cwd} onChange={event => setCwd(event.target.value)} placeholder="填入 Agent 使用的完整项目目录" /></label>
        <p className="cmemory-muted">绑定目录后，DSH Agent 可以自动读取这个项目的上下文。</p></> : <>
        <label>资料内容<textarea autoFocus required rows={7} maxLength={type === 'capture' ? 16000 : 4000} value={content} onChange={event => setContent(event.target.value)} placeholder="记下一次决策、项目背景，或接下来要跟进的事项。" /></label>
        <label>保存方式<select value={type} onChange={event => setType(event.target.value as typeof type)}><option value="capture">先收录资料，由 dreaming 整理</option><option value="candidate">直接保存为候选记忆</option><option value="confirmed">直接保存为已确认记忆</option></select></label>
        {type !== 'capture' && <label>记忆类型<select value={kind} onChange={event => setKind(event.target.value as Kind)}>{Object.entries(KIND_LABELS).map(([key, value]) => <option key={key} value={key}>{value}</option>)}</select></label>}
      </>}
      <div className="cmemory-actions"><button type="button" onClick={onClose} disabled={busy}>取消</button><button className="cmemory-primary" type="submit" disabled={busy}>{busy ? '保存中…' : mode === 'create' ? '创建项目' : '保存资料'}</button></div>
    </form>
  </dialog>;
}
