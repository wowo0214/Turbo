import {
  ensureRoutingReady,
  getRoutingSession,
  routeEdgesImmediately,
} from 'libavoid-js/x6'
import { restoreBranchJoins } from '@/lib/graph/routing/orthogonal-branch'
import { flushGraphRendering } from '@/lib/graph/view/rendering'
import { useSubGraphStore } from '@/store/subGraphStore'
import { animateAutoArrange } from './auto-arrange-animation'
import { planAutoArrange, type ArrangeMethod } from './auto-arrange-layout'
import type { Graph } from '@antv/x6'

const arranging = new WeakSet<Graph>()

async function arrangeGraph(
  graph: Graph,
  method: ArrangeMethod,
  { animate = true, trackActiveLayer = true } = {},
) {
  if (graph.disposed || arranging.has(graph)) return false
  const nodes = graph.getNodes()
  if (!nodes.length) return false
  const edges = graph.getEdges()
  const layerId = trackActiveLayer
    ? useSubGraphStore.getState().currentGraphId
    : null
  const routing = getRoutingSession(graph)
  const revision = routing.revision

  arranging.add(graph)
  try {
    const [positions] = await Promise.all([
      planAutoArrange(nodes, edges, method),
      edges.length ? ensureRoutingReady() : undefined,
    ])
    // 子系统切换或编辑后，丢弃过期的排列结果。
    if (
      graph.disposed ||
      routing.revision !== revision ||
      (trackActiveLayer &&
        layerId !== useSubGraphStore.getState().currentGraphId) ||
      graph.getCellCount() !== nodes.length + edges.length ||
      graph.model.hasActiveBatch()
    )
      return false

    const offsets = new Map(
      [...positions].map(([node, { x, y }]) => {
        const before = node.getPosition()
        return [node, { x: before.x - x, y: before.y - y }]
      }),
    )
    graph.startBatch('auto-arrange')
    try {
      for (const [node, { x, y }] of positions) node.position(x, y)
      flushGraphRendering(graph)
      if (edges.length) {
        const joins = routeEdgesImmediately(graph, edges, {
          reason: 'arrange',
          force: true,
          repositionBranch: method !== 'grid',
        })
        flushGraphRendering(graph)
        if (joins?.size) restoreBranchJoins(graph, joins)
      }
    } finally {
      graph.stopBatch('auto-arrange')
    }
    const animationCompleted =
      !animate || (await animateAutoArrange(graph, offsets))
    return (
      animationCompleted &&
      !graph.disposed &&
      (!trackActiveLayer ||
        layerId === useSubGraphStore.getState().currentGraphId)
    )
  } finally {
    arranging.delete(graph)
  }
}

export { arrangeGraph }
export type { ArrangeMethod }
