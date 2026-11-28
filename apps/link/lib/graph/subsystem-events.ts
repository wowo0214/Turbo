import { message } from 'antd'
import subsystemDefaultGraph from '@/assets/subsystemDefaultGraph.json'
import { withNodeGuard } from '@/hof/withNodeGuard'
import { captureCommittedGraph } from '@/lib/graph/committed-graph'
import {
  cancelParentSubsystemPortSync,
  hasSubsystemMask,
  invalidateSubsystemSnapshot,
  isIONode,
  scheduleParentSubsystemPortSync,
  syncParentSubsystemSnapshot,
} from '@/lib/graph/subsystem'
import { createInteractiveService } from '@/lib/interaction/interactive'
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
    if (options.ignore && subGraphs[node.id]) return
    const subGraphHistory = getSubGraphHistory(options)
    let reparentedIds: string[] = []
    if (subGraphHistory?.items[node.id]) {
      reparentedIds = restoreSubGraphHistory(subGraphHistory)
    } else {
      const initialGraphJson = options.stencil
        ? (subsystemDefaultGraph as unknown as GraphJSON)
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
