import { embedMany, rerank } from 'ai';

const DEFAULT_CHAT_MODEL = 'meta/muse-ember-1.1';
const DEFAULT_CHAT_FALLBACK_MODEL = 'deepseek/deepseek-v4.1-flash-1214';
const DEFAULT_DECISION_MODEL = 'perplexity/pplx-decider-v1.3';
const DEFAULT_EMBED_MODEL = 'cohere/embed-v5.0-pro';
const DEFAULT_RERANK_MODEL = 'cohere/rerank-v5-pro';
const EMBED_BATCH_SIZE = 32;
const ATTEMPT_TIMEOUT_MS = 10_000;
const MAX_ATTEMPTS = 3;

async function withPerAttemptTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  maxAttempts = MAX_ATTEMPTS,
  timeoutMs = ATTEMPT_TIMEOUT_MS,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn(AbortSignal.timeout(timeoutMs));
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 300 * attempt));
      }
    }
  }
  throw lastError;
}

export interface AiModelsConfig {
  chatModel: string;
  chatFallbackModel: string;
  decisionModel: string;
  embedModel: string;
  rerankModel: string;
}

export function getAiModelsConfig(): AiModelsConfig {
  return {
    chatModel: process.env.DOCS_CHAT_MODEL?.trim() || DEFAULT_CHAT_MODEL,
    chatFallbackModel:
      process.env.DOCS_CHAT_FALLBACK_MODEL?.trim() ||
      DEFAULT_CHAT_FALLBACK_MODEL,
    decisionModel:
      process.env.DOCS_DECISION_MODEL?.trim() || DEFAULT_DECISION_MODEL,
    embedModel: process.env.DOCS_EMBEDDING_MODEL?.trim() || DEFAULT_EMBED_MODEL,
    rerankModel: process.env.DOCS_RERANK_MODEL?.trim() || DEFAULT_RERANK_MODEL,
  };
}

export async function embedTexts(
  texts: string[],
  inputType: 'passage' | 'query',
): Promise<number[][]> {
  if (texts.length === 0) return [];
  const { embedModel } = getAiModelsConfig();
  const providerOptions = embedModel.startsWith('cohere/')
    ? {
        cohere: {
          inputType: inputType === 'query' ? 'search_query' : 'search_document',
        },
      }
    : undefined;

  const vectors: number[][] = [];
  for (let start = 0; start < texts.length; start += EMBED_BATCH_SIZE) {
    const batch = texts.slice(start, start + EMBED_BATCH_SIZE);
    const { embeddings } = await withPerAttemptTimeout((abortSignal) =>
      embedMany({
        model: embedModel,
        values: batch,
        maxRetries: 0,
        abortSignal,
        ...(providerOptions ? { providerOptions } : {}),
      }),
    );
    vectors.push(...embeddings);
  }
  return vectors;
}

export async function embedPassagesWithFallback(
  texts: string[],
): Promise<Array<number[] | null>> {
  const results: Array<number[] | null> = [];
  for (let start = 0; start < texts.length; start += EMBED_BATCH_SIZE) {
    const batch = texts.slice(start, start + EMBED_BATCH_SIZE);
    try {
      const vectors = await embedTexts(batch, 'passage');
      results.push(...vectors);
    } catch {
      for (const item of batch) {
        try {
          const [vector] = await embedTexts([item], 'passage');
          results.push(vector ?? null);
        } catch {
          results.push(null);
        }
      }
    }
  }
  return results;
}

export async function rerankPassages(
  query: string,
  passages: string[],
  topN: number,
): Promise<Array<{ index: number; score: number }>> {
  if (passages.length === 0 || topN <= 0) return [];
  const { rerankModel } = getAiModelsConfig();

  const { ranking } = await withPerAttemptTimeout((abortSignal) =>
    rerank({
      model: rerankModel,
      query,
      documents: passages,
      topN,
      maxRetries: 0,
      abortSignal,
    }),
  );

  return ranking.map((item) => ({
    index: item.originalIndex,
    score: item.score,
  }));
}
