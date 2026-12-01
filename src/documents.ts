import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { homedir } from 'node:os';
import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { MemoryService } from './service.js';
import { digest, chunks } from './text-index.js';
import { request as httpsRequest } from 'node:https';
import { request as httpRequest } from 'node:http';
import { lookup } from 'node:dns/promises';
import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import { transcribeLocal } from './local-speech.js';

const execute = promisify(execFile);
export class DocumentImporter {
  constructor(readonly memory: MemoryService) {}
  private capture(projectId: string, locator: string, text: string, origin: string) {
    if (!text.trim()) throw new Error('未解析到正文，请检查文件是否需要 OCR');
    if (Buffer.byteLength(text) > 8 * 1024 * 1024) throw new Error('提取正文超过 8 MiB');
    return this.memory.store.atomic(() => ({ imported: chunks(text, 8000, 0).map((content, index) => this.memory.capture({
      projectId, content, sourceId: `document:${digest(`${projectId}:${locator}:${text}`)}:${index}`,
      actor: 'owner-import', origin, locator: `${locator}#part=${index}`,
    })).length }));
  }
  async file(projectId: string, path: string, language: 'chinese' | 'english' = 'chinese') {
    const absolute = await realpath(path);
    if ((await stat(absolute)).size > 32 * 1024 * 1024) throw new Error('附件超过 32 MiB');
    const extension = extname(absolute).toLowerCase();
    let text: string;
    if (extension === '.pdf') text = (await execute('pdftotext', ['-layout', absolute, '-'], { timeout: 30000, maxBuffer: 8 * 1024 * 1024 })).stdout;
    else if (['.png','.jpg','.jpeg','.webp','.tiff'].includes(extension)) {
      // Explicit local prerequisite, never fall back to a remote vision service.
      const data = join(homedir(), '.dsh/context-memory/models/tessdata');
      const parameters = existsSync(join(data, 'chi_sim.traineddata')) ? ['--tessdata-dir', data] : [];
      text = (await execute('tesseract', [absolute, 'stdout', ...parameters, '-l', 'chi_sim+eng'], { timeout: 60000, maxBuffer: 8 * 1024 * 1024 })).stdout;
    } else if (['.txt','.md','.markdown','.org','.csv','.json'].includes(extension)) text = await readFile(absolute, 'utf8');
    else if (['.mp3','.wav','.m4a','.ogg','.mp4','.webm'].includes(extension)) text = await transcribeLocal(absolute, language);
    else throw new Error('支持文本、Markdown、PDF、图片和 5 分钟以内的音视频');
    const isImage = ['.png','.jpg','.jpeg','.webp','.tiff'].includes(extension);
    const isMedia = ['.mp3','.wav','.m4a','.ogg','.mp4','.webm'].includes(extension);
    const annotated = isImage ? `[本地 OCR 识别文本，可能存在识别错误]\n${text}` : isMedia ? `[本地语音转写，可能存在识别错误]\n${text}` : text;
    if (!text.trim()) throw new Error('未识别到正文，不创建空白资料');
    return this.capture(projectId, absolute, annotated, isImage ? 'image-ocr' : isMedia ? 'audio-transcript' : extension === '.pdf' ? 'pdf' : 'document');
  }
  async url(projectId: string, url: string) {
    const result = await publicPage(new URL(url));
    const { document } = parseHTML(result);
    const article = new Readability(document as unknown as Document).parse();
    if (!article?.textContent) throw new Error('网页没有可提取正文');
    return this.capture(projectId, url, `${article.title}\n${article.textContent}`, 'web-page');
  }
}

/** Pin the validated public IPv4 for the request; validate every redirect to prevent DNS rebinding/SSRF. */
async function publicPage(url: URL, redirects = 0): Promise<string> {
  if (!['http:','https:'].includes(url.protocol) || url.username || url.password || url.port || redirects > 3) throw new Error('只支持标准端口的公开 HTTP(S) 网页');
  const addresses = await lookup(url.hostname, { all: true, family: 4 });
  if (!addresses.length || addresses.some(entry => !publicV4(entry.address))) throw new Error('不允许访问本机、内网或保留地址');
  return new Promise((resolve, reject) => {
    const run = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const request = run(url, { lookup: (_hostname, _options, callback) => callback(null, addresses[0]!.address, 4),
      headers: { accept: 'text/html,text/plain' }, timeout: 15000 }, response => {
      if ([301,302,303,307,308].includes(response.statusCode ?? 0) && response.headers.location) {
        response.resume(); void publicPage(new URL(response.headers.location, url), redirects + 1).then(resolve, reject); return;
      }
      if (response.statusCode !== 200 || !/text\/(html|plain)/.test(response.headers['content-type'] ?? '')) {
        response.resume(); reject(new Error('网页不可读或不是文本')); return;
      }
      const buffers: Buffer[] = []; let size = 0;
      response.on('data', (buffer: Buffer) => { size += buffer.length; if (size > 2 * 1024 * 1024) request.destroy(new Error('网页超过 2 MiB')); else buffers.push(buffer); });
      response.on('end', () => resolve(Buffer.concat(buffers).toString('utf8'))); response.on('error', reject);
    });
    request.on('timeout', () => request.destroy(new Error('网页读取超时'))); request.on('error', reject); request.end();
  });
}
function publicV4(address: string) {
  const [a = 0,b = 0] = address.split('.').map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && [0,168].includes(b)) ||
    (a === 100 && b >= 64 && b <= 127) || (a === 198 && [18,19,51].includes(b)) || (a === 203 && b === 0));
}
