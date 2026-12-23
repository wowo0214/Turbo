import { App as AntdApp } from 'antd'
import { useEffect, useEffectEvent } from 'react'
import { captureCommittedGraph } from '@/lib/graph/edge/committed-graph'
import {
  LOCAL_DRAFT_DELAY_MS,
  startModelDraftSession,
} from '@/lib/model/autosave'
import { useNcslabContextStore } from '@/store/ncslabContextStore'
import { useConfigStore } from '@/store/configStore'
import { useGraphStore } from '@/store/graphStore'
import { useInterpreterStore } from '@/store/interpreterStore'
import { useSubGraphStore } from '@/store/subGraphStore'
import type { ModelAutosaveInfo } from '@/lib/model/autosave'

export function useModelAutosave({
  active,
  modelId,
  revision,
  databaseRevision,
  observedDraft,
}: {
  active: boolean
  modelId?: number | string
  revision?: string
  databaseRevision: string
  observedDraft?: ModelAutosaveInfo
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
      if (useConfigStore.getState().localDraftAutosaveEnabled)
        timer = window.setTimeout(flush, LOCAL_DRAFT_DELAY_MS)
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
    const stopAutosaveSetting = useConfigStore.subscribe(
      (state) => state.localDraftAutosaveEnabled,
      (enabled) => {
        if (enabled) schedule()
        else window.clearTimeout(timer)
      },
    )
    const stopConfig = useInterpreterStore.subscribe(() => schedule())
    const onVisibilityChange = () => {
      if (document.hidden) flush()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('pagehide', flush)
    if (observedDraft) flush()
    return () => {
      window.clearTimeout(timer)
      stopGraph()
      stopConfig()
      stopAutosaveSetting()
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
  ])
}
