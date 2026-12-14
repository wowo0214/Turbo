import { useConfigStore } from '@/store/configStore'
import type { GraphModelDTO } from '@/lib/schemas/solver-model'

function solverWsUrl(path: string, configured?: string): string {
  const { localSolverDebugEnabled, localSolverPort } = useConfigStore.getState()
  if (localSolverDebugEnabled)
    return `ws://localhost:${localSolverPort.trim() || '8071'}${path}`
  if (configured?.trim()) return configured.trim()
  if (typeof window === 'undefined') return path

  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${protocol}//${window.location.host}${path}`
}

function openSolverSocket(url: string, model: GraphModelDTO) {
  const socket = new WebSocket(url)
  socket.onopen = () => {
    socket.send(
      JSON.stringify({
        com: 'start',
        mdlData: {
          jsonData: JSON.stringify(model),
          plantInfo: { id: model.testRig },
        },
      }),
    )
  }
  return socket
}

function messageText(value: unknown, fallback: string): string {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : fallback
}

function readSolverMessage(data: unknown) {
  const message = JSON.parse(String(data)) as Record<string, unknown>
  const type = messageText(
    message.msg ?? message.message_type ?? message.type,
    'unknown',
  )
  return { message, type }
}

const PROBE_TIMEOUT_MS = 3000

function probeSolverConnection(
  path: string,
  configured?: string,
): Promise<boolean> {
  if (typeof WebSocket === 'undefined') return Promise.resolve(false)
  const url = solverWsUrl(path, configured)

  return new Promise((resolve) => {
    let settled = false
    let socket: WebSocket | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      if (socket && socket.readyState <= WebSocket.OPEN) {
        socket.close(1000)
      }
      resolve(ok)
    }
    // 兜底超时，避免本地 Next dev 对未知 WS 路由挂起升级握手。
    timer = setTimeout(() => finish(false), PROBE_TIMEOUT_MS)
    try {
      socket = new WebSocket(url)
      socket.onopen = () => finish(true)
      socket.onerror = () => finish(false)
      socket.onclose = () => finish(false)
    } catch {
      finish(false)
    }
  })
}

export {
  messageText,
  openSolverSocket,
  probeSolverConnection,
  readSolverMessage,
  solverWsUrl,
}
