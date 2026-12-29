import {
  messageText,
  openSolverSocket,
  readSolverMessage,
  solverWsUrl,
} from './solver-websocket'
import type { GraphModelDTO } from '@/lib/schemas/solver-model'

const COMPILATION_WS_PATH = '/NCSLabLink/websocketcompile'

interface CompilationProgress {
  message: string
  percent: number
}

interface StartCompilationOptions {
  model: GraphModelDTO
  signal?: AbortSignal
  onProgress: (progress: CompilationProgress) => void
  onWarning?: (warning: string, blocks?: string[]) => void
}

const progressByMessage: Record<string, CompilationProgress> = {
  start: { message: '开始编译', percent: 10 },
  generating: { message: '正在生成代码', percent: 20 },
  generated: { message: '代码生成完成', percent: 40 },
  compiling: { message: '正在编译代码', percent: 60 },
  compiled: { message: '代码编译完成', percent: 80 },
  'database inserting': { message: '正在保存编译结果', percent: 90 },
  'database inserted': { message: '编译结果保存完成', percent: 95 },
  finished: { message: '编译完成', percent: 100 },
}

function startCompilation({
  model,
  signal,
  onProgress,
  onWarning,
}: StartCompilationOptions): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'))
  }
  return new Promise((resolve, reject) => {
    const compilationWsUrl = solverWsUrl(
      COMPILATION_WS_PATH,
      process.env.NEXT_PUBLIC_COMPILATION_WS_URL,
    )
    const socket = openSolverSocket(compilationWsUrl, model)
    let completed = false

    const settle = () => {
      completed = true
      signal?.removeEventListener('abort', onAbort)
    }

    const fail = (error: Error, closeCode?: number) => {
      if (completed) return
      settle()
      reject(error)
      if (closeCode === undefined) socket.close()
      else socket.close(closeCode)
    }

    const onAbort = () => {
      fail(new DOMException('Aborted', 'AbortError'), 1000)
    }
    signal?.addEventListener('abort', onAbort, { once: true })

    socket.onmessage = ({ data }) => {
      if (completed) return
      try {
        const { message: response, type } = readSolverMessage(data)

        if (type === 'error') {
          fail(
            new Error(
              messageText(response.error ?? response.message, '编译失败'),
            ),
          )
          return
        }

        if (type === 'warning') {
          const warning = messageText(
            response.message ?? response.warning,
            '编译警告',
          )
          const dataValue = response.data
          const blocks =
            dataValue && typeof dataValue === 'object'
              ? (dataValue as { blocks?: unknown }).blocks
              : undefined
          onWarning?.(
            warning,
            Array.isArray(blocks)
              ? blocks.filter(
                  (block): block is string => typeof block === 'string',
                )
              : undefined,
          )
          return
        }

        const progress = progressByMessage[type]
        if (type === 'finished') {
          settle()
          resolve()
          socket.close(1000)
          if (progress) onProgress(progress)
          return
        }
        if (progress) onProgress(progress)
      } catch (error) {
        console.error('无法解析编译 WebSocket 消息', error)
      }
    }

    socket.onerror = () => {
      fail(new Error(`无法连接编译服务：${compilationWsUrl}`))
    }

    socket.onclose = (event) => {
      if (!completed) {
        fail(
          new Error(
            event.reason || `编译 WebSocket 连接意外关闭（${event.code}）`,
          ),
        )
      }
    }
  })
}

export { startCompilation }
export type { CompilationProgress }
