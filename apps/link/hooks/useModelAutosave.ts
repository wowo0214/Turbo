import { App as AntdApp } from 'antd'
import { useEffect, useEffectEvent } from 'react'
import { captureCommittedGraph } from '@/lib/graph/committed-graph'
import { startModelDraftSession } from '@/lib/model-autosave'
import { useNcslabContextStore } from '@/lib/ncslab-context'
import { useGraphStore } from '@/store/graphStore'
import { useInterpreterStore } from '@/store/interpreterStore'
import { useSubGraphStore } from '@/store/subGraphStore'
import type { ModelAutosaveInfo } from '@/lib/model-autosave'

const DRAFT_DELAY_MS = 800

export function useModelAutosave({
  active,
  modelId,
  revision,
  databaseRevision,
  observedDraft,
  recovered,
}: {
  active: boolean
  modelId?: number | string
  revision?: string
  databaseRevision: string
  observedDraft?: ModelAutosaveInfo
  recovered: boolean
}) {
  const { message } = AntdApp.useApp()
  const graph = useGraphStore((state) => state.graph)
  const userId = useNcslabContextStore((state) => state.context?.user.id)
  const warnAutosave = useEffectEvent((error: unknown) => {
    void message.warning(
      `本地草稿写入失败：${error instanceof Error ? error.message : String(error)}`,
    )
  })

  useEffect(() => {
    if (!active || !graph || modelId == null || userId == null || !revision)
      return

    let readingCanvas = false
    let notified = false
    let timer: number | undefined
    const draft = startModelDraftSession({
      userId,
      modelId,
      revision,
      databaseRevision,
      observedDraft,
      recovered,
      readCanvas() {
        readingCanvas = true
        try {
          const store = useSubGraphStore.getState()
          store.syncGraph(captureCommittedGraph(graph))
          store.recomputeDirty()
          return {
            dirty: useSubGraphStore.getState().isDirty,
            content: {
              graphModel: store.exportEntryGraphModel(),
              config: useInterpreterStore.getState().config,
            },
          }
        } finally {
          readingCanvas = false
        }
      },
      onError(error) {
        if (!notified) warnAutosave(error)
        notified = true
      },
    })

    function flush() {
      window.clearTimeout(timer)
      draft.flush()
    }

    function schedule() {
      window.clearTimeout(timer)
      timer = window.setTimeout(flush, DRAFT_DELAY_MS)
    }

    const stopGraph = useSubGraphStore.subscribe((next, previous) => {
      if (readingCanvas) return
      if (!next.isDirty && previous.isDirty) {
        flush()
      } else if (
        next.subGraphs !== previous.subGraphs ||
        next.currentGraphId !== previous.currentGraphId ||
        next.hideAutomaticModuleNames !== previous.hideAutomaticModuleNames
      ) {
        schedule()
      }
    })
    const stopConfig = useInterpreterStore.subscribe(() => schedule())
    const onVisibilityChange = () => {
      if (document.hidden) flush()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('pagehide', flush)
    if (recovered) flush()
    return () => {
      window.clearTimeout(timer)
      stopGraph()
      stopConfig()
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('pagehide', flush)
      draft.release()
    }
  }, [
    active,
    graph,
    modelId,
    userId,
    revision,
    databaseRevision,
    observedDraft,
    recovered,
  ])
}
