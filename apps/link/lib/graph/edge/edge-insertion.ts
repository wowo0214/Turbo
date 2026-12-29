import {
  captureEdgeRoutes,
  captureNodeRoutes,
  fallbackEdgeToManhattan,
  finishNodeRoutes,
  getPortRouteGeometry,
  isCompleteNodeEdge,
  isRoutingNode,
  routeEdges,
  routeNodeEdges,
} from 'libavoid-js/x6'
import { RED, SNAP_RADIUS } from '@/assets/constant'
import { previewLinkAttrs } from '@/assets/x6Model'
import {
  edgeInsertionPreviews,
  INSERT_PREVIEW,
} from '@/lib/graph/edge/committed-graph'
import {
  connectNearbyPreviewPorts,
  isConnectionValid,
} from '@/lib/graph/edge/connection'
import { createCommonService } from '@/lib/services/commonService'
import type { EdgeStyleData } from '@/assets/x6Model'
import type { Edge, EdgeView, EventArgs, Graph, Node } from '@antv/x6'
/**
 * Edge-Insertion Service
 * @description 将模块插入到两条连线之间的进行连接。提供预览和提交功能。
 * @author codex
 */
const commonService = createCommonService()
const INSERT_PREVIEW_TERMINALS = 'edgeInsertionPreviewTerminals'

type Point = { x: number; y: number }

function isPreviewEdge(edge: Edge) {
  return edge.getData()?.[INSERT_PREVIEW] === true
}

function getInsertPorts(graph: Graph, node: Node) {
  const inputPorts = node
    .getPorts()
    .filter((port) => commonService.getPortGroup(port) === 'in')
  const outputPorts = node
    .getPorts()
    .filter((port) => commonService.getPortGroup(port) === 'out')
  if (inputPorts.length !== 1 || outputPorts.length !== 1) return null

  if (graph.getCellById(node.id) === node) {
    const occupied = graph
      .getConnectedEdges(node)
      .some((edge) => !isPreviewEdge(edge))
    if (occupied) return null
  }

  const inputPortId = inputPorts[0].id
  const outputPortId = outputPorts[0].id
  if (!inputPortId || !outputPortId) return null
  return { inputPortId, outputPortId }
}

function canInsertNodeOnEdge(graph: Graph, node: Node) {
  return getInsertPorts(graph, node) !== null
}

function hasBranch(graph: Graph, targetEdge: Edge) {
  return graph
    .getEdges()
    .some(
      (edge) =>
        edge.id !== targetEdge.id &&
        !isPreviewEdge(edge) &&
        (edge.getSourceCellId() === targetEdge.id ||
          edge.getTargetCellId() === targetEdge.id),
    )
}

function isInsertTargetValid(
  graph: Graph,
  node: Node,
  edge: Edge,
  inputPortId: string,
  outputPortId: string,
) {
  if (isPreviewEdge(edge)) return false
  if (edge.getAttrs()?.line?.stroke === RED) return false
  if (!isCompleteNodeEdge(edge) || hasBranch(graph, edge)) return false

  const sourceNode = edge.getSourceCell() as Node
  const targetNode = edge.getTargetCell() as Node
  const sourcePortId = edge.getSourcePortId()
  const targetPortId = edge.getTargetPortId()
  if (!sourcePortId || !targetPortId) return false
  if (commonService.getPortGroup(sourceNode.getPort(sourcePortId)) !== 'out')
    return false
  if (commonService.getPortGroup(targetNode.getPort(targetPortId)) !== 'in')
    return false

  return (
    isConnectionValid(
      graph,
      sourceNode,
      sourcePortId,
      node,
      inputPortId,
      edge,
    ) &&
    isConnectionValid(graph, node, outputPortId, targetNode, targetPortId, edge)
  )
}

function getPreviewTerminal(node: Node, portId: string) {
  const geometry = getPortRouteGeometry(node, portId)
  if (!geometry) throw new Error(`Port geometry is missing: ${portId}`)
  const bbox = node.getBBox().bbox(node.getAngle())
  return {
    nodeId: node.id,
    portId,
    normal: geometry.normal,
    direction: geometry.direction,
    bbox: {
      x: bbox.x,
      y: bbox.y,
      width: bbox.width,
      height: bbox.height,
    },
  }
}

function getPreviewPortPoint(node: Node, portId: string) {
  const geometry = getPortRouteGeometry(node, portId)
  if (!geometry) throw new Error(`Port geometry is missing: ${portId}`)
  return geometry.point
}

function snapNode(node: Node, point: Point, recordPosition = false) {
  const size = node.getSize()
  const position = { x: point.x - size.width / 2, y: point.y - size.height / 2 }
  const previous = node.getPosition()
  if (position.x === previous.x && position.y === previous.y) return
  node.setPosition(position, {
    ignore: true,
    undo: recordPosition,
  })
  return previous
}

function clearEdgeInsertionPreview(graph: Graph, ownerNodeId?: string) {
  const state = edgeInsertionPreviews.get(graph)
  if (!state) return
  if (ownerNodeId && state.node.id !== ownerNodeId) return
  try {
    if (!graph.disposed) {
      state.targetEdge.attr('line/visibility', state.targetVisibility ?? null, {
        dirty: state.targetVisibility === undefined,
        ignore: true,
        undo: false,
      })
      graph.removeCells(state.previewEdges, { ignore: true, undo: false })
    }
  } finally {
    edgeInsertionPreviews.delete(graph)
  }
}

function createPreview(
  graph: Graph,
  node: Node,
  targetEdge: Edge,
  snapPoint: Point,
  inputPortId: string,
  outputPortId: string,
  originalPosition?: Point,
) {
  const positionBeforeSnap = snapNode(node, snapPoint)
  const nodeInGraph = graph.getCellById(node.id) === node
  const inputTerminal = nodeInGraph
    ? { cell: node.id, port: inputPortId }
    : getPreviewPortPoint(node, inputPortId)
  const outputTerminal = nodeInGraph
    ? { cell: node.id, port: outputPortId }
    : getPreviewPortPoint(node, outputPortId)

  const targetVisibility = targetEdge.attr<string | undefined>(
    'line/visibility',
  )
  targetEdge.attr('line/visibility', 'hidden', {
    ignore: true,
    undo: false,
  })
  // 两条拆分预览 Edge 都写入 data.edgeInsertionPreview。路由层据此将它们
  // 与普通红色拉线预览区分，并允许这两条完整预览线参与 Avoid 路由。
  const upstream = graph.addEdge(
    {
      source: targetEdge.getSource(),
      target: inputTerminal,
      data: {
        [INSERT_PREVIEW]: true,
        ...(nodeInGraph
          ? {}
          : {
              [INSERT_PREVIEW_TERMINALS]: {
                target: getPreviewTerminal(node, inputPortId),
              },
            }),
      },
      ...previewLinkAttrs,
    },
    { ignore: true, undo: false },
  )
  const downstream = graph.addEdge(
    {
      source: outputTerminal,
      target: targetEdge.getTarget(),
      data: {
        [INSERT_PREVIEW]: true,
        ...(nodeInGraph
          ? {}
          : {
              [INSERT_PREVIEW_TERMINALS]: {
                source: getPreviewTerminal(node, outputPortId),
              },
            }),
      },
      ...previewLinkAttrs,
    },
    { ignore: true, undo: false },
  )
  fallbackEdgeToManhattan(upstream)
  fallbackEdgeToManhattan(downstream)

  edgeInsertionPreviews.set(graph, {
    node,
    ownerWasInGraph: nodeInGraph,
    targetEdge,
    targetVisibility,
    snapPoint,
    originalPosition,
    positionBeforeSnap,
    previewEdges: [upstream, downstream],
  })
  // 原 Edge 保持隐藏且不参与本轮路由；两条 insertion 预览 Edge 作为特例
  // 进入 Avoid，因此预览与松手后生成的正式 Edge 使用同一套路由规则。
  void routeEdges(graph, [upstream, downstream], { reason: 'preview' })
}

function updateEdgeInsertionPreview(
  graph: Graph,
  node: Node,
  originalPosition?: Point,
) {
  const point = node.getBBox().getCenter()
  const nodeInGraph = graph.getCellById(node.id) === node
  const existingPreview = edgeInsertionPreviews.get(graph)

  // Stencil 拖拽节点不属于 targetGraph。它的 move/cleanup 事件可能与画布
  // 右键复制的拖拽事件交错，但不能因此清理另一个节点持有的预览。
  if (existingPreview && existingPreview.node.id !== node.id && !nodeInGraph) {
    return false
  }

  const ports = getInsertPorts(graph, node)
  if (!ports) {
    clearEdgeInsertionPreview(graph)
    return false
  }

  const candidates = graph
    .getEdges()
    .filter((edge) => !isPreviewEdge(edge) && isCompleteNodeEdge(edge))
    .map((edge) => {
      const view = graph.findViewByCell(edge) as EdgeView | null
      const closest = view?.getClosestPoint(point)
      return closest
        ? { edge, closest, distance: closest.distance(point) }
        : null
    })
    .filter(
      (candidate): candidate is NonNullable<typeof candidate> =>
        candidate != null && candidate.distance <= SNAP_RADIUS,
    )
    .sort((a, b) => a.distance - b.distance)

  if (!candidates.length) {
    clearEdgeInsertionPreview(graph)
    return false
  }

  const current = existingPreview
  const currentCandidate =
    current?.node.id === node.id
      ? candidates.find((item) => item.edge.id === current.targetEdge.id)
      : undefined
  if (current && currentCandidate) {
    current.snapPoint = currentCandidate.closest
    current.positionBeforeSnap =
      snapNode(node, currentCandidate.closest) ?? current.positionBeforeSnap
    if (!nodeInGraph) {
      current.previewEdges[0].setTarget(
        getPreviewPortPoint(node, ports.inputPortId),
        {
          ignore: true,
          undo: false,
        },
      )
      current.previewEdges[0].setData(
        {
          [INSERT_PREVIEW]: true,
          [INSERT_PREVIEW_TERMINALS]: {
            target: getPreviewTerminal(node, ports.inputPortId),
          },
        },
        { ignore: true, undo: false },
      )
      current.previewEdges[1].setSource(
        getPreviewPortPoint(node, ports.outputPortId),
        {
          ignore: true,
          undo: false,
        },
      )
      current.previewEdges[1].setData(
        {
          [INSERT_PREVIEW]: true,
          [INSERT_PREVIEW_TERMINALS]: {
            source: getPreviewTerminal(node, ports.outputPortId),
          },
        },
        { ignore: true, undo: false },
      )
      fallbackEdgeToManhattan(current.previewEdges[0])
      fallbackEdgeToManhattan(current.previewEdges[1])
    }
    void routeEdges(graph, current.previewEdges, { reason: 'preview' })
    return true
  }

  clearEdgeInsertionPreview(graph)
  const candidate = candidates.find((item) =>
    isInsertTargetValid(
      graph,
      node,
      item.edge,
      ports.inputPortId,
      ports.outputPortId,
    ),
  )
  if (!candidate) {
    return false
  }
  createPreview(
    graph,
    node,
    candidate.edge,
    candidate.closest,
    ports.inputPortId,
    ports.outputPortId,
    originalPosition,
  )
  return true
}

async function commitEdgeInsertion(graph: Graph, node: Node) {
  if (graph.disposed) {
    clearEdgeInsertionPreview(graph)
    return false
  }
  const state = edgeInsertionPreviews.get(graph)
  if (!state) return false
  if (state.node.id !== node.id && state.ownerWasInGraph) return false
  if (graph.getCellById(state.targetEdge.id) !== state.targetEdge) {
    clearEdgeInsertionPreview(graph)
    return false
  }

  clearEdgeInsertionPreview(graph)
  const ports = getInsertPorts(graph, node)
  if (!ports) return false
  if (
    !isInsertTargetValid(
      graph,
      node,
      state.targetEdge,
      ports.inputPortId,
      ports.outputPortId,
    )
  ) {
    return false
  }

  const source = {
    cell: state.targetEdge.getSourceCellId()!,
    port: state.targetEdge.getSourcePortId()!,
  }
  const lineStyle = state.targetEdge.getData<EdgeStyleData>()?.lineStyle
  let upstream: Edge
  graph.startBatch('insert-node-on-edge')
  captureEdgeRoutes(graph, [state.targetEdge])
  try {
    const positionChanged = snapNode(node, state.snapPoint, true)
    if (!positionChanged && state.ownerWasInGraph && state.positionBeforeSnap) {
      // 预览已到达吸附点时，从吸附前的位置记录最终变化。
      node.setPosition(state.positionBeforeSnap, { silent: true })
      snapNode(node, state.snapPoint, true)
    }
    state.targetEdge.setSource({ cell: node.id, port: ports.outputPortId })
    upstream = graph.addEdge({
      source,
      ...previewLinkAttrs,
      ...(lineStyle ? { data: { lineStyle } } : {}),
    })
    upstream.setTarget({ cell: node.id, port: ports.inputPortId })
    await routeEdges(graph, [upstream, state.targetEdge], { reason: 'insert' })
  } finally {
    if (!graph.disposed) graph.stopBatch('insert-node-on-edge')
  }
  return true
}

function createNodeDragHandlers(graph: Graph) {
  const movingRoutingNodes = new Set<Node>()
  const dragPositions = new Map<string, { initial: Point; last: Point }>()

  // ── 拖放模块到 Edge：预览并拆分连接 ────────────────────────────────────────
  function nodeMovingHandler({ node }: EventArgs['node:moving']) {
    if (graph.disposed || !isRoutingNode(node)) return
    if (!movingRoutingNodes.has(node)) {
      movingRoutingNodes.add(node)
      graph.startBatch('move-routing-node')
    }
    updateEdgeInsertionPreview(graph, node, dragPositions.get(node.id)?.initial)
  }

  async function nodeMovedHandler({ node }: EventArgs['node:moved']) {
    if (graph.disposed || !isRoutingNode(node)) return
    const hadBatch = movingRoutingNodes.delete(node)
    try {
      const committed = await commitEdgeInsertion(graph, node)
      if (graph.disposed) return
      connectNearbyPreviewPorts(graph, node)
      if (!committed) await routeNodeEdges(graph, [node])
    } finally {
      if (!graph.disposed) {
        finishNodeRoutes(graph, [node])
        if (hadBatch) {
          graph.stopBatch('move-routing-node')
        }
      }
    }
  }

  async function nodeAddedHandler({ node, options }: EventArgs['node:added']) {
    if (graph.disposed || !options.stencil || !isRoutingNode(node)) return
    const committed = await commitEdgeInsertion(graph, node)
    if (graph.disposed) return
    connectNearbyPreviewPorts(graph, node)
    if (!committed) await routeNodeEdges(graph, [node])
  }

  // ── Node 移动时重新巡线 ───────────────────────────────────────────────────
  function nodeMoveHandler({ node }: EventArgs['node:move']) {
    captureNodeRoutes(graph, [node])
    const position = node.getPosition()
    dragPositions.set(node.id, { initial: position, last: position })
  }

  function nodeMouseMoveHandler({ node }: EventArgs['node:mousemove']) {
    const drag = dragPositions.get(node.id)
    if (!drag || !isRoutingNode(node)) return
    const position = node.getPosition()
    if (drag.last.x === position.x && drag.last.y === position.y) return
    drag.last = position
    // Snapline 在 node:mousemove 中调整吸附位置，路由必须读取调整后的坐标。
    // 未连接的单输入单输出模块可能要插入 Edge。拖动期间必须保持正式
    // Edge 原路线不动，否则全局避障会先把 Edge 绕开，永远无法进入吸附范围。
    // 命中后仅由 insertion service 触发预览 Edge 的 Avoid 路由。
    if (canInsertNodeOnEdge(graph, node)) return
    void routeNodeEdges(graph, [node])
  }

  return {
    insertion: {
      nodeMovingHandler,
      nodeMovedHandler,
      nodeAddedHandler,
      dispose() {
        clearEdgeInsertionPreview(graph)
        if (!graph.disposed) {
          for (const node of movingRoutingNodes) {
            finishNodeRoutes(graph, [node])
            graph.stopBatch('move-routing-node')
          }
        }
        movingRoutingNodes.clear()
        dragPositions.clear()
      },
    },
    routes: {
      nodeMoveHandler,
      nodeMouseMoveHandler,
      nodeMovedHandler({ node }: EventArgs['node:moved']) {
        dragPositions.delete(node.id)
      },
    },
  }
}

export {
  clearEdgeInsertionPreview,
  commitEdgeInsertion,
  createNodeDragHandlers,
  updateEdgeInsertionPreview,
}
