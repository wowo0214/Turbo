import {
  ARRANGE_EDGE_TO_NODE_GAP,
  getPortRouteGeometry,
  ROUTE_SPACING,
} from 'libavoid-js/x6'
import type { Edge, Node, PointLike, Rectangle } from '@antv/x6'
import type { GraphLabel, NodeLabel } from '@dagrejs/dagre'
import type { LayoutOptions } from 'elkjs/lib/elk.bundled.js'

export type ArrangeMethod = 'grid' | 'dagre' | 'elk' | 'signal'

type LayoutNode = {
  node: Node
  position: PointLike
  bounds: Rectangle
}

type LayoutTerminal = { node: Node; port: string }
type LayoutEdge = {
  id: string
  source: LayoutTerminal
  target: LayoutTerminal
}

const { edgeToEdgeGap, stubSize } = ROUTE_SPACING
const NODE_GAP = 2 * ARRANGE_EDGE_TO_NODE_GAP + edgeToEdgeGap
const LAYER_GAP = NODE_GAP + 2 * stubSize
const elkSpacing = {
  'elk.spacing.nodeNode': String(NODE_GAP),
  'elk.layered.spacing.nodeNodeBetweenLayers': String(LAYER_GAP),
  'elk.spacing.edgeNode': String(ARRANGE_EDGE_TO_NODE_GAP),
  'elk.layered.spacing.edgeNodeBetweenLayers': String(ARRANGE_EDGE_TO_NODE_GAP),
  'elk.spacing.edgeEdge': String(edgeToEdgeGap),
  'elk.layered.spacing.edgeEdgeBetweenLayers': String(edgeToEdgeGap),
}
const elkPortSide = {
  left: 'WEST',
  right: 'EAST',
  top: 'NORTH',
  bottom: 'SOUTH',
}

function resolveTerminal(edge: Edge, end: 'source' | 'target') {
  const visited = new Set<Edge>()
  let current = edge
  while (!visited.has(current)) {
    visited.add(current)
    const cell =
      end === 'source' ? current.getSourceCell() : current.getTargetCell()
    if (cell?.isNode()) {
      const port =
        end === 'source' ? current.getSourcePortId() : current.getTargetPortId()
      return { node: cell, port }
    }
    if (!cell?.isEdge()) return
    current = cell
  }
}

function planGrid(nodes: LayoutNode[], origin: PointLike) {
  const columns = Math.ceil(Math.sqrt(nodes.length))
  const columnWidth = Math.max(...nodes.map(({ node }) => node.getSize().width))
  const rowHeight = Math.max(...nodes.map(({ node }) => node.getSize().height))
  const ordered = [...nodes].sort(
    ({ position: a }, { position: b }) => a.y - b.y || a.x - b.x,
  )
  return new Map(
    ordered.map(({ node }, index) => [
      node,
      {
        x: origin.x + (index % columns) * (columnWidth + 80),
        y: origin.y + Math.floor(index / columns) * (rowHeight + 80),
      },
    ]),
  )
}

async function planDagre(nodes: LayoutNode[], edges: LayoutEdge[]) {
  const { graphlib, layout } = await import('@dagrejs/dagre')
  const graph = new graphlib.Graph<GraphLabel, NodeLabel>({ multigraph: true })
  graph.setGraph({
    rankdir: 'LR',
    nodesep: NODE_GAP + edgeToEdgeGap,
    // Dagre 的列间距多预留一条布线通道。
    ranksep: LAYER_GAP + edgeToEdgeGap,
    edgesep: edgeToEdgeGap,
  })
  graph.setDefaultEdgeLabel(() => ({}))
  for (const { node, bounds } of nodes) {
    graph.setNode(node.id, { width: bounds.width, height: bounds.height })
  }
  for (const { id, source, target } of edges) {
    graph.setEdge(source.node.id, target.node.id, {}, id)
  }
  layout(graph)
  return new Map(
    nodes.map(({ node, bounds }) => {
      const { x = NaN, y = NaN } = graph.node(node.id) ?? {}
      return [node.id, { x: x - bounds.width / 2, y: y - bounds.height / 2 }]
    }),
  )
}

async function planElk(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
  options?: LayoutOptions,
) {
  const nodeId = (node: Node) => `node:${node.id}`
  const portId = (node: Node, port: string) =>
    `port:${JSON.stringify([node.id, port])}`
  const children = nodes.map(({ node, bounds }) => ({
    id: nodeId(node),
    width: bounds.width,
    height: bounds.height,
    layoutOptions: { 'elk.portConstraints': 'FIXED_POS' },
    ports: node.getPorts().flatMap(({ id }) => {
      const geometry = id && getPortRouteGeometry(node, id)
      if (!geometry) return []
      return [
        {
          id: portId(node, id),
          x: geometry.point.x - bounds.x,
          y: geometry.point.y - bounds.y,
          width: 0,
          height: 0,
          layoutOptions: { 'elk.port.side': elkPortSide[geometry.direction] },
        },
      ]
    }),
  }))
  const portIds = new Set(
    children.flatMap(({ ports }) => ports.map(({ id }) => id)),
  )
  const terminalId = ({ node, port }: LayoutTerminal) => {
    const id = portId(node, port)
    return portIds.has(id) ? id : nodeId(node)
  }
  const { default: ELK } = await import('elkjs/lib/elk.bundled.js')
  const result = await new ELK().layout({
    id: 'diagram',
    children,
    edges: edges.map(({ id, source, target }) => ({
      id: `edge:${id}`,
      sources: [terminalId(source)],
      targets: [terminalId(target)],
    })),
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.layered.feedbackEdges': 'true',
      ...elkSpacing,
      ...options,
    },
  })
  const positions = new Map(
    result.children?.map(({ id, x = NaN, y = NaN }) => [id, { x, y }]),
  )
  return new Map(
    nodes.map(({ node }) => [node.id, positions.get(nodeId(node))]),
  )
}

function layoutPosition(
  positions: ReadonlyMap<string, PointLike | undefined>,
  id: string,
) {
  const point = positions.get(id)
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw new Error(`自动排列未能计算模块 ${id} 的位置`)
  }
  return point
}

async function planSignalFlow(nodes: LayoutNode[], edges: LayoutEdge[]) {
  const { graphlib } = await import('@dagrejs/dagre')
  const topology = new graphlib.Graph()
  const outgoing = Map.groupBy(edges, ({ source }) => source.node.id)
  const incoming = new Set(edges.map(({ target }) => target.node.id))
  for (const { source, target } of edges) {
    topology.setEdge(source.node.id, target.node.id)
  }
  const direction = ({ node, port }: LayoutTerminal) =>
    getPortRouteGeometry(node, port)?.direction
  const westFacing = new Set(
    [...outgoing]
      .filter(([, links]) =>
        links.every(({ source }) => direction(source) === 'left'),
      )
      .map(([id]) => id),
  )
  const cycleOf = new Map<string, string[]>()
  const feedbackIds = new Set<string>()
  for (const component of graphlib.alg.findCycles(topology)) {
    if (component.every((id) => westFacing.has(id))) continue
    for (const id of component) {
      cycleOf.set(id, component)
      if (westFacing.has(id)) feedbackIds.add(id)
    }
  }
  // 只向反馈通道供信号的反向源也放入反馈通道。
  for (const [id, links] of outgoing) {
    if (
      !incoming.has(id) &&
      westFacing.has(id) &&
      links.every(({ target }) => feedbackIds.has(target.node.id))
    ) {
      feedbackIds.add(id)
    }
  }

  const options = { 'elk.layered.layering.strategy': 'LONGEST_PATH_SOURCE' }
  if (!feedbackIds.size) return planElk(nodes, edges, options)

  const forward = nodes.filter(({ node }) => !feedbackIds.has(node.id))
  const feedback = nodes.filter(({ node }) => feedbackIds.has(node.id))
  const forwardEdges = edges.filter(
    ({ source, target }) =>
      !feedbackIds.has(source.node.id) && !feedbackIds.has(target.node.id),
  )
  const feedbackEdges = edges.filter(
    ({ source, target }) =>
      feedbackIds.has(source.node.id) && feedbackIds.has(target.node.id),
  )
  const [upper, lower] = await Promise.all([
    planElk(forward, forwardEdges, options),
    planElk(feedback, feedbackEdges, { 'elk.direction': 'LEFT' }),
  ])
  const bounds = new Map(nodes.map(({ node, bounds }) => [node.id, bounds]))
  const upperLeft = Math.min(
    ...forward.map(({ node }) => layoutPosition(upper, node.id).x),
  )
  const upperBottom = Math.max(
    ...forward.map(
      ({ node, bounds }) => layoutPosition(upper, node.id).y + bounds.height,
    ),
  )
  const lowerLeft = Math.min(
    ...feedback.map(({ node }) => layoutPosition(lower, node.id).x),
  )
  const lowerTop = Math.min(
    ...feedback.map(({ node }) => layoutPosition(lower, node.id).y),
  )

  const entries = edges.filter(({ source, target }) => {
    const cycle = cycleOf.get(source.node.id)
    return (
      cycle &&
      cycle === cycleOf.get(target.node.id) &&
      !feedbackIds.has(source.node.id) &&
      feedbackIds.has(target.node.id)
    )
  })
  const entry =
    entries.find(
      ({ source, target }) =>
        direction(source) === 'right' && direction(target) === 'right',
    ) ?? entries[0]
  const leftShift = upperLeft + NODE_GAP - lowerLeft
  const preferredShift = entry
    ? layoutPosition(upper, entry.source.node.id).x +
      bounds.get(entry.source.node.id)!.width -
      layoutPosition(lower, entry.target.node.id).x -
      bounds.get(entry.target.node.id)!.width
    : leftShift
  const dx = Math.max(preferredShift, leftShift)
  const dy = upperBottom + NODE_GAP - lowerTop
  for (const { node } of feedback) {
    const { x, y } = layoutPosition(lower, node.id)
    upper.set(node.id, { x: x + dx, y: y + dy })
  }
  return upper
}

export async function planAutoArrange(
  nodes: Node[],
  edges: Edge[],
  method: ArrangeMethod,
): Promise<Map<Node, PointLike>> {
  if (!nodes.length) return new Map()
  const layoutNodes = nodes.map((node) => ({
    node,
    position: node.getPosition(),
    bounds: node.getBBox().bbox(node.getAngle()),
  }))
  const origin = {
    x: Math.min(...layoutNodes.map(({ bounds }) => bounds.x)),
    y: Math.min(...layoutNodes.map(({ bounds }) => bounds.y)),
  }
  if (method === 'grid') return planGrid(layoutNodes, origin)

  const included = new Set(nodes)
  const layoutEdges = edges.flatMap((edge) => {
    const source = resolveTerminal(edge, 'source')
    const target = resolveTerminal(edge, 'target')
    if (
      !source ||
      !target ||
      !included.has(source.node) ||
      !included.has(target.node)
    )
      return []
    return [{ id: edge.id, source, target }]
  })
  const planner = { dagre: planDagre, elk: planElk, signal: planSignalFlow }[
    method
  ]
  const positions = await planner(layoutNodes, layoutEdges)
  const arranged = layoutNodes.map(({ node, bounds, position }) => {
    const next = layoutPosition(positions, node.id)
    return {
      node,
      next,
      offsetX: position.x - bounds.x,
      offsetY: position.y - bounds.y,
    }
  })
  const left = Math.min(...arranged.map(({ next }) => next.x))
  const top = Math.min(...arranged.map(({ next }) => next.y))
  return new Map(
    arranged.map(({ node, next, offsetX, offsetY }) => [
      node,
      {
        x: origin.x + (next.x - left) + offsetX,
        y: origin.y + (next.y - top) + offsetY,
      },
    ]),
  )
}
