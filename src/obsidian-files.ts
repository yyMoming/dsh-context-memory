import { lstatSync, mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync, readdirSync, realpathSync } from 'node:fs';
import { resolve, join, relative, sep, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

const MAX_BYTES = 128 * 1024;
export class VaultFiles {
  readonly root: string;
  constructor(root: string) {
    this.root = resolve(root);
    if (realpathSync(this.root) !== this.root || !lstatSync(this.root).isDirectory()) throw new Error('Vault 必须是现有真实目录，不能使用符号链接');
  }
  path(path: string, createParents = false): string {
    const target = resolve(this.root, path);
    const rel = relative(this.root, target);
    if (!rel || rel.startsWith(`..${sep}`) || rel === '..') throw new Error('路径超出 Vault');
    let current = this.root;
    if (realpathSync(current) !== current) throw new Error('Vault 路径已变化');
    const parts = rel.split(sep);
    for (let i = 0; i < parts.length; i++) {
      current = join(current, parts[i]!);
      try {
        const stat = lstatSync(current);
        if (stat.isSymbolicLink() || (i < parts.length - 1 && !stat.isDirectory())) throw new Error('Vault 路径包含链接或非目录');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        if (createParents && i < parts.length - 1) mkdirSync(current, { mode: 0o700 });
      }
    }
    return target;
  }
  read(path: string): string | null {
    const target = this.path(path);
    try {
      const stat = lstatSync(target);
      if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error('笔记须为不超过 128 KiB 的普通文件');
      return readFileSync(target, 'utf8');
    } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
  }
  write(path: string, body: string, expected: string | null) {
    const target = this.path(path, true);
    if (this.read(path) !== expected) throw new Error('笔记已被其他程序修改');
    const temporary = join(dirname(target), `.memory-${randomUUID()}.tmp`);
    writeFileSync(temporary, body, { flag: 'wx', mode: 0o600 });
    try {
      if (this.read(path) !== expected) throw new Error('笔记已被其他程序修改');
      renameSync(temporary, target);
    } finally { try { unlinkSync(temporary); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; } }
  }
  artifacts(projectId: string): string[] {
    const base = `Agent产物/${projectId}`;
    const folder = this.path(`${base}/.keep`, true);
    const result: string[] = [];
    for (const entry of readdirSync(dirname(folder), { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw new Error('产物目录不能包含符号链接');
      if (!entry.isDirectory()) continue;
      const directory = `${base}/${entry.name}`;
      for (const file of readdirSync(this.path(directory), { withFileTypes: true })) {
        if (file.isSymbolicLink()) throw new Error('产物不能使用符号链接');
        if (file.isFile() && file.name.endsWith('.md')) result.push(`${directory}/${file.name}`);
        if (result.length > 5000) throw new Error('单项目产物超过 5000 个，请整理目录');
      }
    }
    return result.sort();
  }
}
export function note(properties: Record<string, unknown>, body: string): string {
  return `---\n${Object.entries(properties).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n')}\n---\n\n${body}\n`;
}
export function parseNote(text: string): { properties: Record<string, unknown>; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text);
  if (!match) throw new Error('产物缺少 frontmatter');
  const properties: Record<string, unknown> = Object.create(null);
  for (const line of match[1]!.split(/\r?\n/)) {
    const pair = /^([a-z_]+): (.+)$/.exec(line);
    if (!pair || Object.hasOwn(properties, pair[1]!)) throw new Error('属性须使用每行 key: JSON值，且不能重复');
    properties[pair[1]!] = JSON.parse(pair[2]!);
  }
  return { properties, body: match[2]!.trim() };
}
