import { readFile, writeFile, copyFile, chmod, access } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const appId = process.argv[2];
if (!appId || !/^cli_[a-zA-Z0-9]+$/.test(appId)) throw new Error('用法：node scripts/configure-botmux.mjs <专用Bot的AppID>');
const home = homedir(); const root = resolve(import.meta.dirname, '..');
const botmux = join(home, '.botmux/bin/botmux'); const exec = promisify(execFile);
const registry = JSON.parse(await readFile(join(home, '.botmux/plugins-registry.json'), 'utf8'));
if (!registry.plugins?.['context-memory']?.contributions?.commands) {
  throw new Error('当前 botmux 未注册飞书插件指令。请升级到支持 commands 的版本，重新安装本地插件后重试。');
}
const botsPath = join(home, '.botmux/bots.json');
const bots = JSON.parse(await readFile(botsPath, 'utf8'));
const matching = bots.filter(bot => bot.larkAppId === appId);
if (matching.length !== 1) throw new Error('目标 AppID 必须唯一匹配已创建的专用 Bot');
const target = matching[0];
if (target.readIsolation || target.apiOnly) throw new Error('当前 Bot 模式不支持 TurnResult，未修改配置');
const dataDir = process.env.SESSION_DATA_DIR || (await readFile(join(home, '.botmux/.data-dir'), 'utf8')).trim();
const hooksPath = join(dataDir, 'hooks.json');
let original = [];
try { original = JSON.parse(await readFile(hooksPath, 'utf8')); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
if (!Array.isArray(original)) throw new Error('已有 hooks.json 不是数组，未修改配置');
const hookPath = join(root, 'dist/botmux/hook.mjs'); await access(hookPath);
const command = `${JSON.stringify(process.execPath)} ${JSON.stringify(hookPath)}`;
const events = ['prompt.submit', 'outbound.send', 'outbound.reply', 'turn.finished'];
const hooks = events.filter(event => !original.some(hook => hook.event === event && hook.command === command && hook.filter?.larkAppId === appId))
  .map(event => ({ event, command, mode: 'async', timeoutMs: 10000, filter: { larkAppId: appId }, redact: { fullContentEvents: [event] } }));
const stamp = Date.now();
await copyFile(botsPath, `${botsPath}.before-memory-${stamp}`); await chmod(`${botsPath}.before-memory-${stamp}`, 0o600);
try { await copyFile(hooksPath, `${hooksPath}.before-memory-${stamp}`); await chmod(`${hooksPath}.before-memory-${stamp}`, 0o600); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
await writeFile(botsPath, JSON.stringify(bots.map(bot => bot.larkAppId === appId
  ? { ...bot, turnResults: { ...bot.turnResults, enabled: true } } : bot), null, 2) + '\n', { mode: 0o600 });
await writeFile(hooksPath, JSON.stringify([...original, ...hooks], null, 2) + '\n', { mode: 0o600 });
await exec(botmux, ['plugin', 'enable', 'context-memory', '--bot', appId], { timeout: 30000 });
await exec(botmux, ['plugin', 'service', 'start', 'context-memory'], { timeout: 30000 });
console.log('仅为指定 Bot 启用了记忆指令、会话事件与最终答复采集；其他 Bot 配置及原有 hooks 保留。');
console.log('请重新加载该 Bot 的 daemon，然后在飞书对话发送 /memory bind toolbox。');
