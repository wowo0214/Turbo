import { App as AntdApp, ConfigProvider } from 'antd'
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import intl from 'react-intl-universal'
import enUS from '@/assets/i18n/en-US.json'
import zhCN from '@/assets/i18n/zh-CN.json'
import zhTW from '@/assets/i18n/zh-TW.json'
import { useGraphListener } from '@/hooks/useGraphListener'
import { useGraphViewport } from '@/hooks/useGraphViewport'
import { useModelAutosave } from '@/hooks/useModelAutosave'
import { useScrollListener } from '@/hooks/useScrollListener'
import {
  resolveOrthogonalBranches,
  withResolvedBranchSources,
} from '@/lib/graph/routing/orthogonal-branch'
import { createAndSetupGraph } from '@/lib/graph/setup'
import { createSubsystemService } from '@/lib/services/subsystemService'
import { registerModelState } from '@/lib/mcp/model-state'
import {
  leaveActiveModelDraft,
  removeModelAutosave,
} from '@/lib/model/autosave'
import { useNcslabContextStore } from '@/store/ncslabContextStore'
import { useGraphStore } from '@/store/graphStore'
import { useInterpreterStore } from '@/store/interpreterStore'
import { useSubGraphStore } from '@/store/subGraphStore'
import { useSubSystemTabStore } from '@/store/subSystemTabStore'
import { DiagramCanvas } from './canvas/DiagramCanvas'
import { PanelSplitter } from './canvas/PanelSplitter'
import { ModelRecoveryDialog } from './ModelRecoveryDialog'
import { ScopeWindow } from './solver/ScopeWindow'
import { StencilLayout } from './stencil/StencilLayout'
import { WorkspaceLoadingBoundary } from './WorkspaceLoadingBoundary'
import type { BlockResources } from '@/lib/client/blocks'
import type { ModelAutosaveInfo } from '@/lib/model/autosave'
import type {
  EntryGraphModel,
  InterpreterConfig,
} from '@/lib/schemas/graph-model'
import './BlockDiagram.css'

// react-intl-universal 文案切换
const locales = { 'en-US': enUS, 'zh-CN': zhCN, 'zh-TW': zhTW }
// 异步加载当前语言环境的文案，默认使用中文
void intl.init({ currentLocale: 'zh-CN', locales })

const SPLITTER_THEME = {
  token: {
    colorPrimary: '#1890ff',
  },
  components: {
    Splitter: {
      splitBarSize: 4,
      splitTriggerSize: 12,
      splitBarDraggableSize: 80,
    },
  },
}

type BlockDiagramProps = {
  initialModel: EntryGraphModel
  modelId: number | string
  modelName: string
  initialConfig: InterpreterConfig
  recovery: ModelAutosaveInfo | null
  lastUpdate: string
  canPersist: boolean
  blockResources: BlockResources
  onCatalogLoadError: (error: unknown) => void
  onReady: () => void
  onModelSaved: () => void
  onReturn: () => void
  visible: boolean
}

/**
 * @description 图编辑入口
 * @returns
 */
function DiagramWorkspace({
  initialModel,
  modelId,
  modelName,
  initialConfig,
  recovery,
  lastUpdate,
  canPersist,
  blockResources,
  onCatalogLoadError,
  onReady,
  onModelSaved,
  onReturn,
  visible,
}: BlockDiagramProps) {
  const { message } = AntdApp.useApp()
  const paperContainerRef = useRef<HTMLDivElement>(null)
  const [stencilReady, setStencilReady] = useState(false)
  const [choice, setRecoveryChoice] = useState<'database' | 'autosave' | null>(
    null,
  )
  const restoredContent = choice === 'autosave' ? recovery?.content : undefined
  const displayedModel = restoredContent?.graphModel ?? initialModel
  const displayedConfig = restoredContent?.config ?? initialConfig
  const recoveryPending = recovery != null && choice == null

  useGraphListener()
  useScrollListener(paperContainerRef)
  useLayoutEffect(() => {
    const container = paperContainerRef.current
    if (!container) return
    /** 在挂载的容器上创建 Graph 并完成所有初始化 */
    const graph = createAndSetupGraph(
      container,
      useGraphStore.getState().setZoom,
    )
    useGraphStore.setState({ graph })
    /** 销毁 Graph 实例 */
    return () => {
      if (useGraphStore.getState().graph === graph) {
        leaveActiveModelDraft()
        useGraphStore.setState(useGraphStore.getInitialState())
      }
      graph.dispose()
    }
  }, [])
  useLayoutEffect(() => {
    const graph = useGraphStore.getState().graph
    if (!graph) return

    createSubsystemService().loadEntryGraphModel(
      {
        ...displayedModel,
        catalogVersion: displayedModel.catalogVersion ?? blockResources.version,
      },
      graph,
    )
    if (!modelName) throw new Error('模型详情缺少 modelName')
    useSubGraphStore.setState({ modelName })
    useInterpreterStore.getState().setConfig(displayedConfig)
    const layerId = displayedModel.currentGraphId
    graph.fromJSON(displayedModel.subGraphs[layerId].graphJson)
    const resolved = resolveOrthogonalBranches(graph)
    if (resolved.size) {
      useSubGraphStore.setState(({ subGraphs }) => ({
        subGraphs: withResolvedBranchSources(subGraphs, layerId, resolved),
      }))
    }
    useSubSystemTabStore.getState().resetForModel(layerId)
    useSubGraphStore.getState().markSaved({
      graphModel: {
        ...initialModel,
        catalogVersion: initialModel.catalogVersion ?? blockResources.version,
        subGraphs: withResolvedBranchSources(
          initialModel.subGraphs,
          layerId,
          resolved,
        ),
      },
      config: initialConfig,
    })
  }, [
    blockResources.version,
    displayedConfig,
    displayedModel,
    initialConfig,
    initialModel,
    modelId,
    modelName,
  ])
  // 在上面的模型加载 layout effect 之后安排画布适应。
  const graphLoadingStage = useGraphViewport(stencilReady, displayedModel)
  const workspaceStage = stencilReady ? graphLoadingStage : 'initializing'
  useModelAutosave({
    active: canPersist && workspaceStage === 'ready' && !recoveryPending,
    modelId,
    databaseRevision: lastUpdate,
    revision: choice === 'autosave' ? recovery?.baseRevision : lastUpdate,
    observedDraft: choice === 'autosave' ? (recovery ?? undefined) : undefined,
  })
  const notifyReady = useEffectEvent(onReady)
  useEffect(() => {
    if (workspaceStage === 'ready') notifyReady()
  }, [workspaceStage])
  useEffect(() => {
    const graph = useGraphStore.getState().graph
    if (visible && workspaceStage === 'ready' && !recoveryPending && graph)
      return registerModelState(graph, modelId, modelName, canPersist)
  }, [visible, workspaceStage, recoveryPending, modelId, modelName, canPersist])

  function chooseRecovery(source: 'database' | 'autosave') {
    if (!recovery) return
    try {
      if (source === 'database') {
        const userId = useNcslabContextStore.getState().context?.user.id
        if (userId == null) throw new Error('缺少用户上下文')
        removeModelAutosave(userId, modelId, recovery.id)
      }
      setRecoveryChoice(source)
    } catch (error) {
      message.error(error instanceof Error ? error.message : String(error))
    }
  }

  return (
    <WorkspaceLoadingBoundary
      stage={workspaceStage}
      showInitializingStage={false}
    >
      <PanelSplitter
        variant="workspace"
        stencil={
          <StencilLayout
            blockResources={blockResources}
            onReady={() => setStencilReady(true)}
            onLoadError={onCatalogLoadError}
          />
        }
        canvas={
          <>
            {/* 画布区域 */}
            <DiagramCanvas
              paperContainerRef={paperContainerRef}
              modelId={modelId}
              canPersist={canPersist}
              onModelSaved={onModelSaved}
              onReturn={onReturn}
            />
            <ScopeWindow />
          </>
        }
      />
      {recovery && (
        <ModelRecoveryDialog
          open={visible && workspaceStage === 'ready' && recoveryPending}
          autosave={recovery}
          lastUpdate={lastUpdate}
          onChoose={chooseRecovery}
        />
      )}
    </WorkspaceLoadingBoundary>
  )
}

function BlockDiagram(props: BlockDiagramProps) {
  return (
    <ConfigProvider
      theme={SPLITTER_THEME}
      tooltip={{ trigger: ['hover', 'focus'] }}
    >
      <AntdApp component={false}>
        <DiagramWorkspace {...props} />
      </AntdApp>
    </ConfigProvider>
  )
}

export default BlockDiagram
