import * as React from 'react';
import type { MemoryRemote, UiState } from '../ui-contract.js';
import type { KnowledgeRequest } from '../knowledge-contract.js';
import { TASK_LABELS, type TaskState } from '../task-state.js';
import { Icon } from './Visuals.js';

type Task = UiState['tasks'][number];
export function TaskPanel({ state, api, refresh }: { state: UiState; api: MemoryRemote; refresh: () => void }) {
  const [filter, setFilter] = React.useState<'active' | 'review' | 'closed'>('active');
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState('');
  const [error, setError] = React.useState('');
  const inFlight = React.useRef(false);
  const active = state.tasks.filter(task => task.verification === 'confirmed' && !['done', 'cancelled', 'needs_details', 'completion_reported'].includes(task.state));
  const review = state.tasks.filter(task => task.state !== 'done' && task.state !== 'cancelled' &&
    (task.verification !== 'confirmed' || task.state === 'needs_details' || task.state === 'completion_reported' || task.suggestions.length > 0 || task.evidenceUnavailable));
  const closed = state.tasks.filter(task => task.state === 'done' || task.state === 'cancelled');
  const visible = filter === 'active' ? active : filter === 'review' ? review : closed;
  async function run(request: KnowledgeRequest) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(''); setNotice('');
    try {
      const result = await api.knowledge(request);
      if (!result.ok) throw new Error(result.error.message);
      const value = JSON.parse(result.value);
      setNotice(request.operation === 'taskReconcile' ? value?.running ? '后台正在核对，结果会自动刷新。' : `本批已核对 ${value?.processed ?? 0} 条资料，后续资料会继续增量处理。`
        : '待办进展已保存，Bot 后续会读取新的状态。');
      refresh();
    } catch (failure) { setError(failure instanceof Error ? failure.message : '操作未完成'); refresh(); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <section className="cmemory-dreams cmemory-tasks" aria-label="待办跟进">
    <div className="cmemory-dream-heading"><div><h2>只盯住还没闭环的事</h2>
      <p>记忆确认表示记录准确，待办进展单独管理。新消息会增量关联；本人明确完成可更新状态，他人或 Agent 的完成报告先供核实。</p></div>
      <button disabled={busy || !state.settings.modelConfigured} onClick={() => void run({ operation: 'taskReconcile', projectId: state.projectId })}>{busy ? '处理中…' : '核对新增消息'}</button></div>
    {notice && <p role="status" className="cmemory-notice">{notice}</p>}{(error || state.taskReviewError) && <p role="alert" className="cmemory-alert">{error || state.taskReviewError}</p>}
    <p className="cmemory-followup-status"><i className={`cmemory-dot ${state.settings.autoTaskFollowup ? 'cmemory-dot-green' : ''}`} />{state.settings.autoTaskFollowup ? '自动关联已开启：DSH 运行时每分钟核对一批最近 24 小时的新增资料，失败后延迟重试。' : '自动关联未开启，可以手动核对新增消息。'}</p>
    <nav className="cmemory-task-filters" aria-label="待办筛选">
      <button aria-pressed={filter === 'active'} onClick={() => setFilter('active')}>待处理（{active.length}）</button>
      <button aria-pressed={filter === 'review'} onClick={() => setFilter('review')}>待核实（{review.length}）</button>
      <button aria-pressed={filter === 'closed'} onClick={() => setFilter('closed')}>已结束（{closed.length}）</button>
    </nav>
    {!visible.length && <p className="cmemory-empty">{filter === 'active' ? '当前没有已确认且明确可执行的待办。候选和信息不完整的事项在“待核实”中。' : '这个分类目前没有事项。'}</p>}
    {visible.map(task => <TaskCard key={task.memoryId} task={task} busy={busy} run={run} />)}
  </section>;
}

function TaskCard({ task, busy, run }: { task: Task; busy: boolean; run: (request: KnowledgeRequest) => Promise<void> }) {
  const [note, setNote] = React.useState('');
  const [due, setDue] = React.useState('');
  function update(state: TaskState, text: string, dueAt?: string) {
    return run({ operation: 'taskUpdate', projectId: task.projectId, memoryId: task.memoryId, state, note: text,
      version: task.version, ...(dueAt ? { dueAt } : {}) });
  }
  return <article className="cmemory-row cmemory-task-card" data-state={task.state}>
    <div className="cmemory-row-meta"><strong className="cmemory-task-state">{TASK_LABELS[task.state]}</strong><span>{task.verification === 'confirmed' ? '记忆已确认' : '候选记录'}</span>
      <time>{new Date(task.updatedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}</time></div>
    <p>{task.content}</p>
    {task.owner && <small>负责人：{task.owner}　{task.dueAt && `截止：${new Date(task.dueAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}`}</small>}
    {task.state === 'needs_details' && <p className="cmemory-muted">缺少明确对象或行动信息，暂不作为正式待办催办。</p>}
    {task.evidenceUnavailable && <p className="cmemory-alert">原完成依据已撤回或不可用，请重新核实。</p>}
    {task.suggestions.map(suggestion => <div className="cmemory-source" key={suggestion.id}>
      <p>{suggestion.state === 'done' ? '发现完成线索，是否确实完成？' : `发现状态线索：${TASK_LABELS[suggestion.state]}`}</p><blockquote>{suggestion.quote}</blockquote>
      <small>来源：{suggestion.sourceId}</small><div className="cmemory-actions">
        <button disabled={busy} onClick={() => void run({ operation: 'taskReview', projectId: task.projectId, suggestionId: suggestion.id, accept: true, version: task.version })}>确认{suggestion.state === 'done' ? '完成' : '采用'}</button>
        <button disabled={busy} onClick={() => void run({ operation: 'taskReview', projectId: task.projectId, suggestionId: suggestion.id, accept: false, version: task.version })}>暂不采纳</button>
      </div></div>)}
    <div className="cmemory-actions cmemory-task-actions">
      {task.state !== 'done' && <button className="cmemory-complete-action" disabled={busy} onClick={() => void update('done', '本人在记忆中心确认此事项已经完成。')}><Icon name="check" size={15} />我已完成</button>}
      {!['done', 'cancelled'].includes(task.state) && <>
        <button disabled={busy} onClick={() => void update('in_progress', '本人确认此事项正在处理中。')}>开始处理</button>
        <button disabled={busy} onClick={() => void update('cancelled', '本人确认取消此事项。')}>取消此事</button>
      </>}
      {['done', 'cancelled'].includes(task.state) && <button disabled={busy} onClick={() => void update('open', '本人明确重新跟进此事项。')}>重新跟进</button>}
    </div>
    {!['done', 'cancelled'].includes(task.state) && <details><summary>补充进展、阻塞或延期</summary>
      <label>进展说明<input value={note} maxLength={2000} onChange={event => setNote(event.target.value)} placeholder="补充具体对象，或说明卡在哪里" /></label>
      <button disabled={busy || !note.trim()} onClick={() => void update('open', note)}>保存补充</button>
      <button disabled={busy || !note.trim()} onClick={() => void update('blocked', note)}>记录阻塞</button>
      <label>新的截止时间<input type="datetime-local" value={due} onChange={event => setDue(event.target.value)} /></label>
      <button disabled={busy || !due} onClick={() => void update('open', `本人将此事项延期至 ${new Date(due).toLocaleString('zh-CN')}。${note}`, new Date(due).toISOString())}>确认延期</button>
    </details>}
    {task.evidenceSourceId && <small>已关联原始消息，Bot 可据此核对当前进展。</small>}
  </article>;
}
