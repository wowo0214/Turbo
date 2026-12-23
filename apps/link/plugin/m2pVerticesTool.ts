import { Dom, edgeToolPresets, Graph } from '@antv/x6'
import {
  getPortRouteGeometry,
  simplifyRoutePoints,
  beginManualEdgeEdit,
  finishManualEdgeEdit,
} from 'libavoid-js/x6'
import type { Edge } from '@antv/x6'

const Vertices = edgeToolPresets.vertices
type Handle = ReturnType<NonNullable<typeof Vertices.defaults.createHandle>>

type Vertex = { x: number; y: number }
type CornerNeighbors = { x: number; y: number }

function getCornerNeighbors(
  vertices: Vertex[],
  index: number,
): CornerNeighbors | undefined {
  const current = vertices[index]
  const prev = vertices[index - 1]
  const next = vertices[index + 1]
  if (!current || !prev || !next) return
  const neighbors = [index - 1, index + 1]
  const x = neighbors.find(
    (i) => vertices[i].x === current.x && vertices[i].y !== current.y,
  )
  const y = neighbors.find(
    (i) => vertices[i].y === current.y && vertices[i].x !== current.x,
  )
  if (x != null && y != null) return { x, y }
}

/** 从按下时的快照同时移动拐点及两侧邻点，最后统一补入端口连接点。 */
function moveVertexCorner(
  original: Vertex[],
  index: number,
  dx: number,
  dy: number,
  sourceStub: boolean,
  targetStub: boolean,
  neighbors = getCornerNeighbors(original, index),
) {
  const vertices = original.map((vertex) => ({ ...vertex }))
  if (!neighbors) return vertices
  vertices[index].x += dx
  vertices[index].y += dy
  vertices[neighbors.x].x += dx
  vertices[neighbors.y].y += dy
  return vertices.flatMap((vertex, i) => {
    const stub = original[i]
    if (vertex.x === stub.x && vertex.y === stub.y) return [vertex]
    if (sourceStub && i === 0) return [{ ...stub }, vertex]
    if (targetStub && i === original.length - 1) return [vertex, { ...stub }]
    return [vertex]
  })
}

function samePoint(a: Vertex, b: Vertex) {
  return Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5
}

function isPortStub(edge: Edge, terminal: 'source' | 'target', vertex: Vertex) {
  const node =
    terminal === 'source' ? edge.getSourceCell() : edge.getTargetCell()
  const portId =
    terminal === 'source' ? edge.getSourcePortId() : edge.getTargetPortId()
  if (!node?.isNode() || !portId) return false
  const geometry = getPortRouteGeometry(node, portId)
  return !!geometry && samePoint(vertex, geometry.stubPoint)
}

function moveVertexPairSegment(
  original: Vertex[],
  firstIndex: number,
  secondIndex: number,
  axis: 'x' | 'y',
  delta: number,
  sourceStub: boolean,
  targetStub: boolean,
) {
  const vertices = original.map((vertex) => ({ ...vertex }))
  const position = original[firstIndex][axis] + delta
  vertices[firstIndex][axis] = position
  vertices[secondIndex][axis] = position
  if (sourceStub && (firstIndex === 0 || secondIndex === 0)) {
    const stub = original[0]
    vertices[0] = { ...stub }
    vertices.splice(1, 0, { ...stub, [axis]: position })
  }
  if (
    targetStub &&
    (firstIndex === original.length - 1 || secondIndex === original.length - 1)
  ) {
    const stub = original[original.length - 1]
    vertices[vertices.length - 1] = { ...stub }
    vertices.splice(vertices.length - 1, 0, { ...stub, [axis]: position })
  }
  return vertices
}

function simplifyEdgeVertices(edge: Edge, toolId?: string) {
  const vertices = edge.getVertices()
  const protectedIndices = new Set<number>()
  if (vertices.length && isPortStub(edge, 'source', vertices[0])) {
    protectedIndices.add(0)
  }
  if (
    vertices.length &&
    isPortStub(edge, 'target', vertices[vertices.length - 1])
  ) {
    protectedIndices.add(vertices.length - 1)
  }
  const simplified = simplifyRoutePoints(vertices, protectedIndices)
  if (simplified.length !== vertices.length) {
    edge.setVertices(simplified, { ui: true, toolId })
  }
}

/** Shift 拖动单个拐点，普通拖动平移相邻正交线段。 */
class M2PVerticesTool extends Vertices {
  static defaults = {
    ...Vertices.defaults,
    name: 'm2p-vertices',
    addable: false,
    removable: false,
    removeRedundancies: false,
  }

  private dragStart: {
    x: number
    y: number
    vertices: Vertex[]
    index: number
    singleVertex: boolean
    neighbors?: CornerNeighbors
    sourceStub: boolean
    targetStub: boolean
    pair?: { index: number; axis: 'x' | 'y' }
  } | null = null
  private hasOpenBatch = false

  protected override onHandleChange(args: {
    handle: Handle
    e: Dom.MouseDownEvent
  }) {
    const { x, y } = this.getMouseEventArgs(args.e)
    const vertices = this.cellView.cell
      .getVertices()
      .map(({ x, y }) => ({ x, y }))
    this.dragStart = {
      x,
      y,
      vertices,
      index: args.handle.options.index,
      singleVertex: args.e.shiftKey,
      neighbors: getCornerNeighbors(vertices, args.handle.options.index),
      sourceStub:
        !!vertices.length &&
        isPortStub(this.cellView.cell, 'source', vertices[0]),
      targetStub:
        !!vertices.length &&
        isPortStub(this.cellView.cell, 'target', vertices[vertices.length - 1]),
    }
    super.onHandleChange(args)
    this.hasOpenBatch = true
    beginManualEdgeEdit(this.cellView.cell)
  }

  protected override stopBatch(vertexAdded: boolean) {
    if (!this.hasOpenBatch) return
    this.hasOpenBatch = false
    if (this.graph.disposed || this.graph.model.disposed) return
    this.cell.stopBatch(
      'move-vertex',
      { ui: true, toolId: this.cid },
      this.graph.model,
    )
    if (vertexAdded) {
      this.cell.stopBatch(
        'add-vertex',
        { ui: true, toolId: this.cid },
        this.graph.model,
      )
    }
  }

  protected override onRemove() {
    const start = this.dragStart
    this.dragStart = null
    if (start) {
      if (!this.graph.disposed && !this.graph.view.disposed) {
        this.graph.view.delegateEvents()
      }
      void finishManualEdgeEdit(this.cellView.cell, start.vertices, {
        rerouteDependents: false,
      })
    }
    this.stopBatch(false)
    super.onRemove()
  }

  protected onHandleChanging({
    handle,
    e,
  }: {
    handle: Handle
    e: Dom.MouseMoveEvent
  }) {
    const start = this.dragStart
    if (!start) return

    const index = start.index
    const current = start.vertices[index]
    if (!current) return

    const { x, y } = this.getMouseEventArgs(e)
    const dx = x - start.x
    const dy = y - start.y
    if (start.singleVertex) {
      const vertex = { x: current.x + dx, y: current.y + dy }
      this.cellView.cell.setVertexAt(index, vertex, {
        ui: true,
        toolId: this.cid,
      })
      handle.updatePosition(vertex.x, vertex.y)
      return
    }
    if (start.neighbors) {
      const vertices = moveVertexCorner(
        start.vertices,
        index,
        dx,
        dy,
        start.sourceStub,
        start.targetStub,
        start.neighbors,
      )
      this.cellView.cell.setVertices(vertices, { ui: true, toolId: this.cid })
      handle.updatePosition(current.x + dx, current.y + dy)
      return
    }
    if (dx === 0 && dy === 0) {
      this.cellView.cell.setVertices(
        start.vertices.map((vertex) => ({ ...vertex })),
        { ui: true, toolId: this.cid },
      )
      handle.updatePosition(current.x, current.y)
      return
    }
    if (!start.pair) {
      const axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y'
      const pairIndex = [index + 1, index - 1].find((otherIndex) => {
        const other = start.vertices[otherIndex]
        return (
          other &&
          (axis === 'x'
            ? other.x === current.x && other.y !== current.y
            : other.y === current.y && other.x !== current.x)
        )
      })
      if (pairIndex == null) return
      start.pair = { index: pairIndex, axis }
    }

    const { axis, index: pairIndex } = start.pair
    const vertices = moveVertexPairSegment(
      start.vertices,
      index,
      pairIndex,
      axis,
      axis === 'x' ? dx : dy,
      start.sourceStub,
      start.targetStub,
    )
    this.cellView.cell.setVertices(vertices, { ui: true, toolId: this.cid })
    handle.updatePosition(
      start.vertices[index].x + (axis === 'x' ? dx : 0),
      start.vertices[index].y + (axis === 'y' ? dy : 0),
    )
  }

  protected async onHandleChanged(args: {
    e: Dom.MouseUpEvent
    handle: Handle
  }) {
    const start = this.dragStart
    const original = start?.vertices ?? this.cellView.cell.getVertices()
    this.dragStart = null
    const current = this.cellView.cell.getVertices()
    if (
      !start?.singleVertex &&
      (current.length !== original.length ||
        current.some((p, i) => p.x !== original[i].x || p.y !== original[i].y))
    ) {
      simplifyEdgeVertices(this.cellView.cell, this.cid)
    }
    try {
      await finishManualEdgeEdit(this.cellView.cell, original, {
        rerouteDependents: !start?.singleVertex,
      })
    } finally {
      if (!this.graph.disposed && this.parent?.tools?.includes(this)) {
        super.onHandleChanged(args)
        this.render()
      } else if (!this.graph.disposed && !this.graph.model.disposed) {
        this.stopBatch(Boolean(this.eventData(args.e).vertexAdded))
      } else {
        this.hasOpenBatch = false
      }
    }
  }
}

function registerM2PVerticesTool() {
  Graph.registerEdgeTool('m2p-vertices', M2PVerticesTool, true)
}

export {
  isPortStub,
  moveVertexCorner,
  moveVertexPairSegment,
  registerM2PVerticesTool,
  simplifyEdgeVertices,
}
