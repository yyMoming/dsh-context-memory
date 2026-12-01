import * as React from 'react';
import type { UiState } from '../ui-contract.js';

const paths = {
  memories: 'M5 4h12a2 2 0 0 1 2 2v14H6a3 3 0 0 1 0-6h13M5 4v10M9 8h6',
  tasks: 'm4 7 2 2 4-4m-6 12 2 2 4-4M13 7h7m-7 10h7',
  knowledge: 'M20 11a8 8 0 0 1-8 8H5l-3 3V11a9 9 0 0 1 18 0ZM8 8h6m-6 4h4',
  dreams: 'M20 14A8 8 0 0 1 10 4a8 8 0 1 0 10 10ZM18 3v4m-2-2h4',
  insights: 'M4 19V5m0 14h16M8 15v-4m5 4V7m5 8v-6',
  agents: 'M12 3v3m-5 0h10a3 3 0 0 1 3 3v9H4V9a3 3 0 0 1 3-3ZM8 11v2m8-2v2m-7 5v3m6-3v3M1 10v4m22-4v4',
  connection: 'm9 15 6-6m-7 4-2 2a4 4 0 0 0 6 6l3-3m-6-12 3-3a4 4 0 0 1 6 6l-2 2',
  refresh: 'M20 7v5h-5M4 17v-5h5m-4-4a8 8 0 0 1 13-3l2 3M4 16l2 3a8 8 0 0 0 13-3',
  plus: 'M12 5v14M5 12h14',
  search: 'M16 16l5 5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z',
  folder: 'M3 7V5h6l2 3h10v12H3V7Z',
  arrow: 'M5 12h14m-5-5 5 5-5 5',
  check: 'm5 12 4 4L19 6',
  source: 'M8 3H4v18h16V7l-4-4H8Zm7 0v5h5M8 12h8m-8 4h6',
} as const;

export function Icon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}

export function MemoryOverview({ state, onReview, onDream }: { state: UiState; onReview: () => void; onDream: () => void }) {
  return <section className="cmemory-overview" aria-label="项目记忆概览">
    <div className="cmemory-overview-intro"><span className="cmemory-overview-symbol"><Icon name="memories" size={24} /></span>
      <div><h2>每一次工作，都有迹可循</h2><p>对话与资料保留原文，重要的事沉淀为记忆。</p></div></div>
    <dl className="cmemory-overview-stats">
      <div><dt>活跃记忆</dt><dd>{state.counts.active.toLocaleString()}</dd></div>
      <div><dt>原始资料</dt><dd>{state.counts.sources.toLocaleString()}</dd></div>
    </dl>
    <div className="cmemory-overview-queue">
      <button onClick={onReview}><span><i className="cmemory-dot cmemory-dot-amber" />待确认记忆</span><strong>{state.counts.candidates}</strong><Icon name="arrow" size={15} /></button>
      <button onClick={onDream}><span><Icon name="dreams" size={14} />待整理资料</span><strong>{state.counts.pending}</strong><Icon name="arrow" size={15} /></button>
    </div>
  </section>;
}

export function DreamingFlow({ state }: { state: UiState }) {
  const steps = [
    { icon: 'source', title: '收录原始资料', detail: '对话、文件与工作记录', value: state.counts.sources },
    { icon: 'dreams', title: '整理候选记忆', detail: state.dreamRunning ? '正在整理新资料' : '提取结论，核对冲突', value: state.counts.candidates },
    { icon: 'check', title: '确认后复用', detail: '供后续任务检索与接续', value: state.statistics.memory.confirmed },
  ] as const;
  return <ol className="cmemory-dream-flow" aria-label="记忆整理流程">
    {steps.map(step => <li key={step.icon}><span className="cmemory-flow-icon"><Icon name={step.icon} size={20} /></span>
      <div><strong>{step.title}</strong><small>{step.detail}</small></div><span className="cmemory-flow-value">{step.value}<small>条</small></span></li>)}
  </ol>;
}
