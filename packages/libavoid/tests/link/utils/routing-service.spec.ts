/// <reference types="node" />
import { EventEmitter } from 'node:events'
import { AvoidLib } from 'libavoid-js'
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import {
  beginManualEdgeEdit,
  captureNodeRoutes,
  ensureRoutingReady,
  finishManualEdgeEdit,
  finishNodeRoutes,
  getRoutingSession,
  invalidateRouting,
  routeAllEdges,
  routeEdge,
  routeEdges,
  routeNodeEdges,
} from '@/services/routing-service'
import { scoreFixedPaths } from '@/services/routing-geometry'

type Point = { x: number; y: number }
class TestNode {
  angle = 0
  ports = { groups: { in: { position: 'left' }, out: { position: 'right' } } }
  id: string
  x: number
  y: number
  width: number
  height: number
  constructor(id: string, x: number, y: number, width = 40, height = 40) {
    this.id = id
    this.x = x
    this.y = y
    this.width = width
    this.height = height
  }
  isNode() {
    return true
  }
  isEdge() {
    return false
  }
  getPorts() {
    return [
      { id: 'in', group: 'in' },
      { id: 'out', group: 'out' },
    ]
  }
  getPort(id: string) {
    return { id, group: id }
  }
  getPortsPosition(group: string) {
    return {
      [group]: {
        position: { x: group === 'in' ? 0 : this.width, y: this.height / 2 },
      },
    }
  }
  getPosition() {
    return { x: this.x, y: this.y }
  }
  getSize() {
    return { width: this.width, height: this.height }
  }
  getAngle() {
    return this.angle
  }
  getBBox() {
    return {
      x: this.x,
      y: this.y,
      width: this.width,
      height: this.height,
      bbox: () => ({
        x: this.x,
        y: this.y,
        width: this.width,
        height: this.height,
      }),
      getCenter: () => ({
        x: this.x + this.width / 2,
        y: this.y + this.height / 2,
      }),
    }
  }
}
class TestEdge {
  data: Record<string, any> = {}
  vertices: Point[] = []
  router: any = null
  writes = 0
  attrs: Record<string, any> = {}
  model: { graph: TestGraph }
  id: string
  graph: TestGraph
  source: string
  target: string
  constructor(id: string, graph: TestGraph, source: string, target: string) {
    this.id = id
    this.graph = graph
    this.source = source
    this.target = target
    this.model = { graph }
  }
  isEdge() {
    return true
  }
  isNode() {
    return false
  }
  getData() {
    return this.data
  }
  setData(data: Record<string, any>, options = {}) {
    this.data = { ...this.data, ...data }
    this.change('data', options)
  }
  getSourceCellId() {
    return this.source
  }
  getTargetCellId() {
    return this.target
  }
  getSourceCell() {
    return this.graph.getCellById(this.source)
  }
  getTargetCell() {
    return this.graph.getCellById(this.target)
  }
  getSourcePortId() {
    return 'out'
  }
  getTargetPortId() {
    return 'in'
  }
  getSource() {
    return { cell: this.source, port: 'out' }
  }
  getTarget() {
    return { cell: this.target, port: 'in' }
  }
  getVertices() {
    return this.vertices
  }
  setVertices(vertices: Point[], options = {}) {
    this.vertices = structuredClone(vertices)
    this.writes++
    this.change('vertices', options)
  }
  getRouter() {
    return this.router
  }
  removeRouter(options = {}) {
    this.router = null
    this.change('router', options)
  }
  setRouter(name: string, args: any, options = {}) {
    this.router = { name, args }
    this.change('router', options)
  }
  getAttrs() {
    return this.attrs
  }
  attr(key: string, value?: any, options = {}) {
    if (value !== undefined) {
      this.attrs[key] = value
      this.change('attrs', options)
    }
    return this.attrs[key]
  }
  setConnector() {}
  change(key: string, options: any) {
    this.graph.emit('cell:change:*', { cell: this, key, options })
  }
}
class TestGraph extends EventEmitter {
  model = new EventEmitter()
  nodes: TestNode[] = []
  edges: TestEdge[] = []
  history = { freezed: false }
  getPlugin() {
    return this.history
  }
  getNodes() {
    return this.nodes
  }
  getEdges() {
    return this.edges
  }
  getCellById(id: string) {
    return [...this.nodes, ...this.edges].find((cell) => cell.id === id)
  }
  getConnectedEdges(node: TestNode) {
    return this.edges.filter(
      (edge) => edge.source === node.id || edge.target === node.id,
    )
  }
  findViewByCell() {
    return undefined
  }
  node(id: string, x: number, y: number, w = 40, h = 40) {
    const node = new TestNode(id, x, y, w, h)
    this.nodes.push(node)
    return node
  }
  edge(id: string, source: string, target: string) {
    const edge = new TestEdge(id, this, source, target)
    this.edges.push(edge)
    return edge
  }
}
// Fixtures implement the model protocol; production is exercised with the real WASM.
const asGraph = (graph: TestGraph) => graph as any
const asEdge = (edge: TestEdge) => edge as any
function fixture() {
  const graph = new TestGraph()
  const a = graph.node('a', 0, 0),
    b = graph.node('b', 400, 0)
  const c = graph.node('c', 0, 220),
    d = graph.node('d', 400, 220)
  const manual = graph.edge('manual', 'a', 'b')
  manual.vertices = [
    { x: 60, y: 20 },
    { x: 140, y: 20 },
    { x: 140, y: 120 },
    { x: 320, y: 120 },
    { x: 320, y: 20 },
    { x: 380, y: 20 },
  ]
  manual.data = { routingMode: 'manual', userValue: 42 }
  const auto = graph.edge('auto', 'c', 'd')
  return { graph, a, b, c, d, manual, auto }
}

beforeAll(() => ensureRoutingReady())

describe('local routing', () => {
  it('routes the moved node loop below an unchanged automatic edge instead of crossing it', async () => {
    const graph = new TestGraph()
    const a = graph.node('integrator', 120, 170, 90, 90)
    graph.node('derivative', 850, 50, 90, 90)
    graph.node('derivative1', 760, 340, 90, 90)
    graph.edge('forward', 'integrator', 'derivative')
    const fixed = graph.edge('fixed', 'derivative', 'derivative1')
    fixed.data.routingMode = 'auto'
    fixed.vertices = [
      { x: 960, y: 95 },
      { x: 1010, y: 95 },
      { x: 1010, y: 245 },
      { x: 700, y: 245 },
      { x: 700, y: 385 },
      { x: 740, y: 385 },
    ]
    const back = graph.edge('back', 'derivative1', 'integrator')
    const original = structuredClone(fixed.vertices)
    await routeNodeEdges(asGraph(graph), [a as any])
    const fixedPoints = [{ x: 940, y: 95 }, ...original, { x: 760, y: 385 }]
    expect(
      scoreFixedPaths(
        [{ x: 850, y: 385 }, ...back.vertices, { x: 120, y: 215 }],
        [{ points: fixedPoints }],
      ),
    ).toBe(0)
    expect(fixed.vertices).toEqual(original)
    expect(fixed.writes).toBe(0)
  })
  it('routes one edge without writing unrelated manual geometry or metadata', async () => {
    const { graph, manual, auto } = fixture()
    const before = JSON.stringify({
      vertices: manual.vertices,
      data: manual.data,
      router: manual.router,
    })
    await routeEdge(asEdge(auto))
    expect(auto.vertices.length).toBeGreaterThanOrEqual(2)
    expect(auto.data.routingMode).toBe('auto')
    expect(manual.writes).toBe(0)
    expect(
      JSON.stringify({
        vertices: manual.vertices,
        data: manual.data,
        router: manual.router,
      }),
    ).toBe(before)
    getRoutingSession(asGraph(graph)).dispose()
  })

  it('includes unrelated nodes as real obstacles', async () => {
    const { graph, auto } = fixture()
    graph.node('obstacle', 170, 200, 70, 80)
    await routeEdge(asEdge(auto))
    expect(auto.vertices.some((p) => p.y < 200 || p.y > 280)).toBe(true)
    getRoutingSession(asGraph(graph)).dispose()
  })

  it('keeps fixed connections when retrying relaxed spacing and using the final fallback', async () => {
    const { graph, manual, auto } = fixture()
    graph.node('obstacle', 170, 200, 70, 80)
    const before = structuredClone(manual.vertices)
    const avoid = AvoidLib.getInstance()
    const transaction = vi.spyOn(avoid.Router.prototype, 'processTransaction')
    const fixed = vi.spyOn(avoid.ConnRef.prototype, 'setFixedRoute')
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      transaction.mockImplementationOnce(() => {
        throw new Error('Force relaxed retry')
      })
      await routeEdge(asEdge(auto))
      expect(fixed).toHaveBeenCalledTimes(2)
      expect(manual.vertices).toEqual(before)
      expect(auto.vertices.some((p) => p.y <= 200 || p.y >= 280)).toBe(true)
      fixed.mockClear()
      transaction.mockImplementation(() => {
        throw new Error('Force geometric fallback')
      })
      await routeEdge(asEdge(auto))
      expect(fixed).toHaveBeenCalledTimes(2)
      expect(manual.vertices).toEqual(before)
      expect(auto.vertices.some((p) => p.y <= 200 || p.y >= 280)).toBe(true)
    } finally {
      transaction.mockRestore()
      fixed.mockRestore()
      warning.mockRestore()
      getRoutingSession(asGraph(graph)).dispose()
    }
  })

  it('routes against the actual fixed detour, not a recomputed straight connection', async () => {
    const { graph, manual, auto } = fixture()
    graph.node('choice-of-corridors', 190, 220, 70, 100)
    manual.vertices = [
      { x: 60, y: 20 },
      { x: 140, y: 20 },
      { x: 140, y: 320 },
      { x: 320, y: 320 },
      { x: 320, y: 20 },
      { x: 380, y: 20 },
    ]
    const fixed = structuredClone(manual.vertices)
    const a = AvoidLib.getInstance()
    const connections: any[] = []
    const observed: number[][][] = []
    const oldFixed = a.ConnRef.prototype.setFixedRoute
    const oldTransaction = a.Router.prototype.processTransaction
    const fs = vi
      .spyOn(a.ConnRef.prototype, 'setFixedRoute')
      .mockImplementation(function (this: any, points: any) {
        connections.push(this)
        return oldFixed.call(this, points)
      })
    const ts = vi
      .spyOn(a.Router.prototype, 'processTransaction')
      .mockImplementation(function (this: any) {
        const value = oldTransaction.call(this)
        observed.push(
          ...connections.map((conn) => {
            const route = conn.displayRoute()
            const values = Array.from({ length: route.size() }, (_, i) => {
              const p = route.at(i)
              const point = [p.x, p.y]
              p.delete()
              return point
            })
            route.delete()
            return values
          }),
        )
        connections.length = 0
        return value
      })
    await routeEdge(asEdge(auto))
    fs.mockRestore()
    ts.mockRestore()
    const withFixed = structuredClone(auto.vertices)
    expect(manual.vertices).toEqual(fixed)
    graph.edges = [auto]
    await routeEdge(asEdge(auto))
    expect(withFixed).not.toEqual(auto.vertices)
    expect(observed[0]).toEqual([
      [40, 20],
      [140, 20],
      [140, 320],
      [320, 320],
      [320, 20],
      [400, 20],
    ])
    // Crossing is a soft constraint; the fixed vertical at x=320 still reserves spacing.
    expect(withFixed.find((p) => p.x > 300 && p.x < 380)?.x).toBeCloseTo(330)
    expect(auto.vertices.find((p) => p.x > 300 && p.x < 380)?.x).toBeLessThan(
      320,
    )
    getRoutingSession(asGraph(graph)).dispose()
  })

  it('repairs a moved manual endpoint while preserving its middle', async () => {
    const { graph, a, manual } = fixture()
    captureNodeRoutes(asGraph(graph), [a as any])
    a.y = 40
    await routeNodeEdges(asGraph(graph), [a as any])
    expect(manual.vertices).toContainEqual({ x: 140, y: 120 })
    expect(manual.vertices).toContainEqual({ x: 320, y: 120 })
    expect(manual.vertices[0]).toEqual({ x: 60, y: 60 })
    a.y = 0
    await routeNodeEdges(asGraph(graph), [a as any])
    expect(manual.vertices[0]).toEqual({ x: 60, y: 20 })
    expect(manual.vertices).toContainEqual({ x: 140, y: 20 })
    expect(manual.data.routingMode).toBe('manual')
    finishNodeRoutes(asGraph(graph), [a as any])
  })

  it('translates both endpoints once', async () => {
    const { graph, a, b, manual } = fixture()
    const original = structuredClone(manual.vertices)
    captureNodeRoutes(asGraph(graph), [a as any, b as any])
    a.x += 20
    a.y += 40
    b.x += 20
    b.y += 40
    await routeNodeEdges(asGraph(graph), [a as any, b as any])
    expect(manual.vertices).toEqual(
      original.map((p) => ({ x: p.x + 20, y: p.y + 40 })),
    )
  })

  it.each([
    [60, 0, 'manual'],
    [40, 40, 'manual'],
    [61, 0, 'auto'],
    [45, 45, 'auto'],
    [-61, 0, 'auto'],
  ])(
    'uses displacement from the gesture origin (%s, %s) to choose %s routing',
    async (dx, dy, mode) => {
      const { graph, a, manual, auto } = fixture()
      const unrelated = structuredClone(auto.vertices)
      captureNodeRoutes(asGraph(graph), [a as any])
      a.x += dx as number
      a.y += dy as number
      await routeNodeEdges(asGraph(graph), [a as any])
      expect(manual.data.routingMode).toBe(mode)
      if (mode === 'auto')
        expect(manual.vertices).not.toContainEqual({ x: 320, y: 120 })
      else expect(manual.vertices).toContainEqual({ x: 320, y: 120 })
      expect(auto.vertices).toEqual(unrelated)
      expect(auto.writes).toBe(0)
      finishNodeRoutes(asGraph(graph), [a as any])
    },
  )

  it('latches a threshold crossing even if the pointer returns before the queued frame', async () => {
    const { graph, a, manual } = fixture()
    captureNodeRoutes(asGraph(graph), [a as any])
    a.y = 80
    const first = routeNodeEdges(asGraph(graph), [a as any])
    a.y = 0
    await routeNodeEdges(asGraph(graph), [a as any])
    await first
    expect(manual.data.routingMode).toBe('auto')
    expect(manual.vertices).not.toContainEqual({ x: 320, y: 120 })
    finishNodeRoutes(asGraph(graph), [a as any])
    // A later explicit manual edit gets its own new micro-adjustment gesture.
    manual.data.routingMode = 'manual'
    captureNodeRoutes(asGraph(graph), [a as any])
    a.y = 20
    await routeNodeEdges(asGraph(graph), [a as any])
    expect(manual.data.routingMode).toBe('manual')
  })

  it('does not accumulate distance traveled during micro-adjustments', async () => {
    const { graph, a, manual } = fixture()
    captureNodeRoutes(asGraph(graph), [a as any])
    for (const y of [40, -40, 40, 0]) {
      a.y = y
      await routeNodeEdges(asGraph(graph), [a as any])
    }
    expect(manual.data.routingMode).toBe('manual')
    expect(manual.vertices).toContainEqual({ x: 320, y: 120 })
  })

  it('resets large selection moves even when existing translated vertices are valid', async () => {
    const { graph, a, b, manual } = fixture()
    captureNodeRoutes(asGraph(graph), [a as any, b as any])
    a.y += 80
    b.y += 80
    manual.vertices = manual.vertices.map((p) => ({ x: p.x, y: p.y + 80 }))
    captureNodeRoutes(asGraph(graph), [a as any, b as any])
    await routeNodeEdges(asGraph(graph), [a as any, b as any], {
      preserveVertices: true,
    })
    expect(manual.data.routingMode).toBe('auto')
    expect(manual.vertices).not.toContainEqual({ x: 320, y: 200 })
  })

  it('does not treat resize or port-layout repair as a node layout drag', async () => {
    const { graph, a, manual } = fixture()
    captureNodeRoutes(asGraph(graph), [a as any])
    a.y = 80
    await routeNodeEdges(asGraph(graph), [a as any], { reason: 'resize' })
    expect(manual.data.routingMode).toBe('manual')
  })

  it('unions rapid requests and isolates separate graphs', async () => {
    const one = fixture(),
      two = fixture()
    one.manual.data.routingMode = 'auto'
    await Promise.all([
      routeEdge(asEdge(one.auto)),
      routeEdge(asEdge(one.manual)),
      routeEdge(asEdge(two.auto)),
    ])
    expect(one.auto.writes).toBeGreaterThan(0)
    expect(one.manual.writes).toBeGreaterThan(0)
    expect(two.auto.writes).toBeGreaterThan(0)
    expect(two.manual.writes).toBe(0)
  })

  it('invalidates queued work on graph reset even when an ID is reused', async () => {
    const { graph, auto } = fixture()
    const task = routeEdge(asEdge(auto))
    graph.edges = []
    const replacement = graph.edge(auto.id, auto.source, auto.target)
    graph.model.emit('reseted')
    await task
    expect(auto.writes).toBe(0)
    expect(replacement.writes).toBe(0)
    await routeEdge(asEdge(replacement))
    expect(replacement.writes).toBeGreaterThan(0)
  })

  it('protects a manual edit started while a route is queued', async () => {
    const { graph, auto } = fixture()
    const task = routeEdge(asEdge(auto))
    beginManualEdgeEdit(asEdge(auto))
    auto.setVertices([
      { x: 60, y: 240 },
      { x: 60, y: 340 },
      { x: 380, y: 340 },
      { x: 380, y: 240 },
    ])
    await finishManualEdgeEdit(asEdge(auto), [])
    await task
    expect(auto.writes).toBe(1)
    expect(auto.data.routingMode).toBe('manual')
    invalidateRouting(asGraph(graph))
  })

  it('does not mark a click or a round trip as manual', async () => {
    const { auto } = fixture()
    auto.data.routingMode = 'auto'
    beginManualEdgeEdit(asEdge(auto))
    await finishManualEdgeEdit(asEdge(auto), [])
    expect(auto.data.routingMode).toBe('auto')
  })

  it('does not route during history replay', async () => {
    const { graph, auto } = fixture()
    graph.history.freezed = true
    await routeEdge(asEdge(auto))
    expect(auto.writes).toBe(0)
  })

  it('allows explicit global formatting to reset manual routes', async () => {
    const { graph, manual } = fixture()
    await routeAllEdges(asGraph(graph))
    expect(manual.data.routingMode).toBe('auto')
    expect(manual.vertices.some((p) => p.y === 120)).toBe(false)
    expect(manual.data.userValue).toBe(42)
  })

  it('preserves legacy explicit vertices on local node updates', async () => {
    const { graph, a, manual } = fixture()
    delete manual.data.routingMode
    captureNodeRoutes(asGraph(graph), [a as any])
    a.y += 20
    await routeNodeEdges(asGraph(graph), [a as any])
    expect(manual.data.routingMode).toBe('manual')
    expect(manual.vertices).toContainEqual({ x: 320, y: 120 })
  })

  it('does not move unrelated paths when an unconnected node is placed over them', async () => {
    const { graph, manual } = fixture()
    const node = graph.node('unconnected', 200, 100)
    await routeNodeEdges(asGraph(graph), [node as any])
    expect(manual.writes).toBe(0)
    await routeEdges(asGraph(graph), [])
    expect(manual.writes).toBe(0)
  })

  it('discards deleted and hidden requests without writing stale models', async () => {
    const { graph, manual, auto } = fixture()
    const task = routeEdges(asGraph(graph), [asEdge(manual), asEdge(auto)])
    graph.edges = [manual]
    graph.emit('cell:removed', { cell: auto })
    manual.attrs['line/visibility'] = 'hidden'
    await task
    expect(auto.writes).toBe(0)
    expect(manual.writes).toBe(0)
  })

  it('discards pending results when the graph is disposed', async () => {
    const { graph, auto } = fixture()
    const task = routeEdge(asEdge(auto))
    getRoutingSession(asGraph(graph)).dispose()
    await task
    expect(auto.writes).toBe(0)
  })

  it('drains requests enqueued by completion microtasks without losing edges', async () => {
    const { graph, manual, auto } = fixture()
    manual.data.routingMode = 'auto'
    let queued = false
    graph.on('cell:change:*', ({ cell, key }) => {
      if (queued || cell !== auto || key !== 'vertices') return
      queued = true
      queueMicrotask(() => {
        void routeEdge(asEdge(manual))
      })
    })
    await routeEdge(asEdge(auto))
    expect(queued).toBe(true)
    expect(manual.writes).toBeGreaterThan(0)
  })

  it('invalidates queued work during an actual history replay change', async () => {
    const { graph, auto } = fixture()
    const task = routeEdge(asEdge(auto))
    graph.history.freezed = true
    auto.setVertices(
      [
        { x: 80, y: 240 },
        { x: 360, y: 240 },
      ],
      { routingWrite: true },
    )
    graph.history.freezed = false
    await task
    expect(auto.writes).toBe(1)
    expect(auto.vertices).toEqual([
      { x: 80, y: 240 },
      { x: 360, y: 240 },
    ])
  })
})
