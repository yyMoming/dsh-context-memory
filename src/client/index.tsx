import * as React from 'react';
import { MemoryApp } from './MemoryApp.js';
import { styles } from './styles.js';
import { UI_REMOTE } from '../ui-contract.js';
import type { MemoryRemote } from '../ui-contract.js';

interface ClientContext {
  remote: { $mount(contribution: typeof UI_REMOTE): Promise<() => void> };
  get(name: string): unknown;
  effect(factory: () => void | (() => void), label?: string): unknown;
  slots: {
    inject(name: string, factory: () => (() => void)): unknown;
    register<Props extends object>(entry: { name: string; key?: string; id?: string; order?: number;
      label?: () => string; inject?: () => Props }, component: React.ComponentType<Props>): () => void;
  };
}

export const inject = ['remote', 'slots'];
export const name = 'context-memory-ui';

export async function apply(ctx: ClientContext): Promise<void> {
  const unmount = await ctx.remote.$mount(UI_REMOTE);
  ctx.effect(() => unmount, 'context-memory: remote methods');
  const api = ctx.get('remote.contextMemory') as MemoryRemote | undefined;
  if (!api) throw new Error('记忆中心没有连接到宿主');
  ctx.effect(() => {
    const element = document.createElement('style');
    element.dataset.contextMemory = 'styles';
    element.textContent = styles;
    document.head.append(element);
    return () => element.remove();
  });
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: 'context-memory', inject: () => ({ api }),
  }, MemoryApp));
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: 'context-memory', order: 12, label: () => '记忆中心',
  }, MemoryIcon));
}

function MemoryIcon({ size = 20 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" aria-hidden="true">
    <path d="M5 4.5h11a2 2 0 0 1 2 2V20H6a2 2 0 0 1-2-2V5.5a2 2 0 0 1 2-2" />
    <path d="M4 16.5h14M8 7.5h5M8 10.5h7M20 3v5M17.5 5.5h5" />
  </svg>;
}
