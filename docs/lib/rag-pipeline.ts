import { rerankPassages } from './ai-models';
import { searchQdrant, type SearchSection } from './qdrant';
import type { DocChunk } from './doc-chunks';

export type SearchMode = 'lexical' | 'vector' | 'hybrid' | 'hybrid-rerank';

const RRF_K = 60;
const BM25_K1 = 1.5;
const BM25_B = 0.75;
const MAX_CONTENT_CHARS = 1600;
const MAX_RERANK_PASSAGE_CHARS = 1200;
const MIN_RERANK_SCORE = 0.2;

const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
const stopWords = new Set(
  '的 了 是 我 从 里 在 和 怎么 如何 一个 我们 可以 请问 吗 就 什么'.split(' '),
);

function tokenize(text: string): string[] {
  return Array.from(segmenter.segment(text.toLowerCase()))
    .filter((word) => word.isWordLike && !stopWords.has(word.segment))
    .map((word) => word.segment);
}

export type LexicalSearcher = (
  query: string,
  limit: number,
  linkOnly: boolean,
) => SearchSection[];

interface Bm25Index {
  items: DocChunk[];
  docLengths: number[];
  avgDocLength: number;
  postings: Map<string, Array<{ docIdx: number; tf: number }>>;
}

export function createLexicalSearch(chunks: DocChunk[]): LexicalSearcher {
  const byScope = new Map<boolean, Bm25Index>();

  function getIndex(linkOnly: boolean): Bm25Index {
    let cached = byScope.get(linkOnly);
    if (cached) return cached;

    const items: DocChunk[] = [];
    const docLengths: number[] = [];
    const postings = new Map<string, Array<{ docIdx: number; tf: number }>>();
    let totalTokens = 0;

    for (const chunk of chunks) {
      if (linkOnly && chunk.scope !== 'link') continue;
      const docIdx = items.length;
      items.push(chunk);

      const tokens = tokenize([chunk.title, chunk.heading, chunk.content].join(' '));
      docLengths.push(tokens.length);
      totalTokens += tokens.length;

      const termFreqs = new Map<string, number>();
      for (const token of tokens) {
        termFreqs.set(token, (termFreqs.get(token) ?? 0) + 1);
      }

      for (const [term, tf] of termFreqs) {
        let list = postings.get(term);
        if (!list) {
          list = [];
          postings.set(term, list);
        }
        list.push({ docIdx, tf });
      }
    }

    const avgDocLength = items.length > 0 ? totalTokens / items.length : 1;
    cached = {
      items,
      docLengths,
      avgDocLength: avgDocLength > 0 ? avgDocLength : 1,
      postings,
    };
    byScope.set(linkOnly, cached);
    return cached;
  }

  return (query: string, limit: number, linkOnly: boolean): SearchSection[] => {
    const { items, docLengths, avgDocLength, postings } = getIndex(linkOnly);
    if (!query.trim() || items.length === 0 || limit <= 0) return [];

    const queryTerms = new Set(tokenize(query));
    if (queryTerms.size === 0) return [];

    const docCount = items.length;
    const scores = new Map<number, number>();

    for (const term of queryTerms) {
      const list = postings.get(term);
      if (!list) continue;

      const df = list.length;
      const idf = Math.log(1 + (docCount - df + 0.5) / (df + 0.5));

      for (const { docIdx, tf } of list) {
        const docLen = docLengths[docIdx];
        const norm = 1 - BM25_B + BM25_B * (docLen / avgDocLength);
        const tfScore = (tf * (BM25_K1 + 1)) / (tf + BM25_K1 * norm);
        scores.set(docIdx, (scores.get(docIdx) ?? 0) + idf * tfScore);
      }
    }

    const rankedDocIndices = [...scores.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([docIdx]) => docIdx);

    const results = new Map<string, SearchSection>();
    for (const docIdx of rankedDocIndices) {
      const item = items[docIdx];
      if (!item || results.has(item.url)) continue;
      results.set(item.url, {
        title: item.title,
        heading: item.heading,
        url: item.url,
        content: item.content,
      });
      if (results.size >= limit) break;
    }
    return [...results.values()];
  };
}

function fuseRrf(
  lists: SearchSection[][],
  limit: number,
): SearchSection[] {
  const scores = new Map<string, number>();
  const byUrl = new Map<string, SearchSection>();

  for (const list of lists) {
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!byUrl.has(item.url)) byUrl.set(item.url, item);
      scores.set(item.url, (scores.get(item.url) ?? 0) + 1 / (RRF_K + i + 1));
    }
  }

  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([url]) => byUrl.get(url)!);
}

function truncateSections(sections: SearchSection[]): SearchSection[] {
  return sections.map((section) => ({
    ...section,
    content: section.content.slice(0, MAX_CONTENT_CHARS),
  }));
}

export async function searchWithPipeline(
  query: string,
  limit: number,
  linkOnly: boolean,
  lexicalSearch: LexicalSearcher,
  mode: SearchMode = 'hybrid-rerank',
): Promise<SearchSection[]> {
  if (!query.trim() || limit <= 0) return [];

  if (mode === 'lexical') {
    return truncateSections(lexicalSearch(query, limit, linkOnly));
  }

  if (mode === 'vector') {
    return truncateSections(await searchQdrant(query, limit, linkOnly));
  }

  const candidateLimit = Math.max(limit * 4, 20);
  const [lexicalHits, vectorHits] = await Promise.all([
    Promise.resolve(lexicalSearch(query, candidateLimit, linkOnly)),
    searchQdrant(query, candidateLimit, linkOnly).catch((err: unknown) => {
      console.warn('[rag] qdrant search failed, falling back to lexical:', err);
      return [] as SearchSection[];
    }),
  ]);

  const rerankPoolSize = Math.max(limit * 3, 12);
  const fused = fuseRrf(
    [lexicalHits, vectorHits],
    mode === 'hybrid-rerank' ? rerankPoolSize : limit,
  );

  if (mode === 'hybrid-rerank' && fused.length > 0) {
    try {
      const passages = fused.map((c) =>
        `${c.title} ${c.heading}\n${c.content.slice(0, MAX_RERANK_PASSAGE_CHARS)}`,
      );
      const ranked = await rerankPassages(query, passages, limit);
      if (ranked.length > 0) {
        return truncateSections(
          ranked
            .filter((r) => r.score >= MIN_RERANK_SCORE)
            .map((r) => fused[r.index])
            .filter((item): item is SearchSection => Boolean(item)),
        );
      }
    } catch (err) {
      console.warn('[rag] rerank failed, falling back to RRF order:', err);
    }
  }

  return truncateSections(fused.slice(0, limit));
}

export type { SearchSection };
