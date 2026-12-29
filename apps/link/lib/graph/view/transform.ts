import {
  captureNodeRoutes,
  ensureRoutingReady,
  finishNodeRoutes,
  isRoutingNode,
  routeNodeEdges,
} from 'libavoid-js/x6'
import { getBlockDefaultWidth } from '@/lib/client/blocks'
import { createCommonService } from '@/lib/services/commonService'
import {
  currentNode,
  isTransforming,
  setCurrentNode,
  setIsTransforming,
} from '@/store/flags'
import type { EventArgs, Graph, Node } from '@antv/x6'

const commonService = createCommonService()

function getNodeResizeMinimum() {
  return getBlockDefaultWidth('MuxBlock') ?? 8
}

function createTransformHandlers(graph: Graph) {
  const transforming = new Set<Node>()

  function beginTransform({ node }: { node: Node }) {
    if (graph.disposed || !isRoutingNode(node) || transforming.has(node)) return
    captureNodeRoutes(graph, [node])
    transforming.add(node)
    graph.startBatch('transform-routing-node')
  }

  async function nodeResizedHandler({ node }: { node: Node }) {
    if (!isRoutingNode(node)) return
    try {
      if (!graph.disposed) {
        await routeNodeEdges(graph, [node], { reason: 'resize' })
      }
    } finally {
      if (!graph.disposed) finishNodeRoutes(graph, [node])
      if (transforming.delete(node) && !graph.disposed)
        graph.stopBatch('transform-routing-node')
    }
  }

  function onNodeResize(args: EventArgs['node:resize']) {
    beginTransform(args)
    // 更新 resize 标志位
    setIsTransforming(true)
  }

  function onNodeResizing({ node }: EventArgs['node:resizing']) {
    if (transforming.has(node))
      void routeNodeEdges(graph, [node], { reason: 'resize' })
  }

  function onNodeResized(args: EventArgs['node:resized']) {
    void nodeResizedHandler(args)
    setIsTransforming(false)
  }

  function onNodeRotate(args: EventArgs['node:rotate']) {
    beginTransform(args)
    setIsTransforming(true)
  }

  function onNodeRotated(args: EventArgs['node:rotated']) {
    void nodeResizedHandler(args)
    setIsTransforming(false)
  }

  function onNodeMouseEnter({ node }: EventArgs['node:mouseenter']) {
    if (graph.getConnectedEdges(node).length) {
      void ensureRoutingReady().catch(console.error)
    }
    graph.createTransformWidget(node)
  }

  // ── #5 Transform ──────────────────────────────────────────────────────────
  // onMouseMoveHandler 对鼠标移动的监听函数，控制 Transform 工具的显示和隐藏
  function onMouseMoveHandler(e: MouseEvent) {
    // 按键拖拽中，不处理 Transform 工具显示/隐藏
    if (e.buttons !== 0) return
    // #5.2 鼠标移动时，如果正在变换或鼠标在当前节点附近，则不清除变换工具
    if (
      isTransforming ||
      (currentNode && !commonService.isMouseOutCell(graph, e, currentNode, 10))
    )
      return
    graph.clearTransformWidgets()
    setCurrentNode(null)
    const node = commonService.getNodeAtPoint(graph, e)
    if (node) {
      setCurrentNode(node)
      graph.createTransformWidget(node)
    }
  }

  return {
    graph: {
      'node:mouseenter': onNodeMouseEnter,
      'node:resize': onNodeResize,
      'node:resizing': onNodeResizing,
      'node:resized': onNodeResized,
      'node:rotate': onNodeRotate,
      'node:rotated': onNodeRotated,
    },
    dom: { mousemove: onMouseMoveHandler },
    dispose() {
      if (!graph.disposed) {
        for (const node of transforming) {
          finishNodeRoutes(graph, [node])
          graph.stopBatch('transform-routing-node')
        }
      }
      transforming.clear()
      setIsTransforming(false)
      setCurrentNode(null)
    },
  }
}

export { createTransformHandlers, getNodeResizeMinimum }
