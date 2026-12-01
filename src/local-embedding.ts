import { join } from 'node:path';
import { homedir } from 'node:os';

export interface Embedder {
  readonly id: string;
  encode(texts: string[], kind: 'query' | 'passage'): Promise<number[][]>;
}
export const MODEL = 'Xenova/multilingual-e5-small';
const REVISION = '761b726dd34fb83930e26aab4e9ac3899aa1fa78';
export class LocalEmbedding implements Embedder {
  readonly id = `${MODEL}@${REVISION}:q8:mean:normalized:v1`;
  private ready?: Promise<(texts: string[]) => Promise<number[][]>>;
  constructor(private readonly download = false,
    private readonly cache = join(homedir(), '.dsh/context-memory/models')) {}

  private load() {
    return this.ready ??= (async () => {
      const { pipeline, env } = await import('@huggingface/transformers');
      env.cacheDir = this.cache;
      // Only the explicit installation command may fetch public weights. No inference API is used.
      const extractor = await pipeline('feature-extraction', MODEL, {
        dtype: 'q8', device: 'cpu', revision: REVISION, local_files_only: !this.download,
      });
      return async (texts: string[]) => {
        const output = await extractor(texts, { pooling: 'mean', normalize: true });
        return output.tolist() as number[][];
      };
    })().catch(error => { this.ready = undefined; throw error; });
  }

  async encode(texts: string[], kind: 'query' | 'passage'): Promise<number[][]> {
    const run = await this.load();
    return run(texts.map(text => `${kind}: ${text}`));
  }
}
