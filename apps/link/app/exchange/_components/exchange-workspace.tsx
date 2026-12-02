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
import { DEFAULT_INTERPRETER_CONFIG } from '@/store/interpreterStore'
import ExchangeDiagram, { SLX_IMPORT_KEY } from './exchange-diagram'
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
  file?: File
}
type CatalogLoadFailure = { target: ModelTarget; message: string }

function readHistoryTarget(
  state: unknown,
  preview?: ModelTarget | null,
): ModelTarget | null {
  if (!state || typeof state !== 'object') return null
  if ('linkSlxPreviewId' in state) {
    return preview && preview.id === state.linkSlxPreviewId
      ? { ...preview }
      : null
  }
  if (!('linkModelId' in state)) return null
  const id = state.linkModelId
  return typeof id === 'number' || typeof id === 'string' ? { id } : null
}

function catalogErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : '请稍后重试'
}

async function readModelTarget(
  target: ModelTarget,
  userId: number | string,
  signal: AbortSignal,
) {
  if (target.file) {
    const { readSlxModel } = await import('@/lib/slx/read-model')
    signal.throwIfAborted()
    return { file: target.file, slx: await readSlxModel(target.file) }
  }
  await pendingModelSave(userId, target.id)
  signal.throwIfAborted()
  return { detail: await getDiagramModel(target.id, signal) }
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
  const slxPreview = useRef<ModelTarget | null>(null)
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
    navigateTo(readHistoryTarget(window.history.state, slxPreview.current)),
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
          slxPreview.current = null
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
        const entry = await readModelTarget(target, userId, signal)
        if (signal.aborted) return
        let blockResources: BlockResources
        try {
          blockResources = await fetchBlockResources(
            signal,
            entry.detail?.graphModel.catalogVersion,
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

        if (entry.file) {
          const { buildSlxModel } = await import('@/lib/slx/build-model')
          signal.throwIfAborted()
          const { graphModel, skippedBlocks, skippedEdges } = buildSlxModel(
            entry.slx,
            blockResources,
          )
          const cells = Object.values(graphModel.subGraphs).flatMap(
            (subGraph) => subGraph.graphJson.cells,
          )
          const edgeCount = cells.filter((cell) => cell.shape === 'edge').length
          const blockCount = cells.length - edgeCount
          if (!blockCount) {
            const names = skippedBlocks.slice(0, 5).join('、')
            throw new Error(
              names
                ? `SLX 文件没有可导入的模块：${names}`
                : 'SLX 文件没有可导入的模块',
            )
          }

          setOpened({
            target,
            userId,
            detail: {
              id: target.id,
              modelName: `${entry.file.name.replace(/\.slx$/i, '')}（临时）`,
              description: '',
              creatorId: userId,
              visibility: 'public',
              lastUpdate: '',
              graphModel,
              config: { ...DEFAULT_INTERPRETER_CONFIG, ...entry.slx.solver },
            },
            recovery: null,
            blockResources,
            signal,
          })
          const result = `已临时导入 ${blockCount} 个模块和 ${edgeCount} 条连线`
          if (skippedBlocks.length || skippedEdges) {
            const names = skippedBlocks.slice(0, 5).join('、')
            const skipped = `${skippedBlocks.length} 个模块${names ? `（${names}${skippedBlocks.length > 5 ? '等' : ''}）` : ''}、${skippedEdges} 条连线`
            void messageApi.warning(`${result}，跳过 ${skipped}`)
          } else void messageApi.success(result)
          return
        }

        const { detail } = entry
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

  function importSlx(file: File) {
    const preview = {
      id: `slx-${crypto.randomUUID()}`,
      openingKey: SLX_IMPORT_KEY,
      file,
    }
    slxPreview.current = preview
    window.history.pushState({ linkSlxPreviewId: preview.id }, '')
    navigateTo(preview)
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
            onImportSlx={importSlx}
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
                !model.target.file &&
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
