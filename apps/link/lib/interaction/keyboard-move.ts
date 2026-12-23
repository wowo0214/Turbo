import {
  captureEdgeRoutes,
  ensureRoutingReady,
  fallbackEdgeToManhattan,
  finishEdgeRoutes,
  routeEdgesImmediately,
} from 'libavoid-js/x6'
import { debounce } from 'lodash-es'
import type { Edge, Graph, Node } from '@antv/x6'

const activeKeyboardMoves = new WeakMap<Graph, () => void>()

function finishKeyboardMove(graph: Graph) {
  activeKeyboardMoves.get(graph)?.()
}

function createKeyboardMoveHandler(graph: Graph) {
  const movingEdges = new Set<Edge>()
  let routingFrame: number | undefined
  let prepareRouting: Promise<void> | undefined
  let routingReady = false

  function routeMovedEdges() {
    if (routingFrame !== undefined) cancelAnimationFrame(routingFrame)
    routingFrame = undefined
    if (graph.disposed) return
    const edges = [...movingEdges].filter((edge) => graph.hasCell(edge))
    if (!edges.length) return
    if (routingReady) {
      routeEdgesImmediately(graph, edges, { reason: 'node' })
    } else {
      edges.forEach((edge) => fallbackEdgeToManhattan(edge))
    }
  }

  function scheduleRouting() {
    routingFrame ??= requestAnimationFrame(routeMovedEdges)
  }

  function finish() {
    finishAfterIdle.cancel()
    activeKeyboardMoves.delete(graph)
    try {
      if (routingFrame !== undefined) routeMovedEdges()
    } finally {
      if (!graph.disposed) {
        finishEdgeRoutes(graph, [...movingEdges])
        graph.stopBatch('move')
      }
      movingEdges.clear()
    }
  }

  // 连续按方向键属于同一次移动，停止输入 700ms 后再结束 History batch。
  const finishAfterIdle = debounce(finish, 700)

  function move(nodes: Node[], { dx, dy }: { dx: number; dy: number }) {
    if (!activeKeyboardMoves.has(graph)) {
      activeKeyboardMoves.set(graph, finish)
      graph.startBatch('move')
    }

    const edges = new Set(
      nodes.flatMap((node) => graph.getConnectedEdges(node)),
    )
    const newEdges = [...edges].filter((edge) => !movingEdges.has(edge))
    captureEdgeRoutes(graph, newEdges, { gesture: true })
    newEdges.forEach((edge) => movingEdges.add(edge))

    nodes.forEach((node) => {
      const position = node.getPosition()
      node.setPosition(position.x + dx, position.y + dy)
    })

    if (edges.size) {
      if (!prepareRouting) {
        prepareRouting = ensureRoutingReady()
          .then(() => {
            routingReady = true
            if (!graph.disposed && movingEdges.size) scheduleRouting()
          })
          .catch((error: unknown) => {
            prepareRouting = undefined
            console.error(error)
          })
      }
      scheduleRouting()
    }
    finishAfterIdle()
  }

  function dispose() {
    finishAfterIdle.cancel()
    if (routingFrame !== undefined) cancelAnimationFrame(routingFrame)
    routingFrame = undefined
    if (activeKeyboardMoves.has(graph) && !graph.disposed) {
      finishEdgeRoutes(graph, [...movingEdges])
      graph.stopBatch('move')
    }
    movingEdges.clear()
    activeKeyboardMoves.delete(graph)
  }

  return { move, dispose }
}

export { createKeyboardMoveHandler, finishKeyboardMove }
