import {
  dynamicTool,
  generateText,
  jsonSchema,
  stepCountIs,
  type LanguageModel,
  type ToolSet,
} from 'ai'
import type { Browser } from '@e2e-dev/web'

const allowedTools = new Set([
  'link_search_blocks',
  'link_get_model_state',
  'link_apply_edits',
  'link_update_parameters',
  'link_reconnect_edge',
  'link_history',
])

export async function buildGraph(
  model: LanguageModel,
  prompt: string,
  webmcp: Browser['webmcp'],
  calls: string[] = [],
) {
  const tools: ToolSet = {}
  for (const { name, description, inputSchema } of await webmcp.tools()) {
    if (!allowedTools.has(name)) continue
    if (
      !inputSchema ||
      typeof inputSchema !== 'object' ||
      Array.isArray(inputSchema)
    )
      throw new Error('Missing schema: ' + name)
    tools[name] = dynamicTool({
      description,
      inputSchema: jsonSchema(inputSchema),
      execute: async (input) => {
        calls.push(name)
        return webmcp.callTool(
          name,
          input as Parameters<typeof webmcp.callTool>[1],
        )
      },
    })
  }
  if (!tools.link_apply_edits || !tools.link_get_model_state)
    throw new Error('WebMCP editor tools unavailable')
  const start = performance.now()
  const result = await generateText({
    model,
    tools,
    prompt,
    system:
      '请使用 WebMCP 在当前空白画布实际建图。先调用 link_get_model_state 读取当前模型、图层 ID 和 nextRequestId，按需求创建且只创建指定模块和连线，严格设置指定参数，未指定的保持默认。提交 link_apply_edits 时 requestId 必须使用最新的 nextRequestId（连续多批编辑使用上一批成功回执中的 nextRequestId）。完成后检查模型状态，无需保存、排列或配置求解器。',
    stopWhen: stepCountIs(15),
    maxRetries: 0,
    abortSignal: AbortSignal.timeout(120000),
  })
  return {
    durationMs: performance.now() - start,
    tokens: result.totalUsage.totalTokens ?? null,
    calls,
  }
}
