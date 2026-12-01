import type { MemoryService } from './service.js';
import { localDate } from './types.js';

export function validateDreamTime(value: string): string {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new Error('dreamTime 必须为 HH:mm');
  return value;
}

export async function runDueDreams(service: MemoryService, time: string,
  now: Date, signal?: AbortSignal, onError: (projectId: string) => void = () => undefined,
  onComplete: (projectId: string) => void = () => undefined): Promise<void> {
  validateDreamTime(time);
  const currentTime = new Intl.DateTimeFormat('en-GB', { timeZone: service.timezone,
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
  if (currentTime < time) return;
  const date = localDate(now, service.timezone);
  for (const project of service.store.projects()) {
    signal?.throwIfAborted();
    if (service.store.hasDream(project.id, date, 'complete')) continue;
    if (service.store.syncStates(project.id).some(state => state.error)) {
      onError(project.id);
      continue;
    }
    try {
      const result = await service.dream(project.id, signal);
      if (result.complete && result.processed > 0) onComplete(project.id);
    }
    catch { onError(project.id); }
  }
}
