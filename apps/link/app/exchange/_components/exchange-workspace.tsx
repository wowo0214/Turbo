import { message } from 'antd'
import dynamic from 'next/dynamic'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { fetchBlockResources, type BlockResources } from '@/lib/client/blocks'
import { getDiagramModel } from '@/lib/client/diagram-models'
import { LinkThemeProvider } from '@/lib/interaction/antd-theme'
import { getModelRecovery, pendingModelSave } from '@/lib/model-autosave'
import { endModelEditorSession } from '@/lib/model-editor-session'
import {
  startNcslabContextBridge,
  useNcslabContextStore,
} from '@/lib/ncslab-context'
import ExchangeDiagram from './exchange-diagram'
import type { ModelAutosaveInfo } from '@/lib/model-autosave'
import type { DiagramModelDetail } from '@/lib/schemas/graph-model'
import './ExchangeWorkspace.css'

const BlockDiagram = dynamic(() => import('./block-diagram'), {
  ssr: false,
})

type OpenModel = {
  target: ModelTarget
  userId: number | string
  detail: DiagramModelDetail
  recovery: ModelAutosaveInfo | null
  blockResources: BlockResources
  signal: AbortSignal
}

type ModelTarget = {
  id: DiagramModelDetail['id']
  openingKey?: string
}
type CatalogLoadFailure = { target: ModelTarget; message: string }

function readHistoryTarget(state: unknown): ModelTarget | null {
  if (!state || typeof state !== 'object') return null
  if (!('linkModelId' in state)) return null
  const id = state.linkModelId
  return typeof id === 'number' || typeof id === 'string' ? { id } : null
}

function catalogErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : '请稍后重试'
}

function ExchangeWorkspace() {
  const [messageApi, messageHolder] = message.useMessage()
  const userId = useNcslabContextStore((state) => state.context?.user.id)
  const [target, setTarget] = useState<ModelTarget | null>(() =>
    readHistoryTarget(window.history.state),
  )
  const [opened, setOpened] = useState<OpenModel | null>(null)
  const [readyTarget, setReadyTarget] = useState<ModelTarget | null>(null)
  const [catalogLoadFailure, setCatalogLoadFailure] =
    useState<CatalogLoadFailure | null>(null)
  const [directoryVersion, setDirectoryVersion] = useState(0)
  const pendingLoad = useRef<AbortController | null>(null)
  const model =
    opened && opened.target === target && opened.userId === userId
      ? opened
      : null
  const workspaceVisible = model != null && model.target === readyTarget
  const catalogFailure =
    catalogLoadFailure?.target === target ? catalogLoadFailure : null

  function navigateTo(next: ModelTarget | null) {
    pendingLoad.current?.abort()
    endModelEditorSession()
    setReadyTarget(null)
    setCatalogLoadFailure(null)
    setOpened(null)
    setTarget(next)
  }

  const navigateFromHistory = useEffectEvent(() =>
    navigateTo(readHistoryTarget(window.history.state)),
  )

  useEffect(startNcslabContextBridge, [])
  useEffect(() => {
    const restoreFromHistory = () => navigateFromHistory()
    const restoreCachedPage = (event: PageTransitionEvent) => {
      if (event.persisted) restoreFromHistory()
    }
    const stopWatchingUser = useNcslabContextStore.subscribe(
      (state, previous) => {
        if (state.context?.user.id !== previous.context?.user.id) {
          restoreFromHistory()
        }
      },
    )
    window.addEventListener('popstate', restoreFromHistory)
    window.addEventListener('pageshow', restoreCachedPage)
    return () => {
      stopWatchingUser()
      window.removeEventListener('popstate', restoreFromHistory)
      window.removeEventListener('pageshow', restoreCachedPage)
      endModelEditorSession()
    }
  }, [])

  useEffect(() => {
    if (!target || userId == null) return
    const controller = new AbortController()
    const { signal } = controller
    pendingLoad.current = controller

    async function openModel(target: ModelTarget, userId: number | string) {
      try {
        await pendingModelSave(userId, target.id)
        signal.throwIfAborted()
        const detail = await getDiagramModel(target.id, signal)
        if (signal.aborted) return
        let blockResources: BlockResources
        try {
          blockResources = await fetchBlockResources(
            signal,
            detail.graphModel.catalogVersion,
          )
        } catch (error) {
          if (signal.aborted) return
          controller.abort()
          setCatalogLoadFailure({
            target,
            message: catalogErrorMessage(error),
          })
          return
        }
        if (signal.aborted) return

        let recovery: ModelAutosaveInfo | null = null
        try {
          if (String(detail.creatorId) === String(userId)) {
            recovery = getModelRecovery(userId, detail)
          }
        } catch (error) {
          void messageApi.warning(
            `无法读取本地草稿：${error instanceof Error ? error.message : String(error)}`,
          )
        }
        setOpened({ target, userId, detail, recovery, blockResources, signal })
      } catch (error) {
        if (signal.aborted) return
        window.history.replaceState({ linkModelId: null }, '')
        setTarget(null)
        void messageApi.error(
          error instanceof Error ? error.message : '无法打开模型，请稍后重试',
        )
      }
    }

    void openModel(target, userId)
    return () => controller.abort()
  }, [messageApi, target, userId])

  function selectModel(
    id: DiagramModelDetail['id'] | null,
    openingKey?: string,
  ) {
    window.history.pushState({ linkModelId: id }, '')
    navigateTo(id === null ? null : { id, openingKey })
  }

  function refreshDirectory() {
    setDirectoryVersion((version) => version + 1)
  }

  return (
    <LinkThemeProvider>
      {messageHolder}
      <div className="link-exchange">
        <div className="link-exchange-view" inert={workspaceVisible}>
          <ExchangeDiagram
            active={!workspaceVisible}
            openingKey={
              workspaceVisible || catalogFailure
                ? null
                : (target?.openingKey ?? null)
            }
            catalogFailure={
              catalogFailure && {
                message: catalogFailure.message,
                onRetry: () => navigateTo({ ...catalogFailure.target }),
                onCancel: () => {
                  window.history.replaceState({ linkModelId: null }, '')
                  navigateTo(null)
                },
              }
            }
            directoryVersion={directoryVersion}
            onReload={refreshDirectory}
            onOpenModel={selectModel}
          />
        </div>
        {model && (
          <div className="link-exchange-view" inert={!workspaceVisible}>
            <BlockDiagram
              key={`${model.userId}:${model.detail.id}`}
              visible={workspaceVisible}
              initialModel={model.detail.graphModel}
              modelId={model.detail.id}
              modelName={model.detail.modelName}
              initialConfig={model.detail.config}
              recovery={model.recovery}
              lastUpdate={model.detail.lastUpdate}
              canPersist={
                String(model.detail.creatorId) === String(model.userId)
              }
              blockResources={model.blockResources}
              onCatalogLoadError={(error) => {
                if (!model.signal.aborted)
                  setCatalogLoadFailure({
                    target: model.target,
                    message: catalogErrorMessage(error),
                  })
              }}
              onModelSaved={refreshDirectory}
              onReturn={() => selectModel(null)}
              onReady={() => {
                if (!model.signal.aborted) setReadyTarget(model.target)
              }}
            />
          </div>
        )}
      </div>
    </LinkThemeProvider>
  )
}

export default ExchangeWorkspace
