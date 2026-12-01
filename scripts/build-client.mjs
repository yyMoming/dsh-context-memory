import { build } from 'esbuild';
import { mkdir, writeFile, rename } from 'node:fs/promises';

const result = await build({ entryPoints: ['src/client/index.tsx'], bundle: true, format: 'cjs',
  platform: 'browser', target: 'es2022', external: ['react'], write: false, minify: true,
  define: { 'process.env.NODE_ENV': '"production"' } });
const code = result.outputFiles[0].text;
const artifact = `window.__ModuleLoader__.load({id:"dsh-context-memory",factory:function(require){var module={exports:{}};var exports=module.exports;${code}\nreturn module.exports;}});\n`;
await mkdir('dist', { recursive: true });
await writeFile('dist/client.next.js', artifact);
await rename('dist/client.next.js', 'dist/client.js');
console.log(`Client bundle: ${Math.round(Buffer.byteLength(artifact) / 1024)} KiB`);
