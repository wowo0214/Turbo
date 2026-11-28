import { isEqual } from 'lodash-es'
import { flushGraphRendering } from '@/lib/graph/rendering'
import type { SubGraphMap } from '@/lib/schemas/graph-model'
import type { Edge, EdgeView, Graph, PointLike } from '@antv/x6'

type EdgeSource = ReturnType<Edge['getSource']>
type ResolvedBranchSources = Map<
  string,
  {
    before: EdgeSource
    after: EdgeSource
    vertices?: { before: PointLike[]; after: PointLike[] }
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

function alignDeparture(
  vertices: PointLike[],
  join: PointLike,
  actualJoin: PointLike,
  target: PointLike | undefined,
) {
  const first = vertices[0]
  if (!first) return

  const axis =
    Math.abs(first.x - join.x) < Math.abs(first.y - join.y) ? 'x' : 'y'
  const original = first[axis]
  const coordinate = actualJoin[axis]
  if (original === coordinate) return

  const turn = vertices.findIndex((vertex) => vertex[axis] !== original)
  const straightCount = turn < 0 ? vertices.length : turn
  const after = vertices.map((vertex, index) =>
    index < straightCount ? { ...vertex, [axis]: coordinate } : vertex,
  )
  if (
    turn < 0 &&
    target &&
    Math.abs(target[axis] - original) < 0.02 &&
    target[axis] !== coordinate
  ) {
    after.push(vertices.at(-1)!)
  }
  return { before: vertices, after }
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
    const join = edge.getPropByPath<PointLike | undefined>(
      'source/anchor/args/slxJoin',
    )
    const anchor = join ?? branchView?.sourceAnchor
    if (!anchor || !parentView) return
    const ratio = parentView.getClosestPointRatio(anchor)
    if (ratio == null || !Number.isFinite(ratio)) return

    const before = edge.getSource()
    const after = { ...before, anchor: { name: 'ratio', args: { ratio } } }
    const actualJoin = join && parentView.getPointAtRatio(ratio)?.round(2)
    const vertices =
      join && actualJoin
        ? alignDeparture(
            edge.getVertices(),
            join,
            actualJoin,
            branchView?.targetAnchor,
          )
        : undefined
    const options = { rewrite: true, undo: false, routingWrite: true }
    edge.setProp('source', after, options)
    if (vertices) edge.setVertices(vertices.after, options)
    resolved.set(edge.id, { before, after, vertices })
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
    if (
      source.vertices &&
      !isEqual(cell.vertices ?? [], source.vertices.before)
    )
      return cell
    changed = true
    return {
      ...cell,
      source: source.after,
      ...(source.vertices && { vertices: source.vertices.after }),
    }
  })
  if (!changed) return subGraphs
  return {
    ...subGraphs,
    [layerId]: { ...layer, graphJson: { ...layer.graphJson, cells } },
  }
}
