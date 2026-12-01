import { readFileSync, writeFileSync } from 'node:fs';
import { MemoryStore } from '../src/store.js';
import { MemoryService } from '../src/service.js';
import { Retrieval } from '../src/retrieval.js';
import { KnowledgeService } from '../src/knowledge.js';
import { LocalEmbedding } from '../src/local-embedding.js';
import { digest } from '../src/text-index.js';

type Cases = { documents: Array<{ id: string; body: string; queries: string[] }>;
  temporal: Array<{ id: string; body: string; from: string; to: string | null }>;
  temporalQueries: Array<{ query: string; asOf: string; expected: string }>;
  unanswerable: string[]; isolation: string[] };
const cases = JSON.parse(readFileSync(new URL('../eval/retrieval-cases.json', import.meta.url), 'utf8')) as Cases;
const store = new MemoryStore(':memory:');
const service = new MemoryService(store);
service.createProject('alpha'); service.createProject('beta'); service.createProject('empty');
const model = new LocalEmbedding();
const retrieval = new Retrieval(store, model);
const knowledge = new KnowledgeService(service, undefined, retrieval);
const ids = new Map<string, string>();
const reverse = new Map<string, string>();
const legacy = (query: string) => {
  const tokens = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [])];
  return store.memories('alpha').map(item => ({ item, score: tokens.filter(token => item.content.toLowerCase().includes(token)).length }))
    .filter(item => item.score > 0).toSorted((a,b) => b.score-a.score || b.item.updatedAt.localeCompare(a.item.updatedAt)).map(item => item.item.id);
};
try {
  for (const [index, document] of [...cases.documents, ...cases.temporal].entries()) {
    const item = service.record({ projectId: 'alpha', sourceId: document.id, content: document.body,
      origin: 'evaluation', actor: 'fixture', locator: `fixture:${document.id}`, occurredAt: `2026-01-${String(index + 1).padStart(2,'0')}T00:00:00Z` }, 'confirmed');
    ids.set(document.id, item.id); reverse.set(item.id, document.id);
  }
  for (const item of cases.temporal) {
    knowledge.annotate('alpha', ids.get(item.id)!, { validFrom: item.from, validTo: item.to });
    if (item.to) store.saveMemory({ ...store.memory(ids.get(item.id)!), status: 'superseded', updatedAt: item.to }, 'fixture-superseded');
  }
  for (const query of cases.isolation) service.record({ projectId: 'beta', content: query, origin: 'evaluation', actor: 'fixture', locator: query }, 'confirmed');
  const start = performance.now(); await retrieval.index('alpha');
  const indexingMs = performance.now() - start;
  const results: Array<{ query: string; category: string; expected?: string; legacyRank?: number; rank?: number; abstained?: boolean; elapsedMs?: number; top?: string[] }> = [];
  for (const document of cases.documents) for (const [variant, query] of document.queries.entries()) {
    const began = performance.now(); const hits = await retrieval.search('alpha', query, { limit: 10 });
    results.push({ query, category: ['exact','chinese-paraphrase','cross-language','detail'][variant]!, expected: document.id,
      legacyRank: legacy(query).indexOf(ids.get(document.id)!) + 1, rank: hits.findIndex(hit => hit.sourceIds.includes(document.id)) + 1,
      elapsedMs: performance.now() - began, top: hits.slice(0, 3).map(hit => reverse.get(hit.memoryId ?? '') ?? hit.id) });
  }
  for (const item of cases.temporalQueries) {
    const hits = await retrieval.search('alpha', item.query, { asOf: item.asOf, limit: 10 });
    results.push({ query: item.query, category: 'temporal', expected: item.expected,
      rank: hits.findIndex(hit => hit.sourceIds.includes(item.expected)) + 1, top: hits.slice(0,3).map(hit => reverse.get(hit.memoryId ?? '') ?? hit.id) });
  }
  for (const query of cases.unanswerable) {
    const answer = await knowledge.ask('alpha', query);
    results.push({ query, category: 'unanswerable', abstained: answer.abstained });
  }
  for (const query of cases.isolation) {
    const hits = await retrieval.search('empty', query);
    results.push({ query, category: 'isolation', abstained: hits.length === 0 });
  }
  const positives = results.filter(item => item.expected);
  const ordinary = positives.filter(item => item.category !== 'temporal');
  const rate = (rows: typeof results, accept: (row: typeof results[number]) => boolean) => rows.length ? rows.filter(accept).length / rows.length : 0;
  const summary = {
    generatedAt: new Date().toISOString(),
    datasetHash: digest(readFileSync(new URL('../eval/retrieval-cases.json', import.meta.url), 'utf8')),
    engineHash: digest(['retrieval.ts','retrieval-schema.ts','text-index.ts','local-embedding.ts','knowledge.ts','store.ts','service.ts']
      .map(file => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')).join('\n')),
    model: model.id, cases: results.length, indexingMs,
    legacyRecall5: rate(ordinary, item => Boolean(item.legacyRank && item.legacyRank <= 5)),
    hybridRecall5: rate(positives, item => Boolean(item.rank && item.rank <= 5)),
    hybridOrdinaryRecall5: rate(ordinary, item => Boolean(item.rank && item.rank <= 5)),
    temporalRecall5: rate(positives.filter(item => item.category === 'temporal'), item => Boolean(item.rank && item.rank <= 5)),
    hybridMrr10: positives.reduce((total,item) => total + (item.rank ? 1 / item.rank : 0), 0) / positives.length,
    evidenceOnlySafeRate: rate(results.filter(item => item.category === 'unanswerable'), item => Boolean(item.abstained)),
    generatedAnswerAbstentionRate: null,
    isolationPassRate: rate(results.filter(item => item.category === 'isolation'), item => Boolean(item.abstained)),
    warmP95Ms: ordinary.map(item => item.elapsedMs!).sort((a,b) => a-b)[Math.ceil(ordinary.length * .95) - 1],
    limitations: ['合成诊断集，不能代表生产效果','未配置生成模型，未评估回答正确性和生成式拒答率','evidenceOnlySafeRate 仅说明未生成无依据结论，不代表已具备回答能力','未覆盖大规模数据性能','阈值尚未在独立开发集上校准'],
  };
  writeFileSync(new URL('../eval/latest-results.json', import.meta.url), JSON.stringify({ summary, results }, null, 2));
  console.log(JSON.stringify(summary, null, 2));
  if (process.argv.includes('--gate') && (summary.hybridRecall5 < .9 || summary.isolationPassRate !== 1 || summary.evidenceOnlySafeRate !== 1)) process.exitCode = 1;
} finally { store.close(); }
