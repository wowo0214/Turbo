import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { structure, type StructuredData } from 'fumadocs-core/mdx-plugins';
import remarkGfm from 'remark-gfm';

export interface DocChunk {
  id: string;
  url: string;
  pageUrl: string;
  title: string;
  heading: string;
  content: string;
  scope: string;
  contentHash: string;
}

export function deterministicUuid(key: string): string {
  const hex = createHash('sha256').update(key).digest('hex').slice(0, 32);
  // Format as standard UUID (version 4, variant 8) for Qdrant point IDs.
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    '4' + hex.slice(13, 16),
    '8' + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join('-');
}

export function groupStructuredDataChunks(
  pageUrl: string,
  title: string,
  scope: string,
  structuredData: StructuredData,
): DocChunk[] {
  const headings = new Map(structuredData.headings.map((h) => [h.id, h.content]));
  const grouped = new Map<string, string[]>();

  for (const item of structuredData.contents) {
    const text = item.content.trim();
    if (!text) continue;
    const key = item.heading ?? '';
    const list = grouped.get(key) ?? [];
    list.push(text);
    grouped.set(key, list);
  }

  const chunks: DocChunk[] = [];
  for (const [headingId, parts] of grouped) {
    const content = parts.join('\n').trim();
    if (!content) continue;
    const heading = headingId ? (headings.get(headingId) ?? title) : title;
    const url = pageUrl + (headingId ? `#${headingId}` : '');
    const contentHash = createHash('sha256')
      .update(`${title}\n${heading}\n${content}`)
      .digest('hex');

    chunks.push({
      id: deterministicUuid(url),
      url,
      pageUrl,
      title,
      heading,
      content,
      scope,
      contentHash,
    });
  }

  return chunks;
}

function parseFrontmatter(raw: string): { title?: string; body: string } {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) return { body: raw };
  const frontmatter = match[1];
  const body = raw.slice(match[0].length);
  const titleMatch = frontmatter.match(/^title:\s*(.+)$/m);
  const title = titleMatch?.[1]
    ?.trim()
    .replace(/^['"]|['"]$/g, '');
  return { title, body };
}

export function deriveScopeFromPath(relPath: string): string {
  const first = relPath.split(/[/\\]/)[0] ?? '';
  const segment = first.replace(/\.(mdx|md)$/i, '');
  return segment.startsWith('(') && segment.endsWith(')')
    ? segment.slice(1, -1)
    : segment || 'home';
}

function deriveRoute(relPath: string): {
  pageUrl: string;
  scope: string;
  fallbackTitle: string;
} {
  const rawSegments = relPath.split(sep);
  const last = rawSegments[rawSegments.length - 1].replace(/\.(mdx|md)$/i, '');
  rawSegments[rawSegments.length - 1] = last;

  const scope = deriveScopeFromPath(relPath);

  const routeSegments = rawSegments.filter(
    (seg) => !(seg.startsWith('(') && seg.endsWith(')')),
  );
  if (routeSegments[routeSegments.length - 1] === 'index') {
    routeSegments.pop();
  }

  const pageUrl =
    '/docs' + (routeSegments.length > 0 ? '/' + routeSegments.join('/') : '');
  return { pageUrl, scope, fallbackTitle: last };
}

function walkDocFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkDocFiles(full));
    } else if (/\.(mdx|md)$/i.test(entry.name)) {
      results.push(full);
    }
  }
  return results.sort();
}

export function loadDocChunksFromDisk(contentDir: string): DocChunk[] {
  const files = walkDocFiles(contentDir);
  const allChunks: DocChunk[] = [];

  for (const file of files) {
    const rel = relative(contentDir, file);
    const { pageUrl, scope, fallbackTitle } = deriveRoute(rel);
    const raw = readFileSync(file, 'utf8');
    const { title, body } = parseFrontmatter(raw);
    const pageTitle = title || fallbackTitle;
    const structuredData = structure(body, [remarkGfm]);
    allChunks.push(
      ...groupStructuredDataChunks(pageUrl, pageTitle, scope, structuredData),
    );
  }

  return allChunks;
}
