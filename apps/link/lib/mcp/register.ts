import { z } from 'zod'

type PageTool = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  annotations: { readOnlyHint: boolean; untrustedContentHint: boolean }
  execute: (
    input: unknown,
    options?: { signal?: AbortSignal },
  ) => Promise<unknown>
}

export function pageTool<T extends z.ZodType>(
  name: string,
  description: string,
  schema: T,
  readOnly: boolean,
  run: (input: z.output<T>, signal?: AbortSignal) => unknown,
): PageTool {
  return {
    name,
    description,
    inputSchema: z.toJSONSchema(schema, { io: 'input' }),
    // 只读过权限， 不可行防注入
    annotations: { readOnlyHint: readOnly, untrustedContentHint: true },
    async execute(input, options) {
      try {
        options?.signal?.throwIfAborted()
        return await run(schema.parse(input), options?.signal)
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) }
      }
    },
  }
}

export function registerPageTools(tools: PageTool[]) {
  const context = (
    document as Document & {
      modelContext?: {
        registerTool(
          tool: PageTool,
          options: { signal: AbortSignal },
        ): Promise<void>
      }
    }
  ).modelContext
  const lifetime = new AbortController()
  if (context?.registerTool) {
    for (const tool of tools) {
      void context
        .registerTool(
          {
            ...tool,
            execute: (input, options) =>
              lifetime.signal.aborted
                ? Promise.resolve({ error: 'EDITOR_INACTIVE' })
                : tool.execute(input, {
                    signal: options?.signal
                      ? AbortSignal.any([lifetime.signal, options.signal])
                      : lifetime.signal,
                  }),
          },
          { signal: lifetime.signal },
        )
        .catch((error) => {
          if (!lifetime.signal.aborted)
            console.error('Link WebMCP 注册失败', tool.name, error)
        })
    }
  }
  return () => lifetime.abort()
}
