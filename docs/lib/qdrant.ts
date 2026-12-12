import { QdrantClient } from '@qdrant/js-client-rest';
import {
  embedPassagesWithFallback,
  embedTexts,
  getAiModelsConfig,
} from './ai-models';
import type { DocChunk } from './doc-chunks';

const DEFAULT_QDRANT_URL = 'http://127.0.0.1:6333';
const DEFAULT_COLLECTION = 'turbo_docs';
const UPSERT_BATCH_SIZE = 32;

export interface QdrantConfig {
  url: string;
  collection: string;
}

export function resolveModelCollection(
  baseCollection: string,
  embedModel: string,
): string {
  const slug = embedModel
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return slug ? `${baseCollection}__${slug}` : baseCollection;
}

export function getQdrantConfig(): QdrantConfig {
  const baseCollection =
    process.env.QDRANT_COLLECTION?.trim() || DEFAULT_COLLECTION;
  const { embedModel } = getAiModelsConfig();
  return {
    url: process.env.QDRANT_URL?.trim() || DEFAULT_QDRANT_URL,
    collection: resolveModelCollection(baseCollection, embedModel),
  };
}

let cachedClient: { url: string; client: QdrantClient } | undefined;

function getClient(): { client: QdrantClient; collection: string } {
  const { url, collection } = getQdrantConfig();
  if (!cachedClient || cachedClient.url !== url) {
    cachedClient = {
      url,
      client: new QdrantClient({ url, checkCompatibility: false }),
    };
  }
  return { client: cachedClient.client, collection };
}

export async function ensureCollection(vectorSize: number): Promise<void> {
  const { client, collection } = getClient();
  const { exists } = await client.collectionExists(collection);
  if (!exists) {
    await client.createCollection(collection, {
      vectors: { size: vectorSize, distance: 'Cosine' },
    });
  }
  await client.createPayloadIndex(collection, {
    field_name: 'scope',
    field_schema: 'keyword',
    wait: true,
  });
}

export interface SyncSummary {
  collection: string;
  total: number;
  upserted: number;
  skipped: number;
  rejected: number;
  deleted: number;
  vectorSize: number | null;
}

async function scrollExistingHashes(
  client: QdrantClient,
  collection: string,
): Promise<Map<string, string>> {
  const { exists } = await client.collectionExists(collection);
  const existing = new Map<string, string>();
  if (!exists) return existing;

  let offset: string | number | Record<string, unknown> | undefined;
  while (true) {
    const page = await client.scroll(collection, {
      limit: 256,
      offset,
      with_payload: ['contentHash'],
      with_vector: false,
    });
    for (const point of page.points) {
      const id = String(point.id);
      const hash =
        typeof point.payload?.contentHash === 'string'
          ? point.payload.contentHash
          : '';
      existing.set(id, hash);
    }
    if (page.next_page_offset == null) break;
    offset = page.next_page_offset;
  }
  return existing;
}

export async function syncChunksToQdrant(
  chunks: DocChunk[],
): Promise<SyncSummary> {
  const { client, collection } = getClient();
  const existing = await scrollExistingHashes(client, collection);

  const desiredIds = new Set(chunks.map((c) => c.id));
  const toUpsert = chunks.filter(
    (c) => existing.get(c.id) !== c.contentHash,
  );
  const toDelete = [...existing.keys()].filter((id) => !desiredIds.has(id));

  let vectorSize: number | null = null;
  let upserted = 0;
  let rejected = 0;

  if (toUpsert.length > 0) {
    const texts = toUpsert.map(
      (c) => `${c.title}\n${c.heading}\n${c.content}`,
    );
    const vectors = await embedPassagesWithFallback(texts);
    const validPairs: Array<{ chunk: DocChunk; vector: number[] }> = [];

    for (let i = 0; i < toUpsert.length; i++) {
      const vector = vectors[i];
      if (!vector) {
        rejected++;
        console.warn(`[rag] skipped chunk rejected by embedding model: ${toUpsert[i].url}`);
        continue;
      }
      if (!vectorSize) vectorSize = vector.length;
      validPairs.push({ chunk: toUpsert[i], vector });
    }

    if (validPairs.length > 0 && vectorSize) {
      await ensureCollection(vectorSize);

      for (let start = 0; start < validPairs.length; start += UPSERT_BATCH_SIZE) {
        const batch = validPairs.slice(start, start + UPSERT_BATCH_SIZE);
        await client.upsert(collection, {
          wait: true,
          points: batch.map(({ chunk, vector }) => ({
            id: chunk.id,
            vector,
            payload: {
              url: chunk.url,
              pageUrl: chunk.pageUrl,
              title: chunk.title,
              heading: chunk.heading,
              content: chunk.content,
              scope: chunk.scope,
              contentHash: chunk.contentHash,
            },
          })),
        });
      }
      upserted = validPairs.length;
    }
  }

  if (toDelete.length > 0) {
    await client.delete(collection, {
      wait: true,
      points: toDelete,
    });
  }

  return {
    collection,
    total: chunks.length,
    upserted,
    skipped: chunks.length - toUpsert.length,
    rejected,
    deleted: toDelete.length,
    vectorSize,
  };
}

export interface SearchSection {
  title: string;
  heading: string;
  url: string;
  content: string;
}

export async function searchQdrant(
  query: string,
  limit: number,
  linkOnly: boolean,
): Promise<SearchSection[]> {
  if (!query.trim() || limit <= 0) return [];
  const { client, collection } = getClient();
  const [vector] = await embedTexts([query], 'query');
  if (!vector) return [];

  const result = await client.query(collection, {
    query: vector,
    limit,
    with_payload: true,
    ...(linkOnly
      ? {
          filter: {
            must: [{ key: 'scope', match: { value: 'link' } }],
          },
        }
      : {}),
  });

  const sections: SearchSection[] = [];
  for (const point of result.points) {
    const p = point.payload;
    if (!p) continue;
    const url = typeof p.url === 'string' ? p.url : '';
    const title = typeof p.title === 'string' ? p.title : '';
    const heading = typeof p.heading === 'string' ? p.heading : '';
    const content = typeof p.content === 'string' ? p.content : '';
    if (!url || !content) continue;
    sections.push({ title, heading, url, content });
  }
  return sections;
}
