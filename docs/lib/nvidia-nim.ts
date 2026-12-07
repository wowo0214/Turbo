const EMBED_ENDPOINT = 'https://integrate.api.nvidia.com/v1/embeddings';
const RERANK_BASE_URL = 'https://ai.api.nvidia.com/v1/retrieval';
const DEFAULT_EMBED_MODEL = 'nvidia/nemotron-3.5-embed-1b';
const DEFAULT_RERANK_MODEL = 'nvidia/nemotron-3.5-rerank-1b';
const EMBED_BATCH_SIZE = 16;
const REQUEST_TIMEOUT_MS = 15_000;

export interface NvidiaConfig {
  apiKey: string | undefined;
  embedModel: string;
  rerankModel: string;
}

export function getNvidiaConfig(): NvidiaConfig {
  return {
    apiKey: process.env.NVIDIA_API_KEY?.trim() || undefined,
    embedModel: process.env.DOCS_EMBEDDING_MODEL?.trim() || DEFAULT_EMBED_MODEL,
    rerankModel: process.env.DOCS_RERANK_MODEL?.trim() || DEFAULT_RERANK_MODEL,
  };
}

interface EmbedResponse {
  data?: Array<{ index: number; embedding: number[] }>;
}

export async function embedTexts(
  texts: string[],
  inputType: 'passage' | 'query',
): Promise<number[][]> {
  if (texts.length === 0) return [];
  const { apiKey, embedModel } = getNvidiaConfig();
  if (!apiKey) {
    throw new Error('NVIDIA_API_KEY is required for embeddings');
  }

  const vectors: number[][] = [];
  for (let start = 0; start < texts.length; start += EMBED_BATCH_SIZE) {
    const batch = texts.slice(start, start + EMBED_BATCH_SIZE);
    const res = await fetch(EMBED_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: embedModel,
        input: batch,
        input_type: inputType,
        encoding_format: 'float',
        truncate: 'END',
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(
        `NVIDIA embed failed (${res.status}): ${detail.slice(0, 200)}`,
      );
    }

    const payload = (await res.json()) as EmbedResponse;
    const sorted = [...(payload.data ?? [])].sort((a, b) => a.index - b.index);
    if (sorted.length !== batch.length) {
      throw new Error(
        `NVIDIA embed count mismatch: expected ${batch.length}, got ${sorted.length}`,
      );
    }
    for (const item of sorted) {
      vectors.push(item.embedding);
    }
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
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!message.includes('(422)')) throw err;
      for (const item of batch) {
        try {
          const [vector] = await embedTexts([item], 'passage');
          results.push(vector ?? null);
        } catch (singleErr) {
          const singleMsg =
            singleErr instanceof Error ? singleErr.message : String(singleErr);
          if (!singleMsg.includes('(422)')) throw singleErr;
          results.push(null);
        }
      }
    }
  }
  return results;
}

interface RerankResponse {
  rankings?: Array<{ index: number; logit: number }>;
}

export async function rerankPassages(
  query: string,
  passages: string[],
  topN: number,
): Promise<Array<{ index: number; score: number }>> {
  if (passages.length === 0 || topN <= 0) return [];
  const { apiKey, rerankModel } = getNvidiaConfig();
  if (!apiKey) {
    throw new Error('NVIDIA_API_KEY is required for reranking');
  }

  const endpoint = `${RERANK_BASE_URL}/${rerankModel}/reranking`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: rerankModel,
      query: { text: query },
      passages: passages.map((text) => ({ text })),
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(
      `NVIDIA rerank failed (${res.status}): ${detail.slice(0, 200)}`,
    );
  }

  const payload = (await res.json()) as RerankResponse;
  return (payload.rankings ?? [])
    .slice(0, topN)
    .map((item) => ({ index: item.index, score: item.logit }));
}
