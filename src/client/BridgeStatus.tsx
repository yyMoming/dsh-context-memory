import * as React from 'react';
import type { UiState } from '../ui-contract.js';

const probeLabels = {
  pending: '等待探测', online: '探测正常', unavailable: '未能核验',
  stale: '探测已过期', unconfigured: '项目未配置 Bot',
};

export function BridgeStatus({ state }: { state: UiState }) {
  const bridge = state.botmux;
  const format = (iso: string) => new Date(iso).toLocaleString('zh-CN', {
    timeZone: state.settings.timezone, hour12: false,
  });
  const time = (iso: string | null) => iso
    ? <time dateTime={iso} title={state.settings.timezone}>{format(iso)}</time>
    : '暂无记录';
  const local = !bridge.enabled ? '未启用' : bridge.bridgeError ? '异常'
    : bridge.bridgeOnline ? '可连接' : '等待探测';
  return <section aria-label="桥接状态" className="cmemory-rail-card">
    <h2>桥接状态</h2>
    <dl>
      <dt>本机桥接</dt><dd title={bridge.bridgeError ?? undefined}>{local}</dd>
      <dt>botmux daemon</dt><dd title={bridge.checkedAt ? '上次探测 ' + format(bridge.checkedAt) : undefined}>
        {bridge.enabled ? probeLabels[bridge.daemonStatus] : '未启用'}</dd>
      <dt>最近收到消息</dt><dd>{time(bridge.lastReceivedAt)}</dd>
      <dt>最近成功入库</dt><dd>{time(bridge.lastStoredAt)}</dd>
    </dl>
    <p className="cmemory-muted">收信按本项目已绑定对话的用户消息事件计时。入库按已保存的 Bot 资料计时。</p>
  </section>;
}
