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

export { messageText, openSolverSocket, readSolverMessage, solverWsUrl }
