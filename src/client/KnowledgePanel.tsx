import * as React from 'react';
import type { MemoryRemote, UiState } from '../ui-contract.js';
import type { KnowledgeRequest } from '../knowledge-contract.js';
import { TASK_LABELS, type TaskState } from '../task-state.js';

type Answer = { mode: string; reason: string; abstained: boolean; claims: Array<{ text: string; sourceIds: string[]; quote: string }>;
  evidence: Array<{ id: string; body: string; sourceIds: string[]; verification: string; validFrom: string; validTo: string | null }> };
type Status = { candidates: number; notifications: Array<{ id: string; body: string; deliveryState?: string }>; watches: Array<{ host: string; directory: string; error: string | null }>;
  tasks: Array<{ memoryId: string; owner: string; dueAt: string | null; state: TaskState }> };

export function KnowledgePanel({ api, state }: { api: MemoryRemote; state: UiState }) {
  const projectId = state.projectId;
  const [question, setQuestion] = React.useState('');
  const [asOf, setAsOf] = React.useState('');
  const [answer, setAnswer] = React.useState<Answer>();
  const [status, setStatus] = React.useState<Status>();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [notice, setNotice] = React.useState('');
  const [path, setPath] = React.useState('');
  const [mode, setMode] = React.useState<'file' | 'url' | 'session' | 'watch'>('file');
  const [host, setHost] = React.useState<'codex' | 'claude'>('codex');
  const [language, setLanguage] = React.useState<'chinese' | 'english'>('chinese');
  const [memoryId, setMemoryId] = React.useState('');
  const [target, setTarget] = React.useState('');
  const [owner, setOwner] = React.useState('我');
  const [due, setDue] = React.useState('');
  const [sources, setSources] = React.useState('');
  const [reminderTime, setReminderTime] = React.useState('09:00');
  const ticket = React.useRef(0);
  const pending = React.useRef(false);

  async function call(request: KnowledgeRequest) {
    const result = await api.knowledge(request);
    if (!result.ok) throw new Error(result.error.message || '操作未完成');
    return JSON.parse(result.value);
  }
  React.useEffect(() => {
    const generation = ++ticket.current;
    void call({ operation: 'status', projectId }).then(value => { if (ticket.current === generation) setStatus(value); })
      .catch(() => { if (ticket.current === generation) setError('无法读取记忆状态'); });
    const timer = setInterval(() => { void call({ operation: 'status', projectId }).then(value => {
      if (ticket.current === generation) setStatus(value);
    }).catch(() => { if (ticket.current === generation) setError('状态刷新失败，可以重新打开此页重试'); }); }, 60000);
    return () => { ticket.current++; clearInterval(timer); };
  }, [projectId]);

  async function run(request: KnowledgeRequest) {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(''); setNotice('');
    const generation = ticket.current;
    try {
      const result = await call(request);
      if (ticket.current !== generation) return;
      if (request.operation === 'ask') setAnswer(result);
      else if (request.operation === 'export') {
        const blob = new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob); const link = document.createElement('a');
        link.href = url; link.download = `memory-${projectId}.json`; link.click(); URL.revokeObjectURL(url);
        setNotice('项目资料已导出，请妥善保存文件');
      } else setNotice(request.operation === 'index' ? `已索引 ${result.total} 段资料` : '操作已完成');
      const next = await call({ operation: 'status', projectId });
      if (ticket.current === generation) setStatus(next);
    } catch (failure) { if (ticket.current === generation) setError(failure instanceof Error ? failure.message : '操作失败'); }
    finally { pending.current = false; if (ticket.current === generation) setBusy(false); }
  }
  const chosen = state.memories.find(item => item.id === memoryId);
  const chosenTask = status?.tasks.find(item => item.memoryId === memoryId);
  return <section className="cmemory-dreams cmemory-knowledge" aria-label="记忆问答与管理">
    <h2>问问过去的资料</h2>
    <p>输入自然语言问题，回答会附上证据。语义检索在本机运行；整理后的回答使用已配置的 DSH 模型，没有模型时直接展示原文。</p>
    {error && <p role="alert" className="cmemory-alert">{error}</p>}
    {notice && <p role="status" className="cmemory-notice">{notice}</p>}
    <form onSubmit={event => { event.preventDefault(); void run({ operation: 'ask', projectId, question, ...(asOf ? { asOf: new Date(asOf).toISOString() } : {}) }); }}>
      <label>问题<input required maxLength={2000} value={question} onChange={event => setQuestion(event.target.value)} placeholder="上次为什么放弃那个方案？" /></label>
      <label>查询当时有效的资料（可选）<input type="datetime-local" value={asOf} onChange={event => setAsOf(event.target.value)} /></label>
      <button className="cmemory-primary" disabled={busy || !question.trim()}>{busy ? '正在处理…' : state.settings.modelConfigured ? '查找并回答' : '查找证据'}</button>
    </form>
    {answer && <article aria-label="问题回答">
      {answer.abstained ? <p>{answer.reason === 'answer_model_unconfigured' ? '尚未配置回答模型。以下为相关资料，是否足以回答问题仍需核对。' : '现有资料不足以回答这个问题。'}</p> : <>
        <p className="cmemory-muted">{answer.mode === 'evidence' ? '以下为匹配的原始证据，未生成综合结论。' : '以下为基于证据生成的回答，请核对引用。'}</p>
        {answer.claims.map((claim, index) => <div key={index}><p>{claim.text}</p><small>来源：{claim.sourceIds.join('、')}</small></div>)}
      </>}
      {answer.evidence.map(hit => <details key={hit.id}><summary>查看证据 · {{ confirmed: '已确认', candidate: '待确认', source: '原始资料' }[hit.verification] ?? hit.verification} · {new Date(hit.validFrom).toLocaleString('zh-CN', { timeZone: state.settings.timezone })}</summary><pre>{hit.body}</pre><small>{hit.sourceIds.join('、')}</small></details>)}
    </article>}
    <h2>需要跟进</h2>
    <p>{status?.candidates ?? 0} 条候选等待确认。</p>
    {status?.notifications.map(item => <p key={item.id}>{item.body} {item.deliveryState === 'failed' && <span>本机通知未发送成功，请检查通知权限。</span>}{item.deliveryState === 'sending' && <span>通知发送结果待核验。</span>}<button disabled={busy} onClick={() => void run({ operation: 'acknowledge', projectId, id: item.id })}>已知晓</button></p>)}
    {!status?.notifications.length && <p className="cmemory-muted">暂无到期提醒。</p>}
    <details><summary>每日简报与本机提醒</summary><p>开启后，在本机显示到期提醒和每日简报。DSH 关闭期间不会发送，重启后补发当天简报。</p>
      <label>简报时间<input type="time" value={reminderTime} onChange={event => setReminderTime(event.target.value)} /></label>
      <button disabled={busy} onClick={() => void run({ operation: 'reminders', projectId, enabled: true, time: reminderTime })}>开启本机提醒</button>
      <button disabled={busy} onClick={() => void run({ operation: 'reminders', projectId, enabled: false, time: reminderTime })}>关闭提醒</button>
    </details>
    <details><summary>添加文件、网页或 Agent 会话</summary>
      <form onSubmit={event => { event.preventDefault(); void run(mode === 'url' ? { operation: 'url', projectId, url: path }
        : mode === 'file' ? { operation: 'file', projectId, path, language } : { operation: mode, projectId, path, host }); }}>
        <select aria-label="资料类型" value={mode} onChange={event => setMode(event.target.value as typeof mode)}>
          <option value="file">本地文件</option><option value="url">网页正文</option><option value="session">单个 Agent 会话</option><option value="watch">自动采集指定会话目录</option>
        </select>
        {(mode === 'session' || mode === 'watch') && <select aria-label="Agent 类型" value={host} onChange={event => setHost(event.target.value as typeof host)}><option value="codex">Codex</option><option value="claude">Claude Code</option></select>}
        {mode === 'file' && <select aria-label="音视频语言" value={language} onChange={event => setLanguage(event.target.value as typeof language)}><option value="chinese">音视频：中文</option><option value="english">音视频：英文</option></select>}
        <input required aria-label="资料路径或链接" value={path} onChange={event => setPath(event.target.value)} placeholder={mode === 'url' ? '公开网页链接' : '完整本地路径'} />
        <button disabled={busy}>添加</button>
      </form>
      {status?.watches.map(watch => <p key={watch.directory}>{watch.host}：{watch.directory} {watch.error}</p>)}
    </details>
    <details><summary>共享、纠错与待办</summary>
      <select aria-label="选择要管理的记忆" value={memoryId} onChange={event => setMemoryId(event.target.value)}><option value="">选择记忆</option>{state.memories.map(item => <option key={item.id} value={item.id}>{item.content.slice(0, 70)}</option>)}</select>
      <div className="cmemory-actions">
        <button disabled={busy || !chosen} onClick={() => void run({ operation: 'feedback', projectId, memoryId, kind: 'useful' })}>这条有用</button>
        <button disabled={busy || !chosen} onClick={() => void run({ operation: 'feedback', projectId, memoryId, kind: 'incorrect' })}>记错了，暂停使用</button>
        <button disabled={busy || !chosen} onClick={() => void run({ operation: 'feedback', projectId, memoryId, kind: 'outdated' })}>已过时，暂停使用</button>
      </div>
      <label>共享到项目<select value={target} onChange={event => setTarget(event.target.value)}><option value="">选择目标项目</option>{state.projects.filter(item => item.id !== projectId).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <button disabled={busy || chosen?.verification !== 'confirmed' || !target} onClick={() => void run({ operation: 'share', projectId, memoryId, targetProjectId: target, enabled: true })}>允许此项目使用</button>
      <button disabled={busy || !chosen || !target} onClick={() => void run({ operation: 'share', projectId, memoryId, targetProjectId: target, enabled: false })}>撤销共享</button>
      {chosen?.kind === 'todo' && <div><label>负责人<input value={owner} onChange={event => setOwner(event.target.value)} /></label><label>截止时间<input type="datetime-local" value={due} onChange={event => setDue(event.target.value)} /></label>
        <p>当前状态：{TASK_LABELS[chosenTask?.state ?? 'open']}。完成、取消、延期与进展确认请打开“待办跟进”，无需填写来源 ID。</p>
        <button disabled={busy || !owner} onClick={() => void run({ operation: 'task', projectId, memoryId, owner, dueAt: due ? new Date(due).toISOString() : null })}>{chosenTask && ['done', 'cancelled'].includes(chosenTask.state) ? '重新跟进并设置负责人' : '设置负责人和截止时间'}</button></div>}
    </details>
    <details><summary>从工作记录提炼经验</summary><p>填写原始来源 ID，以逗号分隔。提炼结果会保存为候选，确认后再复用。</p>
      <input aria-label="经验依据来源 ID" value={sources} onChange={event => setSources(event.target.value)} />
      <button disabled={busy || !sources.trim() || !state.settings.modelConfigured} onClick={() => void run({ operation: 'procedure', projectId, sourceIds: sources.split(/[,，\s]+/).filter(Boolean) })}>提炼候选经验</button>
    </details>
    <button disabled={busy} onClick={() => void run({ operation: 'export', projectId })}>导出项目资料</button>
  </section>;
}
