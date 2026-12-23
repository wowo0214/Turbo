import { R } from '@repo/contract-http';
import {
  APICallError,
  StreamProviderError,
  convertToModelMessages,
  createUIMessageStreamResponse,
  experimental_decide as decide,
  stepCountIs,
  streamText,
  safeValidateUIMessages,
  tool,
  toUIMessageStream,
  type InferToolOutput,
} from 'ai';
import { z } from 'zod';
import { getAiModelsConfig } from '@/lib/ai-models';
import type { SearchMode } from '@/lib/rag-pipeline';
import { searchSections } from '@/lib/search-sections';
import { source } from '@/lib/source';

import type { ChatUIMessage, SearchTool } from '../../../components/ai/search';

const MAX_INLINE_PAGE_CHARS = 16_000;

const docsSystemPrompt = [
  'You are an AI assistant for a documentation site.',
  'Use the `search` tool to retrieve relevant docs context before answering when needed.',
  'Call `search` at most 1-2 times total. If `search` returns empty results, do NOT keep retrying with alternative keywords — immediately answer concisely based on general knowledge and note that the docs do not cover it.',
  'A user message may begin with [Client Context], the page they are reading. For questions about "this page", search its title.',
  'The `search` tool returns raw JSON results from documentation. Use those results to ground your answer and cite sources as markdown links using the document `url` field when available.',
].join('\n');

const directSystemPrompt =
  'You are a helpful AI assistant for a documentation site. Respond concisely and directly to the user.';

const searchToolInputSchema = z.object({
  query: z.string(),
  limit: z.number().int().min(1).max(100).default(10),
});

function formatStreamError(error: unknown): string {
  if (APICallError.isInstance(error) || StreamProviderError.isInstance(error)) {
    if (error.statusCode === 503) return '模型服务暂时过载，请稍后重试。';
    if (error.statusCode === 429) return '已达到模型请求频率或免费额度限制，请稍后重试。';
    if (error.statusCode === 401 || error.statusCode === 403)
      return '模型服务认证失败，请检查 AI Gateway API Key 和模型访问权限。';
    if (error.statusCode === 402)
      return '模型服务要求账户余额，请检查 Vercel AI Gateway 账户与模型配置。';
  }
  return '聊天请求失败，请查看服务器日志。';
}

export async function POST(req: Request) {
  let reqJson: unknown;
  try {
    reqJson = await req.json();
  } catch {
    return R.error('Invalid JSON request.', 400);
  }

  const body = z.object({ messages: z.array(z.unknown()).min(1) }).safeParse(reqJson);
  if (!body.success) {
    return R.error('A non-empty messages array is required.', 400);
  }
  const validated = await safeValidateUIMessages<ChatUIMessage>({
    messages: body.data.messages,
    dataSchemas: {
      client: z.object({ location: z.string(), title: z.string() }),
    },
    tools: { search: searchToolSchema },
  });
  if (!validated.success || validated.data.some((message) => message.role === 'system')) {
    return R.error('Invalid chat messages.', 400);
  }

  const { chatModel, chatFallbackModel, decisionModel } = getAiModelsConfig();
  const { query, clientContext } = extractLatestUserInput(validated.data);
  const plan = await resolveChatPlan(query, clientContext, decisionModel, req.signal);

  const result = streamText({
    model: chatModel,
    reasoning: 'medium',
    ...(chatFallbackModel && chatFallbackModel !== chatModel
      ? {
          providerOptions: {
            gateway: {
              models: [chatFallbackModel],
            },
          },
        }
      : {}),
    abortSignal: req.signal,
    instructions: plan.instructions,
    ...(plan.searchMode
      ? {
          stopWhen: stepCountIs(3),
          tools: {
            search: createSearchTool(plan.searchMode),
          },
          toolChoice: 'auto' as const,
        }
      : {}),
    messages: await convertToModelMessages<ChatUIMessage>(validated.data, {
      convertDataPart(part) {
        if (part.type === 'data-client')
          return {
            type: 'text',
            text: `[Client Context: ${JSON.stringify(part.data)}]`,
          };
      },
    }),
  });

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({
      stream: result.stream,
      onError: formatStreamError,
    }),
  });
}

type ClientContext = {
  location: string;
  title: string;
};

function extractLatestUserInput(messages: ChatUIMessage[]): {
  query: string;
  clientContext?: ClientContext;
} {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.role !== 'user') continue;
    const query = message.parts
      .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
      .map((part) => part.text)
      .join('\n')
      .trim();
    const clientPart = message.parts.find((part) => part.type === 'data-client');
    return {
      query,
      clientContext: clientPart?.type === 'data-client' ? clientPart.data : undefined,
    };
  }
  return { query: '' };
}

function normalizePagePath(location: string): string {
  try {
    const pathname = location.startsWith('http')
      ? new URL(location).pathname
      : location.split(/[?#]/)[0];
    return pathname.replace(/\/+$/, '') || '/';
  } catch {
    return location.split(/[?#]/)[0].replace(/\/+$/, '') || '/';
  }
}

async function loadCurrentPagePlan(
  location: string,
): Promise<{ instructions: string; searchMode?: SearchMode } | null> {
  const targetPath = normalizePagePath(location);
  const page = source.getPages().find((p) => p.url.replace(/\/+$/, '') === targetPath);
  if (!page) return null;

  const markdown = await page.data.getText('processed');
  if (markdown.length <= MAX_INLINE_PAGE_CHARS) {
    return {
      instructions: [
        'You are an AI assistant for a documentation site.',
        'Answer based directly on the current page content provided below. Cite section headings as markdown links using the page URL and heading anchor when helpful.',
        `Current page: ${page.data.title} (${page.url})`,
        '',
        markdown,
      ].join('\n'),
    };
  }

  const toc = (page.data.structuredData?.headings ?? [])
    .map((h) => `- ${h.content} (${page.url}#${h.id})`)
    .join('\n');
  return {
    instructions: [
      docsSystemPrompt,
      `The user is viewing a long page: ${page.data.title} (${page.url}).`,
      'If they ask for an overview of this page, summarize from the table of contents below without calling `search`. Only call `search` if they ask for specific details.',
      toc ? `Table of contents:\n${toc}` : '',
    ]
      .filter(Boolean)
      .join('\n\n'),
    searchMode: 'hybrid-rerank',
  };
}

async function resolveChatPlan(
  query: string,
  clientContext: ClientContext | undefined,
  decisionModel: string,
  abortSignal: AbortSignal,
): Promise<{ instructions: string; searchMode?: SearchMode }> {
  if (!query) return { instructions: docsSystemPrompt, searchMode: 'hybrid-rerank' };

  try {
    const { answers } = await decide({
      model: decisionModel,
      abortSignal,
      state: { userQuery: query, currentPage: clientContext ?? null },
      questions: {
        queryRoute: {
          type: 'choice',
          instructions: 'Choose the best handling route for this user query.',
          criteria: {
            current_page:
              'Asks to explain, summarize, or answer about the page the user is currently viewing (e.g., "this page", "当前页", "这页讲了什么", "总结本页").',
            exact_symbol:
              'Contains specific project code identifiers, API names, error codes, or technical symbols best matched by exact keyword search.',
            semantic_docs:
              'Natural language question asking how a feature or mechanism works across this project documentation.',
            chitchat_or_oos:
              'General chitchat, greetings, or general CS/programming questions not specific to this project documentation.',
          },
        },
      },
    });

    if (answers.queryRoute.choice === 'current_page' && clientContext?.location) {
      const pagePlan = await loadCurrentPagePlan(clientContext.location);
      if (pagePlan) return pagePlan;
    }

    if (answers.queryRoute.choice === 'chitchat_or_oos') {
      return { instructions: directSystemPrompt };
    }

    return {
      instructions: docsSystemPrompt,
      searchMode:
        answers.queryRoute.choice === 'exact_symbol' ? 'lexical' : 'hybrid-rerank',
    };
  } catch (err) {
    console.warn('[rag] decision pre-filter failed, falling back to hybrid-rerank:', err);
    return { instructions: docsSystemPrompt, searchMode: 'hybrid-rerank' };
  }
}

function createSearchTool(mode: SearchMode) {
  return tool({
    description: 'Search the docs content and return raw JSON results.',
    inputSchema: searchToolInputSchema,
    async execute({ query, limit }): Promise<InferToolOutput<SearchTool>> {
      return (await searchSections(query, limit, false, mode)).map((doc) => ({ doc }));
    },
  }) satisfies SearchTool;
}

const searchToolSchema = tool({
  description: 'Search the docs content and return raw JSON results.',
  inputSchema: searchToolInputSchema,
});
