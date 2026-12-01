import { join } from 'node:path';
import { homedir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);
export const SPEECH_MODEL = 'Xenova/whisper-base';
export async function installSpeechModel() {
  const { pipeline } = await import('@huggingface/transformers');
  const model = await pipeline('automatic-speech-recognition', SPEECH_MODEL, { dtype: 'q8', device: 'cpu',
    cache_dir: join(homedir(), '.dsh/context-memory/models') });
  await model.dispose();
  return { model: SPEECH_MODEL, mode: 'local-cpu' };
}

export async function transcribeLocal(path: string, language: 'chinese' | 'english' = 'chinese'): Promise<string> {
  const probe = await execute('ffprobe', ['-v','error','-show_entries','format=duration','-of','default=noprint_wrappers=1:nokey=1', path], { timeout: 15000 });
  const duration = Number(probe.stdout.trim());
  if (!Number.isFinite(duration) || duration <= 0 || duration > 300) throw new Error('音视频需为 5 分钟以内的有效媒体，请先拆分长录音');
  const { stdout } = await execute('ffmpeg', ['-v','error','-i',path,'-f','f32le','-ac','1','-ar','16000','pipe:1'],
    { timeout: 60000, maxBuffer: 20 * 1024 * 1024, encoding: 'buffer' });
  const audio = Float32Array.from({ length: stdout.length / 4 }, (_, index) => stdout.readFloatLE(index * 4));
  if (!audio.some(value => Math.abs(value) > 0.01)) throw new Error('录音未检测到有效声音，不创建虚假转写');
  const { pipeline } = await import('@huggingface/transformers');
  const model = await pipeline('automatic-speech-recognition', SPEECH_MODEL, { dtype: 'q8', device: 'cpu', local_files_only: true,
    cache_dir: join(homedir(), '.dsh/context-memory/models') });
  try {
    const output = await model(audio, { chunk_length_s: 30, stride_length_s: 5, task: 'transcribe', language });
    return Array.isArray(output) ? output.map(item => item.text).join('\n') : output.text;
  } finally { await model.dispose(); }
}
