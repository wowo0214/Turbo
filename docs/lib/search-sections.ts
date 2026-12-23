import { deriveScopeFromPath, groupStructuredDataChunks, type DocChunk } from './doc-chunks';
import {
  createLexicalSearch,
  searchWithPipeline,
  type LexicalSearcher,
  type SearchMode,
  type SearchSection,
} from './rag-pipeline';
import { source } from './source';

let cachedLexical: LexicalSearcher | undefined;

function getLexicalSearcher(): LexicalSearcher {
  if (cachedLexical) return cachedLexical;

  const chunks: DocChunk[] = [];
  for (const page of source.getPages()) {
    const structure = page.data.structuredData;
    if (!structure) continue;
    const scope = deriveScopeFromPath(page.path);
    chunks.push(
      ...groupStructuredDataChunks(
        page.url,
        page.data.title,
        scope,
        structure,
      ),
    );
  }
  cachedLexical = createLexicalSearch(chunks);
  return cachedLexical;
}

export async function searchSections(
  query: string,
  limit: number,
  linkOnly: boolean,
  mode: SearchMode = 'hybrid-rerank',
): Promise<SearchSection[]> {
  return searchWithPipeline(
    query,
    limit,
    linkOnly,
    getLexicalSearcher(),
    mode,
  );
}
