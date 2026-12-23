import { Point } from '@antv/x6'
import {
  ensureRoutingReady,
  getPortRouteGeometry,
  routeSelectionSpans,
} from 'libavoid-js/x6'
import { flushGraphRendering } from '@/lib/graph/view/rendering'
import { routeSelectionBridge } from './selection-route-bridge'
import { splitSelectionRoute } from './selection-route-sections'
import type {
  SelectionRouteBounds,
  SelectionRoutePoint,
  SelectionRouteSection,
} from './selection-route-sections'
import type { Edge, Graph } from '@antv/x6'

type PointLike = SelectionRoutePoint
type Terminal = 'source' | 'target'
type Span = Parameters<typeof routeSelectionSpans>[0][number]
type SpanEnd = Span['start']
type Port = Omit<SpanEnd, 'point'>
type Direction = NonNullable<SpanEnd['direction']>
type Attachment = { parent: Edge; point: PointLike }
type Wire = {
  points: PointLike[]
  taps: Set<PointLike>
  attachments: Partial<Record<Terminal, Attachment>>
  sections: SelectionRouteSection[]
}

type RoutePart = SelectionRouteSection & {
  moveStart: boolean
  moveEnd: boolean
  startPort: Port
  endPort: Port
  previous: PointLike[]
}

type SelectionWire = {
  edge: Edge
  parts: RoutePart[]
  sourceMoves: boolean
  targetMoves: boolean
  sourceDirection?: Direction
  targetDirection?: Direction
  attachments: Wire['attachments']
  original: PointLike[]
  path: PointLike[]
}

const activeRoutes = new WeakMap<Edge, SelectionWire>()
const equal = (a: PointLike, b: PointLike) => a.x === b.x && a.y === b.y
const portNormals: Record<Direction, PointLike> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
}

function nodePortDirection(edge: Edge, end: Terminal) {
  const node = end === 'source' ? edge.getSourceCell() : edge.getTargetCell()
  const port =
    end === 'source' ? edge.getSourcePortId() : edge.getTargetPortId()
  return node?.isNode() && port
    ? getPortRouteGeometry(node, port)?.direction
    : undefined
}

function selectionPort(
  point: PointLike,
  neighbor: PointLike,
  bounds: SelectionRouteBounds,
): Port {
  const tolerance = 0.001
  if (
    point.x < bounds.x - tolerance ||
    point.x > bounds.x + bounds.width + tolerance ||
    point.y < bounds.y - tolerance ||
    point.y > bounds.y + bounds.height + tolerance
  )
    return {}
  const faces: Direction[] = []
  if (Math.abs(point.x - bounds.x) < tolerance) faces.push('left')
  if (Math.abs(point.x - bounds.x - bounds.width) < tolerance)
    faces.push('right')
  if (Math.abs(point.y - bounds.y) < tolerance) faces.push('top')
  if (Math.abs(point.y - bounds.y - bounds.height) < tolerance)
    faces.push('bottom')
  if (!faces.length) return {}
  const dot = (direction: Direction) => {
    const normal = portNormals[direction]
    return (neighbor.x - point.x) * normal.x + (neighbor.y - point.y) * normal.y
  }
  const direction = faces.reduce((best, face) =>
    dot(face) > dot(best) ? face : best,
  )
  return { direction, onSelection: true }
}

function edgeView(graph: Graph, edge: Edge) {
  const view = graph.findViewByCell(edge)
  return view?.isEdgeView() ? view : undefined
}

function insertTap(points: PointLike[], tap: PointLike) {
  let nearest = points[0]
  let segment = 0
  let best = Infinity
  for (let index = 1; index < points.length; index++) {
    const start = points[index - 1]
    const end = points[index]
    const dx = end.x - start.x
    const dy = end.y - start.y
    const lengthSquared = dx * dx + dy * dy
    const t = lengthSquared
      ? Math.max(
          0,
          Math.min(
            1,
            ((tap.x - start.x) * dx + (tap.y - start.y) * dy) / lengthSquared,
          ),
        )
      : 0
    const point =
      t === 0
        ? start
        : t === 1
          ? end
          : { x: start.x + t * dx, y: start.y + t * dy }
    const distance = (tap.x - point.x) ** 2 + (tap.y - point.y) ** 2
    if (distance >= best) continue
    best = distance
    nearest = point
    segment = index
  }
  if (segment && nearest !== points[segment - 1] && nearest !== points[segment])
    points.splice(segment, 0, nearest)
  return nearest
}

function readWires(graph: Graph, bounds: SelectionRouteBounds) {
  const wires = new Map<Edge, Wire>()
  for (const edge of graph.getEdges()) {
    const view = edgeView(graph, edge)
    const anchors = [
      view?.sourceAnchor ?? edge.getSourcePoint(),
      ...(view?.routePoints ?? edge.getVertices()),
      view?.targetAnchor ?? edge.getTargetPoint(),
    ]
    const points: PointLike[] = []
    for (const point of anchors) {
      if (!points.length || !equal(points.at(-1)!, point))
        points.push({ x: point.x, y: point.y })
    }
    if (points.length > 1)
      wires.set(edge, {
        points,
        taps: new Set(),
        attachments: {},
        sections: [],
      })
  }
  for (const [edge, wire] of wires) {
    for (const end of ['source', 'target'] as const) {
      const parent =
        end === 'source' ? edge.getSourceCell() : edge.getTargetCell()
      if (!parent?.isEdge() || parent === edge) continue
      const trunk = wires.get(parent)
      if (!trunk) continue
      const index = end === 'source' ? 0 : wire.points.length - 1
      const point = insertTap(trunk.points, wire.points[index])
      trunk.taps.add(point)
      wire.attachments[end] = { parent, point }
    }
  }
  for (const wire of wires.values())
    wire.sections = splitSelectionRoute(wire.points, bounds)
  return wires
}

function createParts(
  wire: Wire,
  sourceMoves: boolean,
  targetMoves: boolean,
  contains: (point: PointLike) => boolean,
  bounds: SelectionRouteBounds,
  sourceDirection?: Direction,
  targetDirection?: Direction,
) {
  const inside = new Set(
    wire.sections
      .filter((section) => section.inside)
      .flatMap(({ points }) => points),
  )
  const source = wire.points[0]
  const target = wire.points.at(-1)!
  const moves = (point: PointLike) =>
    point === source
      ? sourceMoves
      : point === target
        ? targetMoves
        : inside.has(point) || (wire.taps.has(point) && contains(point))
  const port = (point: PointLike, neighbor: PointLike): Port => {
    if (point === source && sourceDirection)
      return { direction: sourceDirection }
    if (point === target && targetDirection)
      return { direction: targetDirection }
    return moves(point) ? selectionPort(point, neighbor, bounds) : {}
  }

  const parts: RoutePart[] = []
  for (const section of wire.sections) {
    if (section.inside) {
      parts.push({
        ...section,
        moveStart: true,
        moveEnd: true,
        startPort: {},
        endPort: {},
        previous: section.points,
      })
      continue
    }
    let start = 0
    for (let index = 1; index < section.points.length; index++) {
      if (
        index < section.points.length - 1 &&
        !wire.taps.has(section.points[index])
      )
        continue
      const points = section.points.slice(start, index + 1)
      parts.push({
        inside: false,
        points,
        moveStart: moves(points[0]),
        moveEnd: moves(points.at(-1)!),
        startPort: port(points[0], points[1]),
        endPort: port(points.at(-1)!, points.at(-2)!),
        previous: points,
      })
      start = index
    }
  }
  return parts
}

export function createSelectionRoutePreview(
  graph: Graph,
  moving: ReadonlySet<string>,
  bounds: SelectionRouteBounds,
) {
  const originalBounds = {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
  }
  const wires = readWires(graph, originalBounds)
  const contains = (point: PointLike) =>
    point.x >= bounds.x &&
    point.x <= bounds.x + bounds.width &&
    point.y >= bounds.y &&
    point.y <= bounds.y + bounds.height
  const routes: SelectionWire[] = []
  const affected = new Set<Edge>()
  const candidates = new Map<Edge, SelectionWire>()
  let hasExterior = false
  for (const [edge, wire] of wires) {
    const source = edge.getSourceCellId()
    const target = edge.getTargetCellId()
    const sourceMoves = wire.attachments.source
      ? contains(wire.attachments.source.point)
      : source
        ? moving.has(source)
        : contains(wire.points[0])
    const targetMoves = wire.attachments.target
      ? contains(wire.attachments.target.point)
      : target
        ? moving.has(target)
        : contains(wire.points.at(-1)!)
    const inside = wire.sections.some((section) => section.inside)
    const sourceDirection = nodePortDirection(edge, 'source')
    const targetDirection = nodePortDirection(edge, 'target')
    const plan = {
      edge,
      parts: createParts(
        wire,
        sourceMoves,
        targetMoves,
        contains,
        originalBounds,
        sourceDirection,
        targetDirection,
      ),
      sourceMoves,
      targetMoves,
      sourceDirection,
      targetDirection,
      attachments: wire.attachments,
      original: wire.points,
      path: wire.points,
    }
    candidates.set(edge, plan)
    if (!inside && !sourceMoves && !targetMoves) continue
    affected.add(edge)
    if (!sourceMoves || !targetMoves || plan.parts.some((part) => !part.inside))
      hasExterior = true
  }
  // 纯平移的闭合选区继续使用现有的整组移动路径。
  if (!hasExterior && moving.size) return
  for (const edge of affected) {
    for (const child of graph.getConnectedEdges(edge)) {
      if (candidates.has(child)) affected.add(child)
    }
    routes.push(candidates.get(edge)!)
  }
  if (!routes.length) return
  const fixed = [
    ...[...wires]
      .filter(([edge]) => !affected.has(edge))
      .map(([, wire]) => wire.points),
    ...routes.flatMap(({ parts }) =>
      parts
        .filter((part) => !part.inside && !part.moveStart && !part.moveEnd)
        .map(({ points }) => points),
    ),
  ]
  const obstacles = graph.getNodes().flatMap((node) => {
    const bounds = node.getBBox().bbox(node.getAngle())
    const inSelection = moving.has(node.id)
    // 选区障碍物已覆盖框内节点。
    if (
      inSelection &&
      contains(bounds) &&
      contains({ x: bounds.right, y: bounds.bottom })
    )
      return []
    return [{ bounds, moving: inSelection }]
  })
  void ensureRoutingReady().catch(console.error)
  return { routes, obstacles, bounds: originalBounds, fixed }
}

export function updateSelectionRoutePreview(
  graph: Graph,
  preview: NonNullable<ReturnType<typeof createSelectionRoutePreview>>,
  dx: number,
  dy: number,
) {
  const shift = (point: PointLike) => ({ x: point.x + dx, y: point.y + dy })
  if (dx || dy) {
    const selection = { ...preview.bounds, ...shift(preview.bounds) }
    const boxes = preview.obstacles.map(({ bounds, moving }) =>
      moving
        ? { ...shift(bounds), width: bounds.width, height: bounds.height }
        : bounds,
    )
    const spans: Span[] = []
    const fallbackBoxes = [...boxes, selection]
    const drafts = preview.routes.map((route) => {
      const { original } = route
      const source = route.attachments.source?.point ?? original[0]
      const target = route.attachments.target?.point ?? original.at(-1)!
      let tail: SpanEnd = {
        point: route.sourceMoves ? shift(source) : source,
        direction: route.sourceDirection,
      }
      const pieces: Array<PointLike[] | { span: number; part?: RoutePart }> = [
        [tail.point],
      ]
      const bridgeTo = (end: SpanEnd, part?: RoutePart) => {
        if (!equal(tail.point, end.point)) {
          pieces.push({ span: spans.length, part })
          spans.push({ start: tail, end })
        }
        tail = end
      }
      for (const part of route.parts) {
        if (part.inside) {
          const points = part.points.map(shift)
          bridgeTo({ point: points[0] })
          pieces.push(points)
          tail = { point: points.at(-1)! }
          continue
        }
        const first = part.points[0]
        const last = part.points.at(-1)!
        const from = first === original[0] ? source : first
        const to = last === original.at(-1) ? target : last
        const start = {
          point: part.moveStart ? shift(from) : from,
          ...part.startPort,
        }
        const end = { point: part.moveEnd ? shift(to) : to, ...part.endPort }
        bridgeTo(start)
        if (part.moveStart || part.moveEnd) {
          bridgeTo(end, part)
        } else {
          pieces.push([start.point, ...part.points.slice(1, -1), end.point])
          tail = end
        }
      }
      bridgeTo({
        point: route.targetMoves ? shift(target) : target,
        direction: route.targetDirection,
      })
      return { route, pieces }
    })

    const planned = spans.length
      ? routeSelectionSpans(spans, boxes, selection, preview.fixed)
      : undefined
    for (const { route, pieces } of drafts) {
      const path: PointLike[] = []
      for (const piece of pieces) {
        let points: PointLike[]
        if (Array.isArray(piece)) {
          points = piece
        } else {
          const { start, end } = spans[piece.span]
          points =
            planned?.[piece.span] ??
            fallbackSpan(start, end, piece.part?.previous ?? [], fallbackBoxes)
          if (piece.part) piece.part.previous = points
        }
        for (const point of points) {
          if (!path.length || !equal(path.at(-1)!, point)) path.push(point)
        }
      }
      route.path = path
    }
  } else {
    for (const route of preview.routes) {
      route.path = route.original
      for (const part of route.parts) part.previous = part.points
    }
  }
  for (const route of preview.routes) {
    activeRoutes.set(route.edge, route)
  }
  for (const route of preview.routes) {
    const view = edgeView(graph, route.edge)
    if (view) graph.renderer.requestViewUpdate(view, view.getFlag('update'))
  }
  // 节点视图已同步移动，在同一拖拽帧内刷新连线视图。
  flushGraphRendering(graph)
}

function fallbackSpan(
  start: SpanEnd,
  end: SpanEnd,
  previous: PointLike[],
  boxes: SelectionRouteBounds[],
) {
  const stub = ({ point, direction }: SpanEnd) => {
    if (!direction) return point
    const normal = portNormals[direction]
    return { x: point.x + normal.x * 20, y: point.y + normal.y * 20 }
  }
  return [
    start.point,
    ...routeSelectionBridge(stub(start), stub(end), previous, boxes),
    end.point,
  ]
}

export function getSelectionRouteVertices(edge: Edge) {
  return activeRoutes
    .get(edge)
    ?.path.slice(1, -1)
    .map((point) => Point.create(point))
}

export function getSelectionRouteAnchor(edge: Edge, end: Terminal) {
  const route = activeRoutes.get(edge)
  if (!route) return
  const attached =
    end === 'source' ? edge.getSourceCellId() : edge.getTargetCellId()
  if (attached && !route.attachments[end]) return
  const point = end === 'source' ? route.path[0] : route.path.at(-1)!
  return Point.create(point)
}

export function commitSelectionRoutePreview(
  graph: Graph,
  preview: NonNullable<ReturnType<typeof createSelectionRoutePreview>>,
  selection: string,
  moved: boolean,
) {
  const options = { selection, routingWrite: true, rewrite: true }
  if (moved) {
    for (const { edge, path, original } of preview.routes) {
      for (const terminal of ['source', 'target'] as const) {
        const previous = edge.getTerminal(terminal)
        const point = terminal === 'source' ? path[0] : path.at(-1)!
        if ('x' in previous && 'y' in previous && !equal(previous, point))
          edge.setProp(terminal, { ...previous, ...point }, options)
      }
      if (
        path.length !== original.length ||
        path.some((point, i) => !equal(point, original[i]))
      ) {
        if (edge.getRouter()) edge.setRouter('normal', options)
        edge.setVertices(path.slice(1, -1), options)
      }
    }
    flushGraphRendering(graph)
    for (const { edge, path, attachments } of preview.routes) {
      for (const terminal of ['source', 'target'] as const) {
        const attachment = attachments[terminal]
        if (!attachment) continue
        const point = terminal === 'source' ? path[0] : path.at(-1)!
        const ratio = edgeView(graph, attachment.parent)?.getClosestPointRatio(
          point,
        )
        if (ratio != null && Number.isFinite(ratio))
          edge.setProp(
            terminal,
            {
              ...edge.getTerminal(terminal),
              anchor: { name: 'ratio', args: { ratio } },
            },
            options,
          )
      }
    }
  }
  for (const { edge } of preview.routes) {
    activeRoutes.delete(edge)
    const view = edgeView(graph, edge)
    if (view) graph.renderer.requestViewUpdate(view, view.getFlag('update'))
  }
  flushGraphRendering(graph)
}
