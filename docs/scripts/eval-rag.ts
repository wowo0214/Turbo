import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadDocChunksFromDisk } from '../lib/doc-chunks';
import {
  createLexicalSearch,
  searchWithPipeline,
  type SearchMode,
} from '../lib/rag-pipeline';

interface EvalCase {
  id: string;
  category: 'exact' | 'semantic';
  query: string;
  expectedUrls: string[];
}

const docsRoot = resolve(import.meta.dirname, '..');
const rootEnv = resolve(docsRoot, '..', '.env.local');
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const contentDir = resolve(docsRoot, 'content/docs');
const datasetPath = resolve(import.meta.dirname, 'eval-dataset.json');
const dataset = JSON.parse(readFileSync(datasetPath, 'utf8')) as EvalCase[];

const chunks = loadDocChunksFromDisk(contentDir);
const lexicalSearch = createLexicalSearch(chunks);
const modes: SearchMode[] = ['lexical', 'vector', 'hybrid', 'hybrid-rerank'];

const TOP_K = 5;

function hitRank(returnedUrls: string[], expectedUrls: string[]): number | null {
  for (let i = 0; i < returnedUrls.length; i++) {
    if (expectedUrls.includes(returnedUrls[i])) {
      return i + 1;
    }
  }
  return null;
}

interface ModeStats {
  mode: SearchMode;
  recall1: number;
  recall3: number;
  recall5: number;
  mrr: number;
  avgMs: number;
  failures: string[];
}

async function evaluateMode(mode: SearchMode): Promise<ModeStats> {
  let hits1 = 0;
  let hits3 = 0;
  let hits5 = 0;
  let mrrSum = 0;
  let totalMs = 0;
  const failures: string[] = [];

  for (const item of dataset) {
    const start = performance.now();
    const results = await searchWithPipeline(
      item.query,
      TOP_K,
      true,
      lexicalSearch,
      mode,
    );
    totalMs += performance.now() - start;

    const urls = results.map((r) => r.url);
    const rank = hitRank(urls, item.expectedUrls);
    if (rank !== null) {
      if (rank <= 1) hits1++;
      if (rank <= 3) hits3++;
      if (rank <= 5) hits5++;
      mrrSum += 1 / rank;
    } else {
      failures.push(`${item.id} -> got [${urls.slice(0, 2).join(', ')}]`);
    }
  }

  const n = dataset.length;
  return {
    mode,
    recall1: hits1 / n,
    recall3: hits3 / n,
    recall5: hits5 / n,
    mrr: mrrSum / n,
    avgMs: totalMs / n,
    failures,
  };
}

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

console.log(`Evaluating ${dataset.length} queries across ${modes.length} modes...\n`);
const allStats: ModeStats[] = [];
for (const mode of modes) {
  allStats.push(await evaluateMode(mode));
}

console.log('| Mode | Recall@1 | Recall@3 | Recall@5 | MRR | Avg Latency |');
console.log('| --- | ---: | ---: | ---: | ---: | ---: |');
for (const s of allStats) {
  console.log(
    `| ${s.mode} | ${pct(s.recall1)} | ${pct(s.recall3)} | ${pct(s.recall5)} | ${s.mrr.toFixed(3)} | ${s.avgMs.toFixed(0)} ms |`,
  );
}

console.log('\nMisses at @5:');
for (const s of allStats) {
  console.log(`- ${s.mode} (${s.failures.length} misses): ${s.failures.join('; ') || 'none'}`);
}
