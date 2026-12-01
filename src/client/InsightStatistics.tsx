import * as React from 'react';
import type { UiState } from '../ui-contract.js';
import type { Composition } from '../statistics-contract.js';

type Filter = keyof Composition;
const CATEGORIES = [ ['sent', '我发送'], ['mentioned', '@我'], ['reply', '回复我'], ['other', '其他关联'] ] as const;
const STATE: Record<string, string> = { starting: '启动中', running: '运行中', completed: '已完成', failed: '失败', unknown: '待核验' };
const value = (row: Composition, filter: Filter) => row[filter];
const duration = (ms: number) => { const seconds = Math.round(ms / 1000); return seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds / 60)} 分 ${String(seconds % 60).padStart(2, '0')} 秒`; };

export function InsightStatistics({ state }: { state: UiState }) {
  const stats = state.statistics;
  const [filter, setFilter] = React.useState<Filter>('total');
  React.useEffect(() => setFilter('total'), [state.projectId]);
  const time = (iso: string, full = false) => new Date(iso).toLocaleString('zh-CN', { timeZone: stats.timezone,
    ...(full ? { month: 'numeric', day: 'numeric' } : {}), hour: '2-digit', minute: '2-digit', hour12: false });
  const groups = stats.groups.filter(group => value(group, filter) > 0)
    .toSorted((a, b) => value(b, filter) - value(a, filter) || a.id.localeCompare(b.id));
  const visible = groups.slice(0, 8); const max = Math.max(1, ...visible.map(group => value(group, filter)));
  const peak = Math.max(1, ...stats.hourly.map(hour => value(hour, filter)));
  const total = value(stats.messages, filter);
  const taskMax = Math.max(1, ...stats.agents.tasks.map(task => task.durationMs ?? 0));
  const summary = (row: Composition) => CATEGORIES.map(([key, label]) => `${label} ${row[key]} 条`).join('，');
  const categories = filter === 'total' ? CATEGORIES : CATEGORIES.filter(([key]) => key === filter);
  return <div className="cmemory-statistics" aria-label="项目统计数据">
    <header className="cm-stat-heading"><div><h2>最近 24 小时</h2><p>{time(stats.from, true)} 至 {time(stats.to, true)}（{stats.timezone}）</p></div>
      <span>本地记录统计 · 随页面刷新</span></header>
    <dl className="cm-stat-totals">
      <div><dt>个人相关消息</dt><dd>{stats.messages.total}<small>条</small></dd></div>
      <div><dt>涉及群聊</dt><dd>{stats.messages.groups}<small>个</small></dd></div>
      <div><dt>发送者（含 Bot）</dt><dd>{stats.messages.actors}<small>个</small></dd></div>
      <div><dt>@我或回复我</dt><dd>{stats.messages.mentioned + stats.messages.reply}<small>条</small></dd></div>
    </dl>
    <div className="cm-stat-filters" aria-label="筛选统计关联类型">
      <button aria-pressed={filter === 'total'} onClick={() => setFilter('total')}>全部 {stats.messages.total}</button>
      {CATEGORIES.filter(([key]) => key !== 'other' || stats.messages.other > 0).map(([key, label]) =>
        <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}><i className={`cm-stat-${key}`} />{label} {stats.messages[key]}</button>)}
    </div>
    <div className="cm-stat-grid">
      <section className="cm-stat-panel" aria-label="群聊消息构成">
        <div className="cm-stat-panel-heading"><h3>群聊消息构成</h3><span>条</span></div>
        {!visible.length ? <p className="cm-stat-empty">这个范围内还没有消息。</p> : <>
          {visible.map(group => <div className="cm-stat-row" key={group.id} tabIndex={0}
            aria-label={`${group.name}：${value(group, filter)} 条，${summary(group)}`} title={`${group.name}\n${summary(group)}`}>
            <span className="cm-stat-name">{group.name}</span><span className="cm-stat-track">
              <span className="cm-stat-stack" style={{ width: `${value(group, filter) / max * 100}%` }}>
                {categories.map(([key]) => <i key={key} className={`cm-stat-${key}`} style={{ flex: group[key] }} />)}
              </span></span><strong>{value(group, filter)}</strong>
          </div>)}
          <p className="cm-stat-footnote">按消息量展示前 {visible.length} 个，共 {groups.length} 个群。</p>
        </>}
      </section>
      <section className="cm-stat-panel" aria-label="每小时消息趋势">
        <div className="cm-stat-panel-heading"><h3>每小时消息趋势</h3><span>每柱 1 小时</span></div>
        {!total ? <p className="cm-stat-empty">这个范围内还没有消息。</p> : <svg className="cm-stat-trend" viewBox="0 0 720 190" role="img" aria-label={`最近24小时共${total}条消息的小时分布`}>
          <text x="0" y="15" className="cm-stat-axis">{peak} 条</text>
          {[30, 92.5, 155].map(y => <line key={y} x1="0" x2="720" y1={y} y2={y} />)}
          {stats.hourly.map((hour, index) => {
            let used = 0;
            return <g key={hour.from} tabIndex={0} role="img" aria-label={`${time(hour.from, true)} 至 ${time(hour.to)}，${value(hour, filter)} 条。${summary(hour)}`}>
              <title>{`${time(hour.from, true)} 至 ${time(hour.to)}\n${summary(hour)}`}</title>
              {categories.map(([key]) => { const height = hour[key] / peak * 125; const y = 155 - used - height; used += height;
                return <rect key={key} x={index * 30 + 3} y={y} width="23" height={height} className={`cm-stat-${key}`} />; })}
              {(index % 6 === 0 || index === 23) && <text x={index * 30 + 15} y="180" textAnchor={index === 0 ? 'start' : index === 23 ? 'end' : 'middle'} className="cm-stat-axis">{time(hour.from)}</text>}
            </g>;
          })}
        </svg>}
      </section>
    </div>
    <p className="cm-stat-footnote">仅统计本项目已收录且未撤回的个人相关消息；同一消息的分片与修订版本只计一次。未采集到不代表没有发生讨论。
      {stats.messages.invalidSources > 0 && `另有 ${stats.messages.invalidSources} 条来源缺少完整消息标识，未计入。`}</p>
    {state.userGroups.queryTotal > 0 && <p className="cm-stat-footnote">采集范围：{state.userGroups.querySynced} / {state.userGroups.queryTotal} 组检索已完成，{state.userGroups.queryFailed} 组待重试，{state.userGroups.blocked} 个群存在已知接口限制。</p>}
    <div className="cm-stat-grid cm-stat-bottom">
      <section className="cm-stat-panel" aria-label="记忆当前状态"><h3>记忆当前状态</h3><p className="cm-stat-footnote">当前快照，包含此前积累</p>
        <dl className="cm-stat-memory">
          <div><dt>可用资料片段</dt><dd>{stats.memory.sources}</dd></div><div><dt>待整理片段</dt><dd>{stats.memory.pendingSources}</dd></div>
          <div><dt>已确认记忆</dt><dd>{stats.memory.confirmed}</dd></div><div><dt>待确认记忆</dt><dd>{stats.memory.candidates}</dd></div>
          <div><dt>活跃待办记忆</dt><dd>{stats.memory.todos}</dd></div>
        </dl>
      </section>
      <section className="cm-stat-panel" aria-label="智能体任务与耗时"><div className="cm-stat-panel-heading"><h3>智能体任务与耗时</h3><span>最近 24 小时提交</span></div>
        <p className="cm-stat-agent-counts">完成 {stats.agents.completed} · 失败 {stats.agents.failed} · 执行中 {stats.agents.starting + stats.agents.running} · 待核验 {stats.agents.unknown}</p>
        {!stats.agents.tasks.length ? <p className="cm-stat-empty">本项目最近 24 小时没有智能体任务。</p> : stats.agents.tasks.map(task =>
          <div className="cm-stat-task" key={task.id}><div><span title={task.task}>{task.task}</span><small>{STATE[task.state] ?? task.state}</small></div>
            <div className="cm-stat-task-time"><span className="cm-stat-track"><i className="cm-stat-task-fill" style={{ width: task.durationMs == null ? 0 : `${task.durationMs / taskMax * 100}%` }} /></span>
              <strong>{task.durationMs == null ? '未记录' : duration(task.durationMs)}</strong></div>
          </div>)}
        <p className="cm-stat-footnote">新任务记录提交至结果核验的总耗时，包含等待；历史任务不估算。模型、工具及重跑暂无独立计时。</p>
      </section>
    </div>
  </div>;
}
