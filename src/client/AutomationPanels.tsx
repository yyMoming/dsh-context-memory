import * as React from 'react';
import type { MemoryRemote, UiAction, UiState } from '../ui-contract.js';
import { InsightStatistics } from './InsightStatistics.js';

const LABELS = { progress: '进展', risk: '风险', conflict: '冲突', question: '待核实', next_action: '下一步建议' };

export function Insights({ state, api, busy, act }: { state: UiState; api: MemoryRemote;
  busy: boolean; act: (action: UiAction) => Promise<void> }) {
  const [evidence, setEvidence] = React.useState<Array<{ id: string; body: string; locator: string; actor: string }>>([]);
  const [error, setError] = React.useState('');
  const generation = React.useRef(0);
  React.useEffect(() => { generation.current++; setEvidence([]); setError(''); }, [state.projectId]);
  const report = state.insights[0];
  async function showEvidence(ids: string[]) {
    const ticket = ++generation.current;
    try {
      const result = await api.getEvidence(state.projectId, ids);
      if (ticket !== generation.current) return;
      if (!result.ok) throw new Error('无法读取证据');
      setEvidence(result.value); setError('');
    } catch { if (ticket === generation.current) setError('证据读取失败，请重试'); }
  }
  return <section className="cmemory-dreams cmemory-insights" aria-label="项目洞察">
    <InsightStatistics state={state} />
    <div className="cmemory-dream-heading"><div><h2>从对话中发现需要处理的事</h2>
      <p>基于原始资料分析进展、风险和冲突。推断与建议单独展示，不会自动变成已确认事实。</p></div>
      <button disabled={busy || state.insightRunning || !state.settings.modelConfigured}
        onClick={() => void act({ action: 'insight', projectId: state.projectId })}>{state.insightRunning ? '生成中…' : '生成洞察'}</button>
    </div>
    {state.insightError && <p role="alert" className="cmemory-alert">{state.insightError}</p>}
    {!report ? <p className="cmemory-empty">还没有洞察。收录资料后，可以生成第一份洞察；手动 dreaming 处理新资料后也会触发洞察。</p> : <>
      <p className="cmemory-muted">{new Date(report.createdAt).toLocaleString('zh-CN')} · 分析 {report.sourceCount} 条原始资料 · 范围外 {report.omittedSources} 条
        {report.revision !== state.projects.find(project => project.id === state.projectId)?.revision ? ' · 资料已有变化，建议重新生成' : ''}</p>
      <p>{report.summary}</p>
      {!report.findings.length && <p>本次没有足够证据形成具体发现。</p>}
      {report.findings.map((finding, index) => <article className="cmemory-dream-run cmemory-finding" data-kind={finding.kind} key={index}>
        <strong className="cmemory-finding-label">{LABELS[finding.kind]}</strong><p>{finding.content}</p>
        <button onClick={() => void showEvidence(finding.sourceIds)}>核对证据（{finding.sourceIds.length}）</button>
      </article>)}
    </>}
    {error && <p role="alert">{error}</p>}
    {!!evidence.length && <aside className="cmemory-detail" aria-label="洞察证据"><h3>原始证据</h3>
      <button onClick={() => { generation.current++; setEvidence([]); }}>关闭证据</button>
      {evidence.map(source => <section key={source.id}><pre>{source.body}</pre><p>{source.actor}</p><code>{source.locator}</code></section>)}
    </aside>}
  </section>;
}

export function BotmuxPanel({ state, busy, act }: { state: UiState; busy: boolean; act: (action: UiAction) => Promise<void> }) {
  const [appId, setAppId] = React.useState('');
  const [chatId, setChatId] = React.useState('');
  const [agentId, setAgentId] = React.useState('');
  const [name, setName] = React.useState('');
  const [role, setRole] = React.useState('');
  const [task, setTask] = React.useState('');
  const [presetId, setPresetId] = React.useState('');
  const botId = appId;
  const preset = presetId || state.agents[0]?.id || '';
  React.useEffect(() => { setChatId(''); setPresetId(''); }, [state.projectId]);
  return <section className="cmemory-connection" aria-label="botmux 智能体与对话接入">
    <div className="cmemory-dream-heading"><div><h2>飞书与智能体共用项目记忆</h2>
      <p>{state.botmux.bridgeOnline ? 'DSH 本机桥接已启动。Bot 收发由 botmux 负责。' : '本机桥接尚未在线，请核对插件配置。'}</p></div>
      <button disabled={busy} onClick={() => void act({ action: 'botmuxRefresh', projectId: state.projectId })}>刷新 botmux</button></div>
    {(state.botmux.error || state.botmux.bridgeError) && <p className="cmemory-alert">{state.botmux.bridgeError || state.botmux.error}</p>}
    <p className="cmemory-muted">仅收录明确绑定对话的文字事件。智能体新任务会先读取项目上下文，最终答复保留为资料，等待整理和确认。</p>
    <label>选择 Bot<select value={botId} onChange={event => setAppId(event.target.value)}>
      <option value="">{state.botmux.bots.length ? '请选择要接入的 Bot' : '尚未发现 Bot'}</option>
      {state.botmux.bots.map(bot => <option key={bot.appId} value={bot.appId}>{bot.name} · {bot.cli} · {bot.appId}</option>)}
    </select></label>
    <h3>绑定本项目的飞书对话</h3>
    <form className="cmemory-setup" onSubmit={event => { event.preventDefault(); void act({ action: 'botmuxBind', projectId: state.projectId, appId: botId, chatId }); }}>
      <label>对话 ID<input value={chatId} onChange={event => setChatId(event.target.value)} required placeholder="oc_…，也可在目标对话发送 /memory bind 项目ID" maxLength={160} /></label>
      <button disabled={busy || !state.botmux.enabled || !botId}>绑定到当前项目</button>
    </form>
    {state.botmux.bindings.filter(binding => binding.projectId === state.projectId).map(binding => <p key={`${binding.appId}:${binding.chatId}`}><code>{binding.appId} / {binding.chatId}</code> · 已绑定</p>)}
    <p>在专用 Bot 私聊或群聊里发送 <code>/memory bind {state.projectId}</code>，然后发送文字；使用 <code>/memory dream</code> 整理，<code>/memory insight</code> 分析。</p>
    <h3>智能体配置</h3><p className="cmemory-muted">配置角色和所用 Bot，沿用该 Bot 的 CLI 与模型。任务只在当前项目已绑定的工作目录执行。</p>
    <form className="cmemory-setup" onSubmit={event => {
      event.preventDefault();
      void act({ action: 'configureAgent', projectId: state.projectId, preset: { id: agentId, projectId: state.projectId, appId: botId, name, role } });
    }}>
      <label>智能体标识<input required maxLength={80} value={agentId} onChange={event => setAgentId(event.target.value)} placeholder="例如：toolbox-research" /></label>
      <label>名称<input required maxLength={100} value={name} onChange={event => setName(event.target.value)} placeholder="例如：项目研究助手" /></label>
      <label>角色要求<textarea required maxLength={4000} value={role} onChange={event => setRole(event.target.value)} placeholder="说明职责、交付要求和执行边界" /></label>
      <button disabled={busy || !state.botmux.enabled || !botId}>保存智能体配置</button>
    </form>
    {state.agents.map(agent => <details key={agent.id}><summary>{agent.name}（{agent.id}）</summary><p>{agent.role}</p><code>{agent.appId}</code></details>)}
    <h3>启动带上下文的任务</h3>
    <form className="cmemory-setup" onSubmit={event => {
      event.preventDefault();
      void act({ action: 'runAgent', projectId: state.projectId, presetId: preset, task });
    }}>
      <select aria-label="执行任务的智能体" value={preset} onChange={event => setPresetId(event.target.value)}>
        {!state.agents.length && <option value="">先保存一个智能体配置</option>}
        {state.agents.map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
      </select><label>任务<textarea value={task} required maxLength={4000} onChange={event => setTask(event.target.value)} placeholder="描述需要执行的具体任务" /></label>
      <button disabled={busy || !preset || !state.botmux.bridgeOnline}>启动任务</button>
    </form>
    {state.agentRuns.map(run => <article className="cmemory-dream-run" key={run.id}><strong>{run.state}</strong><p>{run.task}</p><code>{run.sessionId || run.id}</code>{run.error && <p>{run.error}</p>}</article>)}
    <h3>飞书会话最终答复收录</h3>
    <p className="cmemory-muted">使用 botmux TurnResult 读取最终答复，不读取思考过程。需要专用 Bot 开启 turnResults；开启前的历史轮次无法补读。</p>
    {state.turnImports.map(turn => <p key={turn.id}><code>{turn.sessionId} / {turn.turnId}</code> · {turn.status}{turn.error && <span> · {turn.error}</span>}</p>)}
    <h3>当前可核验的 botmux 会话</h3>
    {state.botmux.sessions.filter(session => session.appId === botId).map(session => <div className="cmemory-sync" key={session.id}>
      <p>{session.cli} · {session.status} · {session.cwd}</p><code>{session.id}</code>
      {session.chatId && <button onClick={() => setChatId(session.chatId)}>选择此对话</button>}
    </div>)}
  </section>;
}
