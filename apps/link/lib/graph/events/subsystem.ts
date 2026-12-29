import { StringExt } from '@antv/x6'
import { message } from 'antd'
import { getEdgeAppearanceAttrs } from '@/assets/x6Model'
import { withNodeGuard } from '@/hof/withNodeGuard'
import { getCatalogBlock } from '@/lib/client/blocks'
import { captureCommittedGraph } from '@/lib/graph/edge/committed-graph'
import { createCommonService } from '@/lib/services/commonService'
import { createInteractiveService } from '@/lib/services/interactiveService'
import { createSubsystemService } from '@/lib/services/subsystemService'
import { setPasteTarget } from '@/store/flags'
import {
  getSubGraphHistory,
  restoreSubGraphHistory,
  useSubGraphStore,
} from '@/store/subGraphStore'
import { useSubSystemTabStore } from '@/store/subSystemTabStore'
import type { GraphJSON } from '@/lib/schemas/graph-model'
import type { EventArgs, Graph, Node } from '@antv/x6'

const interactiveService = createInteractiveService()
const { isIONode } = createCommonService()
const {
  cancelParentSubsystemPortSync,
  hasSubsystemMask,
  invalidateSubsystemSnapshot,
  scheduleParentSubsystemPortSync,
  syncParentSubsystemSnapshot,
} = createSubsystemService()

function createDefaultSubsystemGraph(): GraphJSON | undefined {
  const inputBlock = getCatalogBlock('InBlock')
  const outputBlock = getCatalogBlock('OutBlock')
  if (!inputBlock || !outputBlock) return

  const input = interactiveService.createCatalogNode(
    structuredClone(inputBlock),
  )
  const output = interactiveService.createCatalogNode(
    structuredClone(outputBlock),
  )
  input.setPosition(0, 0)
  output.setPosition(240, 0)
  return {
    cells: [
      input.toJSON(),
      output.toJSON(),
      {
        id: StringExt.uuid(),
        shape: 'edge',
        source: { cell: input.id, port: 'o1' },
        target: { cell: output.id, port: 'i1' },
        attrs: getEdgeAppearanceAttrs(true, true),
      },
    ],
  }
}

// ── 子系统 ──────────────────────────────────────────────────────────
function createSubsystemHandlers(graph: Graph) {
  function maskClickHandler({ node, e }: EventArgs['node:click']) {
    const inMask = !!e.target.closest('[data-mask="subsystem"]')
    if (inMask) {
      useSubSystemTabStore.getState().navigateWithin(node.id)
    }
  }
  function onDoubleClick({ node, e }: EventArgs['node:dblclick']) {
    if ((e.target as Element).closest('foreignObject')) return
    if (hasSubsystemMask(node)) {
      // 已封装 → 打开子系统参数悬浮窗口
      interactiveService.openNodeParamWindow(node)
    } else {
      // 未封装 → 进入子系统
      useSubSystemTabStore.getState().navigateWithin(node.id)
      setPasteTarget(0, 30)
    }
  }
  function syncAddSubsystemHandler({ node, options }: EventArgs['node:added']) {
    const { currentGraphId, subGraphs, syncSubGraph, syncGraph } =
      useSubGraphStore.getState()
    if (subGraphs[node.id]) return
    const subGraphHistory = getSubGraphHistory(options)
    let reparentedIds: string[] = []
    if (subGraphHistory?.items[node.id]) {
      reparentedIds = restoreSubGraphHistory(subGraphHistory)
    } else {
      const addOptions = options as {
        stencil?: boolean
        defaultSubsystem?: boolean
      }
      const initialGraphJson =
        addOptions.stencil || addOptions.defaultSubsystem
          ? createDefaultSubsystemGraph()
          : undefined
      if (!syncSubGraph(node, 'add', initialGraphJson)) return
    }

    syncGraph(captureCommittedGraph(graph))
    const restoredSubGraphs = useSubGraphStore.getState().subGraphs
    const nestedReparentedIds = reparentedIds.filter(
      (id) => restoredSubGraphs[id].parentId !== currentGraphId,
    )
    for (const id of [node.id, ...nestedReparentedIds]) {
      void syncParentSubsystemSnapshot(
        id,
        restoredSubGraphs[id].graphJson,
        graph,
      ).catch((error: unknown) => {
        console.error(error)
        void message.error('子系统缩略图生成失败')
      })
    }
  }
  function syncRemoveSubsystemHandler({
    node,
    options,
  }: EventArgs['node:removed']) {
    if (options.ignore) return
    const { currentGraphId, subGraphs, syncSubGraph } =
      useSubGraphStore.getState()
    if (subGraphs[node.id]?.parentId !== currentGraphId) return
    const removedIds: string[] = []
    function collectRemovedIds(subGraphId: string) {
      const subGraph = subGraphs[subGraphId]
      if (!subGraph) return
      removedIds.push(subGraphId)
      subGraph.childrenIds.forEach(collectRemovedIds)
    }
    collectRemovedIds(node.id)
    removedIds.forEach(invalidateSubsystemSnapshot)
    if (!syncSubGraph(node, 'delete')) return
    useSubSystemTabStore.getState().removeHistory(removedIds)
  }
  function syncSubsystemNameHandler({ node }: EventArgs['node:change:attrs']) {
    useSubGraphStore
      .getState()
      .syncSubGraphName(node.id, node.attr<string>('label/text') ?? '')
  }

  // ── 子系统端口同步：内部 In/Out 节点变化 → 父级 Subsystem port ─────────────
  function schedulePortSync({ node }: { node: Node }) {
    if (!isIONode(node)) return
    scheduleParentSubsystemPortSync(graph)
  }

  return {
    onClick: withNodeGuard('subsystem', maskClickHandler),
    onDoubleClick,
    onAdd: withNodeGuard('subsystem', syncAddSubsystemHandler),
    onRemove: withNodeGuard('subsystem', syncRemoveSubsystemHandler),
    onAttrsChanged: withNodeGuard('subsystem', syncSubsystemNameHandler),
    schedulePortSync,
    dispose() {
      cancelParentSubsystemPortSync(graph)
    },
  }
}

export { createSubsystemHandlers }
