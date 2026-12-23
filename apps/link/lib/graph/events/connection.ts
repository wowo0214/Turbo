import {
  captureEdgeRoutes,
  fallbackEdgeToManhattan,
  isCompleteNodeEdge,
  isRoutingReplay,
  routeEdge,
} from 'libavoid-js/x6'
import { syncEdgeAppearance } from '@/assets/x6Model'
import { createCommonService } from '@/lib/services/commonService'
import {
  isDraggingEdgeArrowhead,
  isReverseSourceDragEdge,
  NODE_REMOVAL_DETACH_OPTION,
} from '@/plugin/X6patch'
import type { Edge, EventArgs, Graph, Node } from '@antv/x6'

const commonService = createCommonService()

// ── Edge 基础状态：连接归一、marker、路由 ───────────────────────────────
function createEdgeConnectionHandlers(graph: Graph) {
  function captureRoute({ edge }: EventArgs['edge:mousedown']) {
    captureEdgeRoutes(graph, [edge])
  }

  function isReverseConnection(edge: Edge) {
    const srcCell = edge.getSourceCell() as Node | Edge | null
    const tgtCell = edge.getTargetCell() as Node | null
    if (!srcCell?.isNode() || !tgtCell?.isNode()) return false

    const srcGroup = commonService.getPortGroup(
      srcCell.getPort(edge.getSourcePortId()),
    )
    const tgtGroup = commonService.getPortGroup(
      tgtCell.getPort(edge.getTargetPortId()),
    )
    return srcGroup === 'in' && tgtGroup === 'out'
  }

  function edgeConnectedHandler({
    edge,
    currentCell,
  }: EventArgs['edge:connected']) {
    if (!currentCell || isRoutingReplay(graph)) return
    if (!edge.getSourceCell() || !edge.getTargetCell()) return

    if (isReverseConnection(edge)) {
      const source = edge.getSource()
      const target = edge.getTarget()
      edge.setSource(target)
      edge.setTarget(source)
    }
    syncEdgeAppearance(edge)
    if (edge.getSourceCell()?.isEdge()) {
      void routeEdge(edge, { reason: 'connect', normalizeBranch: true })
    } else if (!isReverseSourceDragEdge(edge)) {
      void routeEdge(edge, { reason: 'connect' })
    }
  }

  function edgeSourceChangedHandler({
    cell,
    options,
  }: EventArgs['cell:change:source']) {
    if (options.routingWrite || options.selection || isRoutingReplay(graph))
      return
    if (!cell.isEdge()) return
    if (cell.getData()?.edgeInsertionPreview === true) return
    syncEdgeAppearance(cell)
    if (options[NODE_REMOVAL_DETACH_OPTION]) return
    handleEdgeTerminalChanged(cell)
    // 反向预览线吸附到边时，复用选中态的 Outline。
    if (isReverseSourceDragEdge(cell)) {
      const selected = graph
        .getSelectedCells()
        .some((item) => item.id === cell.id)
      if (cell.getSourceCell()?.isEdge() && cell.getTargetCell()?.isNode()) {
        if (!selected) graph.resetSelection([cell])
      } else if (selected) {
        graph.resetSelection([])
      }
    }
  }
  function edgeTargetChangedHandler({
    cell,
    options,
  }: EventArgs['cell:change:target']) {
    if (options.routingWrite || options.selection || isRoutingReplay(graph))
      return
    if (!cell.isEdge()) return
    if (cell.getData()?.edgeInsertionPreview === true) return
    syncEdgeAppearance(cell)
    if (options[NODE_REMOVAL_DETACH_OPTION]) return
    handleEdgeTerminalChanged(cell)
  }

  function handleEdgeTerminalChanged(edge: Edge) {
    // Branch Edge 或 Preview Edge 使用曼哈顿路由
    if (
      isReverseSourceDragEdge(edge) ||
      (isDraggingEdgeArrowhead(edge) && edge.getSourceCell()?.isEdge()) ||
      !edge.getSourceCell() ||
      !edge.getTargetCell()
    ) {
      fallbackEdgeToManhattan(edge)
      return
    }
    // Edge 的 source/target 端口都已绑定，进行路由。
    if (
      isCompleteNodeEdge(edge) ||
      edge.getSourceCell()?.isEdge() ||
      edge.getTargetCell()?.isEdge()
    ) {
      void routeEdge(edge, { reason: 'terminal' })
      return
    }
    console.error('未考虑情况发生')
  }

  return {
    captureRoute,
    edgeConnectedHandler,
    edgeSourceChangedHandler,
    edgeTargetChangedHandler,
  }
}

export { createEdgeConnectionHandlers }
