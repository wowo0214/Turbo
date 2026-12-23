import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { searchSections } from '@/lib/search-sections';

const handler = createMcpHandler(({ requestInfo }) => {
  const server = new McpServer({ name: 'link-docs', version: '1.0.0' });
  server.registerTool(
    'search_link_docs',
    {
      description: '按中文问题或模块名检索 Link 文档。引用返回的章节 URL 和原文；没有相关证据时说明资料不足。',
      inputSchema: z.object({
        query: z.string().trim().min(1).max(500),
        limit: z.number().int().min(1).max(10).default(3),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ query, limit }) => {
      const sections = (await searchSections(query, limit, true)).map(section => ({
        ...section,
        url: requestInfo?.url
          ? new URL(section.url, requestInfo.url).href
          : section.url,
      }));
      return { content: [{ type: 'text', text: JSON.stringify(sections) }] };
    },
  );
  return server;
});

export function POST(request: Request) {
  return handler.fetch(request);
}
