export const KINDS = ['fact', 'decision', 'todo', 'preference', 'note'] as const;
export type Kind = typeof KINDS[number];
export type Verification = 'candidate' | 'confirmed';
export type MemoryStatus = 'active' | 'archived' | 'superseded';

export interface Project {
  id: string;
  name: string;
  cwd: string | null;
  revision: number;
}

export interface Source {
  seq: number;
  id: string;
  projectId: string;
  origin: string;
  locator: string;
  actor: string;
  body: string;
  occurredAt: string;
  observedAt: string;
}

export interface Memory {
  id: string;
  projectId: string;
  kind: Kind;
  content: string;
  status: MemoryStatus;
  verification: Verification;
  sourceIds: string[];
  expiresAt: string | null;
  supersedesId: string | null;
  updatedAt: string;
}

export interface DreamProposal {
  summary: string;
  candidates: Array<{
    kind: Kind;
    content: string;
    sourceIds: string[];
    supersedesId?: string;
  }>;
}

export interface DreamInput {
  project: Project;
  sources: Source[];
  memories: Memory[];
}

export type Dreamer = (input: DreamInput, signal?: AbortSignal) => Promise<unknown>;

export function nonEmpty(value: unknown, label: string, max = 4000): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new Error(`${label} 必须为 1–${max} 字符的文本`);
  }
  return value.trim();
}

export function kindOf(value: unknown): Kind {
  if (!KINDS.includes(value as Kind)) throw new Error('无效的记忆类型');
  return value as Kind;
}

export function isoTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error('无效的时间');
  return date.toISOString();
}

export function localDate(now: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}
