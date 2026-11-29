import { create } from 'zustand'

type NcslabUser = {
  id: number | string
  name?: string
  isAdmin?: boolean
}

type NcslabRuntimeContext = {
  version: 1
  user: NcslabUser
}

type NcslabContextState = {
  context: NcslabRuntimeContext | null
  error: string | null
  setContext: (context: NcslabRuntimeContext) => void
  setError: (error: string) => void
}

const CONTEXT_MESSAGE = 'NCSLAB_CONTEXT_INIT'
const READY_MESSAGE = 'NCSLAB_CONTEXT_READY'
const DEFAULT_CONTEXT: NcslabRuntimeContext = {
  version: 1,
  user: { id: 8848, isAdmin: true },
}
const isStandalone = typeof window !== 'undefined' && window.parent === window

const useNcslabContextStore = create<NcslabContextState>((set) => ({
  context:
    isStandalone || process.env.NODE_ENV === 'development'
      ? DEFAULT_CONTEXT
      : null,
  error: null,
  setContext: (context) => set({ context, error: null }),
  setError: (error) => set({ context: null, error }),
}))

function isRuntimeContext(value: unknown): value is NcslabRuntimeContext {
  if (!value || typeof value !== 'object') return false
  const context = value as Partial<NcslabRuntimeContext>
  return (
    context.version === 1 &&
    context.user != null &&
    context.user.id != null &&
    (context.user.isAdmin === undefined ||
      typeof context.user.isAdmin === 'boolean')
  )
}

function getAllowedParentOrigins() {
  const configuredOrigins =
    process.env.NEXT_PUBLIC_NCSLAB_PARENT_ORIGINS?.split(',')
      .map((origin: string) => origin.trim())
      .filter(Boolean)

  return new Set(
    configuredOrigins?.length ? configuredOrigins : [window.location.origin],
  )
}

type PendingContextWindow = Window & {
  __NCSLAB_PENDING_CONTEXT__?: { origin: string; payload: unknown }
}

function startNcslabContextBridge() {
  const allowedOrigins = getAllowedParentOrigins()

  const handlePayload = (origin: string, payload: unknown) => {
    if (!allowedOrigins.has(origin)) return
    if (!isRuntimeContext(payload)) {
      useNcslabContextStore
        .getState()
        .setError('主应用用户上下文格式无效或协议版本不受支持')
      return
    }

    useNcslabContextStore.getState().setContext(payload)
    window.parent.postMessage(
      { type: READY_MESSAGE, payload: { version: 1 } },
      origin,
    )
  }

  const onMessage = (event: MessageEvent) => {
    if (event.source !== window.parent) return
    if (event.data?.type !== CONTEXT_MESSAGE) return
    handlePayload(event.origin, event.data.payload)
  }

  window.addEventListener('message', onMessage)

  const win = window as PendingContextWindow
  const pending = win.__NCSLAB_PENDING_CONTEXT__
  if (pending) {
    delete win.__NCSLAB_PENDING_CONTEXT__
    handlePayload(pending.origin, pending.payload)
  }

  return () => window.removeEventListener('message', onMessage)
}

export {
  CONTEXT_MESSAGE,
  READY_MESSAGE,
  startNcslabContextBridge,
  useNcslabContextStore,
}
export type { NcslabRuntimeContext }
