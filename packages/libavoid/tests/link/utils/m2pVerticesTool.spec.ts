import { describe, expect, it, vi } from 'vite-plus/test'
import {
  moveVertexCorner,
  moveVertexPairSegment,
  registerM2PVerticesTool,
} from '@/utils/plugin/m2pVerticesTool'

const registry = vi.hoisted(() => ({ register: vi.fn() }))

vi.mock('@/services/routing-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/routing-service')>()),
  getPortRouteGeometry: (node: { stubPoint: Vertex }) => ({
    stubPoint: node.stubPoint,
  }),
}))

// Exercise the custom handlers without an SVG DOM. Keep the base batch contract.
vi.mock('@antv/x6', () => ({
  Graph: { registerEdgeTool: registry.register },
  edgeToolPresets: {
    vertices: class {
      static defaults = {}
      cid = 'test-tool'
      cellView: any
      render = vi.fn()
      getMouseEventArgs(e: any) {
        return e
      }
      onHandleChange() {
        this.cellView.cell.startBatch('move-vertex')
      }
      onHandleChanged() {
        this.cellView.cell.stopBatch('move-vertex')
      }
      onRender() {
        return this
      }
    },
  },
}))

type Vertex = { x: number; y: number }
const corner = [
  { x: 20, y: 60 },
  { x: 80, y: 60 },
  { x: 80, y: 120 },
]

function expectOrthogonal(points: Vertex[]) {
  points.slice(1).forEach((point, i) => {
    expect(point.x === points[i].x || point.y === points[i].y).toBe(true)
  })
}

function createDrag(points: Vertex[], index: number, protectedStubs = false) {
  registerM2PVerticesTool()
  const Tool = registry.register.mock.lastCall![1]
  const tool = new Tool()
  let vertices = structuredClone(points)
  const cell = {
    getVertices: () => vertices,
    setVertices: vi.fn((next: Vertex[]) => {
      vertices = next
    }),
    getSourceCell: () =>
      protectedStubs ? { isNode: () => true, stubPoint: points[0] } : undefined,
    getTargetCell: () =>
      protectedStubs
        ? { isNode: () => true, stubPoint: points.at(-1) }
        : undefined,
    getSourcePortId: () => (protectedStubs ? 'source' : undefined),
    getTargetPortId: () => (protectedStubs ? 'target' : undefined),
    startBatch: vi.fn(),
    stopBatch: vi.fn(),
  }
  tool.cellView = { cell }
  const handle = { options: { index }, updatePosition: vi.fn() }
  tool.onHandleChange({ handle, e: { x: 0, y: 0 } })
  return {
    tool,
    cell,
    handle,
    move: (x: number, y: number) =>
      tool.onHandleChanging({ handle, e: { x, y } }),
    finish: () => tool.onHandleChanged({ handle, e: { x: 0, y: 0 } }),
    vertices: () => vertices,
  }
}

describe('corner geometry', () => {
  it.each([
    [30, 20],
    [-30, 20],
    [30, -20],
    [-30, -20],
    [30, 0],
    [0, 20],
  ])(
    'moves both orientations by (%s, %s) without mutating the snapshot',
    (dx, dy) => {
      for (const transpose of [false, true]) {
        const points = [{ x: 20, y: 0 }, ...corner, { x: 160, y: 120 }].map(
          (p) => (transpose ? { x: p.y, y: p.x } : p),
        )
        const snapshot = structuredClone(points)
        const result = moveVertexCorner(points, 2, dx, dy, false, false)
        expect(result[2]).toEqual({ x: points[2].x + dx, y: points[2].y + dy })
        expect(result[1]).toEqual(
          transpose
            ? { x: points[1].x + dx, y: points[1].y }
            : { x: points[1].x, y: points[1].y + dy },
        )
        expect(result[3]).toEqual(
          transpose
            ? { x: points[3].x, y: points[3].y + dy }
            : { x: points[3].x + dx, y: points[3].y },
        )
        expect(result[0]).toEqual(points[0])
        expect(result[4]).toEqual(points[4])
        expectOrthogonal(result)
        expect(points).toEqual(snapshot)
      }
    },
  )

  it.each([
    [true, false],
    [false, true],
    [true, true],
  ])('preserves protected stubs: source=%s target=%s', (source, target) => {
    const expected = [
      ...(source ? [corner[0]] : []),
      { x: 20, y: 80 },
      { x: 110, y: 80 },
      { x: 110, y: 120 },
      ...(target ? [corner[2]] : []),
    ]
    expect(moveVertexCorner(corner, 1, 30, 20, source, target)).toEqual(
      expected,
    )
    expectOrthogonal(expected)
    expect(moveVertexCorner(corner, 1, 0, 0, source, target)).toEqual(corner)
    expect(moveVertexCorner(corner, 1, 30, 20, source, target)).toEqual(
      expected,
    )
  })

  it('only inserts a bridge on the axis that moved', () => {
    expect(moveVertexCorner(corner, 1, 30, 0, true, true)).toEqual([
      corner[0],
      { x: 110, y: 60 },
      { x: 110, y: 120 },
      corner[2],
    ])
    expect(moveVertexCorner(corner, 1, 0, 20, true, true)).toEqual([
      corner[0],
      { x: 20, y: 80 },
      { x: 80, y: 80 },
      corner[2],
    ])
  })

  it('allows crossing neighbors while preserving orthogonality', () => {
    expectOrthogonal(moveVertexCorner(corner, 1, -100, 100, false, false))
  })
})

describe('drag lifecycle', () => {
  it('keeps stub bridges bounded throughout direction changes and removes them at the origin', () => {
    const drag = createDrag(corner, 1, true)
    drag.move(30, 20)
    expect(drag.vertices()).toHaveLength(5)
    drag.move(40, 30)
    expect(drag.vertices()).toHaveLength(5)
    expect(drag.vertices()[0]).toEqual(corner[0])
    expect(drag.vertices().at(-1)).toEqual(corner[2])
    drag.move(0, 30)
    expect(drag.vertices()).toHaveLength(4)
    drag.move(0, 0)
    expect(drag.vertices()).toEqual(corner)
    drag.finish()
    expect(drag.vertices()).toEqual(corner)
  })

  it('preserves protected endpoint positions when dragging a stub directly', () => {
    const drag = createDrag(corner, 0, true)
    drag.move(0, 20)
    drag.move(30, 40)
    expect(drag.vertices()).toEqual([
      corner[0],
      { x: 20, y: 100 },
      { x: 80, y: 100 },
      corner[2],
    ])
    drag.move(0, 0)
    expect(drag.vertices()).toEqual(corner)
  })

  it('does not simplify during a drag even if rendered', () => {
    const drag = createDrag(corner, 1)
    drag.move(-60, 0)
    drag.tool.onRender()
    expect(drag.vertices()).toHaveLength(3)
    drag.finish()
    expect(drag.vertices()).toHaveLength(2)
  })

  it('changes direction freely and restores the origin using the saved index', () => {
    const drag = createDrag(corner, 1)
    drag.move(30, 0)
    drag.handle.options.index = 2 // Live handle indices must not replace the snapshot index.
    drag.move(30, 20)
    expect(drag.vertices()).toEqual([
      { x: 20, y: 80 },
      { x: 110, y: 80 },
      { x: 110, y: 120 },
    ])
    drag.move(0, 20)
    expect(drag.vertices()[1]).toEqual({ x: 80, y: 80 })
    drag.move(0, 0)
    expect(drag.vertices()).toEqual(corner)
    expect(drag.handle.updatePosition).toHaveBeenLastCalledWith(80, 60)
    expect(drag.cell.setVertices).toHaveBeenLastCalledWith(corner, {
      ui: true,
      toolId: 'test-tool',
    })
  })

  it('cleans collapsed points before closing the single move batch', async () => {
    const drag = createDrag(corner, 1)
    drag.move(-60, 0)
    expect(drag.vertices()).toHaveLength(3)
    await drag.finish()
    expect(drag.vertices()).toEqual([
      { x: 20, y: 60 },
      { x: 20, y: 120 },
    ])
    expect(drag.cell.startBatch).toHaveBeenCalledExactlyOnceWith('move-vertex')
    expect(drag.cell.stopBatch).toHaveBeenCalledExactlyOnceWith('move-vertex')
    expect(drag.cell.setVertices.mock.invocationCallOrder.at(-1)).toBeLessThan(
      drag.cell.stopBatch.mock.invocationCallOrder[0],
    )
    expect(drag.tool.render).toHaveBeenCalledOnce()
  })

  it('keeps endpoint dragging on its original axis and restores the origin', () => {
    const drag = createDrag(corner, 0)
    drag.move(0, 20)
    drag.move(30, 40)
    expect(drag.vertices()).toEqual([
      { x: 20, y: 100 },
      { x: 80, y: 100 },
      corner[2],
    ])
    drag.move(0, 0)
    expect(drag.vertices()).toEqual(corner)
  })
})

describe('segment regression', () => {
  it('moves horizontal and vertical segments on one axis only', () => {
    expect(moveVertexPairSegment(corner, 0, 1, 'y', 20, false, false)).toEqual([
      { x: 20, y: 80 },
      { x: 80, y: 80 },
      corner[2],
    ])
    expect(moveVertexPairSegment(corner, 1, 2, 'x', 30, false, false)).toEqual([
      corner[0],
      { x: 110, y: 60 },
      { x: 110, y: 120 },
    ])
  })
})
