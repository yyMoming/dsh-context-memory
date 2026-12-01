import { build } from 'esbuild';
import { mkdir, writeFile, cp } from 'node:fs/promises';
await mkdir('dist/service', { recursive: true });
await mkdir('dist/commands', { recursive: true });
await build({ entryPoints: ['src/botmux-server.ts'], outfile: 'dist/botmux/server.cjs', bundle: true,
  platform: 'node', target: 'node22', format: 'cjs' });
await build({ entryPoints: ['src/botmux-hook.ts'], outfile: 'dist/botmux/hook.mjs', bundle: true,
  platform: 'node', target: 'node22', format: 'esm' });
await mkdir('dist/mcp', { recursive: true });
await build({ entryPoints: ['src/botmux-mcp-stdio.ts'], outfile: 'dist/mcp/server.mjs', bundle: true,
  platform: 'node', target: 'node22', format: 'esm' });
await writeFile('dist/mcp/index.json', JSON.stringify({ transport: 'stdio',
  command: [process.execPath, './mcp/server.mjs'], env: {} }, null, 2));
await cp('skills', 'dist/skills', { recursive: true });
await writeFile('dist/service/index.js', `export default { mode: 'auto', port: 19846,
  pm2: { script: './botmux/server.cjs', autorestart: true },
  urls({ port }) { return { healthUrl: 'http://127.0.0.1:' + port + '/health' }; }
};\n`);
await writeFile('dist/commands/index.json', JSON.stringify({ schemaVersion: 1, endpoint: '/botmux/commands/v1',
  commands: [{ name: '/memory', description: '项目记忆、每日整理、证据洞察和智能体任务' }] }, null, 2));
console.log('Botmux adapter built');
