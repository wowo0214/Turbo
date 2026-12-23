import { normalizeGraphLabelFonts } from '@/lib/schemas/graph-model'
import type { Edge, Graph, Node, PointLike } from '@antv/x6'

const INSERT_PREVIEW = 'edgeInsertionPreview'

type EdgeInsertionPreview = {
  node: Node
  ownerWasInGraph: boolean
  targetEdge: Edge
  targetVisibility: string | undefined
  snapPoint: PointLike
  originalPosition?: PointLike
  positionBeforeSnap?: PointLike
  previewEdges: Edge[]
}

const edgeInsertionPreviews = new WeakMap<Graph, EdgeInsertionPreview>()

// 保留已提交图元，去掉插线手势在画布上的临时表现。
function captureCommittedGraph(graph: Graph): ReturnType<Graph['toJSON']> {
  const snapshot = normalizeGraphLabelFonts(graph.toJSON())
  const preview = edgeInsertionPreviews.get(graph)
  snapshot.cells = snapshot.cells.filter(
    (cell) => cell.data?.[INSERT_PREVIEW] !== true,
  )
  if (!preview) return snapshot

  const edgeId = preview.targetEdge.id
  const edge = snapshot.cells.find(({ id }) => id === edgeId)
  if (edge?.attrs?.line && graph.getCellById(edgeId) === preview.targetEdge) {
    const { line } = edge.attrs
    if (preview.targetVisibility === undefined) {
      delete line.visibility
      if (!Object.keys(line).length) delete edge.attrs.line
      if (!Object.keys(edge.attrs).length) delete edge.attrs
    } else {
      line.visibility = preview.targetVisibility
    }
  }

  if (
    preview.originalPosition &&
    graph.getCellById(preview.node.id) === preview.node
  ) {
    const node = snapshot.cells.find(({ id }) => id === preview.node.id)
    if (node) node.position = { ...preview.originalPosition }
  }
  return snapshot
}

export { captureCommittedGraph, edgeInsertionPreviews, INSERT_PREVIEW }
