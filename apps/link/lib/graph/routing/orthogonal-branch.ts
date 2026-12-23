import { isEqual } from 'lodash-es'
import { flushGraphRendering } from '@/lib/graph/view/rendering'
import type { SubGraphMap } from '@/lib/schemas/graph-model'
import type { Edge, EdgeView, Graph, PointLike } from '@antv/x6'

type EdgeSource = ReturnType<Edge['getSource']>
type ResolvedBranchSources = Map<
  string,
  {
    before: EdgeSource
    after: EdgeSource
  }
>

export function updateBranchViews(
  graph: Graph,
  edges: Iterable<Edge>,
  restoreJoin?: (edge: Edge, parent: Edge) => void,
) {
  const pending = new Set(edges)
  function update(edge: Edge) {
    if (!pending.delete(edge)) return
    const parent = edge.getSourceCell()
    if (!parent?.isEdge()) return
    update(parent)
    restoreJoin?.(edge, parent)
    const view = graph.findViewByCell(edge)
    if (view?.isEdgeView()) view.update()
  }
  pending.forEach(update)
}

export function restoreBranchJoins(
  graph: Graph,
  joins: ReadonlyMap<Edge, PointLike>,
) {
  // 跳线绘制完成后，用最终主干长度重新计算分支比例。
  updateBranchViews(graph, joins.keys(), (edge, parent) => {
    const view = graph.findViewByCell(parent)
    if (!view?.isEdgeView()) return
    const ratio = view.getClosestPointRatio(joins.get(edge)!)
    const path = 'source/anchor/args/ratio'
    if (
      ratio == null ||
      !Number.isFinite(ratio) ||
      edge.getPropByPath('source/anchor/name') !== 'ratio'
    )
      return
    if (ratio !== edge.getPropByPath(path))
      edge.setPropByPath(path, ratio, { routingWrite: true })
  })
  flushGraphRendering(graph)
}

export function resolveOrthogonalBranches(graph: Graph): ResolvedBranchSources {
  const branches = graph
    .getEdges()
    .filter((edge) => edge.getPropByPath('source/anchor/name') === 'orth')
  const resolved: ResolvedBranchSources = new Map()
  if (!branches.length) return resolved

  const pending = new Set(branches)
  const parents = new Set(branches.map((edge) => edge.getSourceCellId()))
  flushGraphRendering(graph)
  function resolve(edge: Edge) {
    if (!pending.delete(edge)) return
    const parent = edge.getSourceCell()
    if (!parent?.isEdge()) return
    resolve(parent)
    const branchView = graph.findViewByCell(edge) as EdgeView | null
    const parentView = graph.findViewByCell(parent) as EdgeView | null
    const anchor = branchView?.sourceAnchor
    if (!anchor || !parentView) return
    const ratio = parentView.getClosestPointRatio(anchor)
    if (ratio == null || !Number.isFinite(ratio)) return

    const before = edge.getSource()
    const after = { ...before, anchor: { name: 'ratio', args: { ratio } } }
    const options = { rewrite: true, undo: false, routingWrite: true }
    edge.setProp('source', after, options)
    resolved.set(edge.id, { before, after })
    if (parents.has(edge.id)) flushGraphRendering(graph)
  }
  branches.forEach(resolve)
  if (resolved.size) flushGraphRendering(graph)
  return resolved
}

export function withResolvedBranchSources(
  subGraphs: SubGraphMap,
  layerId: string,
  resolved: ResolvedBranchSources,
): SubGraphMap {
  const layer = subGraphs[layerId]
  if (!layer || !resolved.size) return subGraphs

  let changed = false
  const cells = layer.graphJson.cells.map((cell) => {
    const source = cell.shape === 'edge' && cell.id && resolved.get(cell.id)
    if (!source || !isEqual(cell.source, source.before)) return cell
    changed = true
    return {
      ...cell,
      source: source.after,
    }
  })
  if (!changed) return subGraphs
  return {
    ...subGraphs,
    [layerId]: { ...layer, graphJson: { ...layer.graphJson, cells } },
  }
}
