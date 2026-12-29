import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from 'vite-plus/test'

const mocks = vi.hoisted(() => ({
  captureEdgeRoutes: vi.fn<(...args: any[]) => any>(),
  captureNodeRoutes: vi.fn<(...args: any[]) => any>(),
  ensureRoutingReady: vi.fn<(...args: any[]) => any>(async () => {}),
  fallbackEdgeToManhattan: vi.fn<(...args: any[]) => any>(),
  finishEdgeRoutes: vi.fn<(...args: any[]) => any>(),
  finishNodeRoutes: vi.fn<(...args: any[]) => any>(),
  getPortRouteGeometry: vi.fn<(...args: any[]) => any>(() => ({
    point: { x: 100, y: 100 },
    normal: { x: 1, y: 0 },
    direction: 'right',
    stubPoint: { x: 112, y: 100 },
    checkpoint: { x: 112, y: 100 },
  })),
  isCompleteNodeEdge: vi.fn<(...args: any[]) => any>(() => true),
  isRoutingNode: vi.fn<(...args: any[]) => any>(() => true),
  routeEdge: vi.fn<(...args: any[]) => any>(async () => {}),
  routeEdges: vi.fn<(...args: any[]) => any>(async () => {}),
  routeNodeEdges: vi.fn<(...args: any[]) => any>(async () => {}),
  setRightEdgeDragging: vi.fn<(...args: any[]) => any>(),
  setActiveToolEdgeId: vi.fn<(...args: any[]) => any>(),
  setHoverEdgeToolsVisible: vi.fn<(...args: any[]) => any>(),
  setIsTransforming: vi.fn<(...args: any[]) => any>(),
  setCurrentNode: vi.fn<(...args: any[]) => any>(),
}))

vi.mock('libavoid-js/x6', () => ({
  captureEdgeRoutes: mocks.captureEdgeRoutes,
  captureNodeRoutes: mocks.captureNodeRoutes,
  ensureRoutingReady: mocks.ensureRoutingReady,
  fallbackEdgeToManhattan: mocks.fallbackEdgeToManhattan,
  finishEdgeRoutes: mocks.finishEdgeRoutes,
  finishNodeRoutes: mocks.finishNodeRoutes,
  getPortRouteGeometry: mocks.getPortRouteGeometry,
  isCompleteNodeEdge: mocks.isCompleteNodeEdge,
  isRoutingNode: mocks.isRoutingNode,
  routeEdge: mocks.routeEdge,
  routeEdges: mocks.routeEdges,
  routeNodeEdges: mocks.routeNodeEdges,
}))

vi.mock('@/assets/constant', () => import('../../assets/constant'))
vi.mock('@/assets/x6Model', () => import('../../assets/x6Model'))
vi.mock(
  '@/lib/schemas/graph-model',
  () => import('../../lib/schemas/graph-model'),
)
vi.mock('@/lib/schemas/stencil', () => import('../../lib/schemas/stencil'))
vi.mock('@/lib/ladder/block', () => ({
  LADDER_BLOCK_TYPE: 'LadderController',
}))
vi.mock('@/lib/services/commonService', () => ({
  createCommonService: () => ({
    getPortGroup: (port: { group?: string } | undefined) => port?.group ?? null,
    getPrimaryModifierKey: () => 'ctrlKey',
    resolveSourceFromUpstreamEdge: () => null,
    isMouseOutCell: () => true,
    getNodeAtPoint: () => null,
  }),
}))
vi.mock(
  '@/lib/graph/edge/committed-graph',
  () => import('../../lib/graph/edge/committed-graph'),
)
vi.mock(
  '@/lib/graph/edge/connection',
  () => import('../../lib/graph/edge/connection'),
)
vi.mock(
  '@/lib/graph/edge/edge-insertion',
  () => import('../../lib/graph/edge/edge-insertion'),
)
vi.mock('@/plugin/X6patch', () => import('../../plugin/X6patch'))

vi.mock('@/lib/client/blocks', () => ({
  getBlockDefaultWidth: vi.fn<(...args: any[]) => any>(() => 8),
}))

vi.mock('@/store/flags', () => ({
  currentNode: null,
  isTransforming: false,
  setCurrentNode: mocks.setCurrentNode,
  setIsTransforming: mocks.setIsTransforming,
  setRightEdgeDragging: mocks.setRightEdgeDragging,
  setActiveToolEdgeId: mocks.setActiveToolEdgeId,
}))

vi.mock('@/plugin/edgeToolVisibility', () => ({
  setHoverEdgeToolsVisible: mocks.setHoverEdgeToolsVisible,
}))

vi.mock('@/lib/graph/view/clipboard', () => ({
  addCopiedCells: vi.fn<(...args: any[]) => any>(),
  cloneSelectedCells: vi.fn<(...args: any[]) => any>(() => ({})),
  getCellsToCopy: vi.fn<(...args: any[]) => any>(() => []),
}))

vi.mock('@/lib/graph/routing/orthogonal-branch', () => ({
  restoreBranchJoins: vi.fn<(...args: any[]) => any>(),
}))

vi.mock('@/lib/graph/view/rendering', () => ({
  flushGraphRendering: vi.fn<(...args: any[]) => any>(),
}))

vi.mock('@/lib/graph/view/canvas-font', () => ({
  syncCanvasNodeLabelFont: vi.fn<(...args: any[]) => any>(),
}))

vi.mock('@/lib/graph/view/module-content', () => ({
  findModuleLabel: vi.fn<(...args: any[]) => any>(),
  syncModuleContentLayout: vi.fn<(...args: any[]) => any>(),
  syncModuleLabel: vi.fn<(...args: any[]) => any>(),
  withModuleContentMarkup: vi.fn<(...args: any[]) => any>(
    (_v: unknown, m: unknown) => m,
  ),
}))

vi.mock('@/lib/graph/routing/selection-route-preview', () => ({
  commitSelectionRoutePreview: vi.fn<(...args: any[]) => any>(),
  createSelectionRoutePreview: vi.fn<(...args: any[]) => any>(),
  getSelectionRouteAnchor: vi.fn<(...args: any[]) => any>(),
  getSelectionRouteVertices: vi.fn<(...args: any[]) => any>(),
  updateSelectionRoutePreview: vi.fn<(...args: any[]) => any>(),
}))

vi.mock('@antv/x6', () => {
  class ToolItem {
    static getDefaults() {
      return {}
    }
    graph: any
    cell: any
    container: any = { style: {} }
    options: any = {}
    undelegateDocumentEvents() {}
    delegateDocumentEvents() {}
    guard() {
      return false
    }
    normalizeEvent(evt: any) {
      return evt
    }
  }
  const Graph = {
    registerNode: vi.fn<(...args: any[]) => any>(),
    registerEdgeTool: vi.fn<(...args: any[]) => any>(),
  }
  const Dom = {
    EventObject: class {
      constructor(
        public original: any,
        public extra: any,
      ) {}
    },
    attr: vi.fn<(...args: any[]) => any>(),
    createSvgElement: vi.fn<(...args: any[]) => any>(() => ({
      classList: { add: vi.fn<(...args: any[]) => any>() },
      setAttribute: vi.fn<(...args: any[]) => any>(),
      appendChild: vi.fn<(...args: any[]) => any>(),
      remove: vi.fn<(...args: any[]) => any>(),
    })),
    css: vi.fn<(...args: any[]) => any>(),
  }
  class CellView {}
  class NodeView {
    renderJSONMarkup() {}
    updateAttrs() {}
    rotate() {}
    startConnectting() {}
    stopMagnetDragging() {}
  }
  class EdgeView {
    getEdgeTerminal() {
      return { cell: 'e1' }
    }
    snapArrowhead() {}
    prepareArrowheadDragging() {
      return {}
    }
    onMouseUp() {
      return undefined
    }
    findRoutePoints() {
      return []
    }
    findAnchors() {
      return { source: null, target: null }
    }
    getAnchor() {
      return null
    }
  }
  class Model {
    removeCell() {}
  }
  class Node {}
  class Scroller {}
  class Transform {}
  const Shape = { Edge: class {} }
  const routerPresets = { orth: vi.fn<(...args: any[]) => any>() }
  return {
    CellView,
    Dom,
    EdgeView,
    FunctionExt: { throttle: (fn: unknown) => fn },
    Graph,
    Model,
    Node,
    NodeView,
    Scroller,
    Shape,
    ToolItem,
    Transform,
    routerPresets,
  }
})

vi.mock('@antv/x6/es/plugin/selection/selection', () => {
  class SelectionImpl {
    select() {}
    unselect() {}
    reset() {}
    clean() {}
    stopSelecting() {}
    updateContainer() {}
    applyDraggingPreview() {}
    getCellViewsInArea() {
      return []
    }
  }
  return { SelectionImpl }
})

import { EdgeView, NodeView } from '@antv/x6'
import { SelectionImpl } from '@antv/x6/es/plugin/selection/selection'
import { edgeInsertionPreviews } from '../../lib/graph/edge/committed-graph'
import { connectAvailablePorts } from '../../lib/graph/edge/connection'
import {
  clearEdgeInsertionPreview,
  commitEdgeInsertion,
  createNodeDragHandlers,
} from '../../lib/graph/edge/edge-insertion'
import { createTransformHandlers } from '../../lib/graph/view/transform'
import { createMouseGestureHandlers } from '../../lib/interaction/mouse-gestures'
import { registerRatioAnchorTool } from '../../plugin/ratioAnchorTool'
import { finishInterruptedEdgeMouseDrag } from '../../plugin/X6patch'

function makeFakeNode(
  id: string,
  ports: Array<{ id: string; group: 'in' | 'out' | 'inSYS' | 'outSYS' }> = [
    { id: 'in1', group: 'in' },
    { id: 'out1', group: 'out' },
  ],
  extraData: Record<string, unknown> = {},
) {
  let pos = { x: 10, y: 20 }
  let size = { width: 180, height: 96 }
  let data: Record<string, unknown> = { ...extraData }
  const attrs: Record<string, Record<string, unknown>> = {
    label: { text: 'Block' },
  }
  return {
    id,
    isNode: () => true,
    isEdge: () => false,
    getPorts: () => ports,
    getPort: (portId: string) => ports.find((p) => p.id === portId),
    getPosition: () => ({ ...pos }),
    setPosition: (next: { x: number; y: number }) => {
      pos = { ...next }
    },
    position: (x: number, y: number) => {
      pos = { x, y }
    },
    getSize: () => ({ ...size }),
    resize: (width: number, height: number) => {
      size = { width, height }
    },
    getBBox: () => ({
      x: pos.x,
      y: pos.y,
      width: size.width,
      height: size.height,
      bbox: () => ({
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
      }),
      getCenter: () => ({
        x: pos.x + size.width / 2,
        y: pos.y + size.height / 2,
      }),
      containsPoint: () => false,
    }),
    getAngle: () => 0,
    getDescendants: () => [],
    translate: vi.fn<(...args: any[]) => any>(),
    getData: () => data,
    setData: (next: Record<string, unknown>) => {
      data = next
    },
    prop: vi.fn<(...args: any[]) => any>(),
    attr: (path: string, value?: unknown) => {
      if (value !== undefined) {
        const [k, sub] = path.split('/')
        attrs[k] = { ...attrs[k], [sub]: value }
      }
      return attrs
    },
  }
}

function makeFakeEdge(
  id: string,
  source: { cell: string; port: string },
  target: { cell: string; port: string },
) {
  let src: any = source
  let tgt: any = target
  const data: Record<string, unknown> = {}
  return {
    id,
    isNode: () => false,
    isEdge: () => true,
    getSource: () => src,
    getTarget: () => tgt,
    setSource: (next: any) => {
      src = next
    },
    setTarget: (next: any) => {
      tgt = next
    },
    getSourceCellId: () => src?.cell,
    getTargetCellId: () => tgt?.cell,
    getSourcePortId: () => src?.port,
    getTargetPortId: () => tgt?.port,
    getSourceCell: () => null,
    getTargetCell: () => null,
    getVertices: () => [],
    getData: () => data,
    getAttrs: () => ({ line: { stroke: '#333' } }),
    attr: vi.fn<(...args: any[]) => any>(),
    prop: vi.fn<(...args: any[]) => any>(),
  }
}

function makeFakeGraph(cells: any[] = []) {
  const cellMap = new Map<string, any>(cells.map((c) => [c.id, c]))
  let undoStackSize = 0
  const graph: any = {
    disposed: false,
    container: {
      style: {},
      contains: () => false,
      querySelector: () => null,
    },
    view: {
      guard: () => true,
      overlay: { appendChild: vi.fn<(...args: any[]) => any>() },
      decorator: { children: [] },
      undelegateDocumentEvents: vi.fn<(...args: any[]) => any>(),
      delegateEvents: vi.fn<(...args: any[]) => any>(),
      getEventData: () => ({}),
      setEventData: vi.fn<(...args: any[]) => any>(),
    },
    model: {
      stopBatch: vi.fn<(...args: any[]) => any>(),
    },
    getPlugin: () => undefined,
    getCellById: (id: string) => cellMap.get(id) ?? null,
    hasCell: (cell: any) => cellMap.get(cell.id) === cell,
    getCells: () => [...cellMap.values()],
    getConnectedEdges: () => [],
    getEdges: () => [...cellMap.values()].filter((c) => c.isEdge?.()),
    addEdge: vi.fn<(...args: any[]) => any>((spec: any) => {
      const edge = makeFakeEdge(
        `edge-${cellMap.size + 1}`,
        spec.source,
        spec.target ?? { cell: '', port: '' },
      )
      cellMap.set(edge.id, edge)
      return edge
    }),
    removeCells: vi.fn<(...args: any[]) => any>((items: any[]) => {
      for (const item of items) cellMap.delete(item.id)
    }),
    removeCell: vi.fn<(...args: any[]) => any>((item: any) => {
      cellMap.delete(item.id)
    }),
    resetSelection: vi.fn<(...args: any[]) => any>(),
    getSelectedCells: () => [],
    startBatch: vi.fn<(...args: any[]) => any>(() => {
      undoStackSize += 1
    }),
    stopBatch: vi.fn<(...args: any[]) => any>(),
    isHistoryEnabled: () => true,
    getUndoStackSize: () => undoStackSize,
    undoAndCancel: vi.fn<(...args: any[]) => any>(),
    isKeyboardEnabled: () => true,
    disableKeyboard: vi.fn<(...args: any[]) => any>(),
    enableKeyboard: vi.fn<(...args: any[]) => any>(),
    localToClient: (x: any, y?: any) =>
      typeof x === 'object' ? { x: x.x, y: x.y } : { x, y },
    clientToLocal: (x: number, y: number) => ({ x, y }),
    pageToLocal: (x: number, y: number) => ({ x, y }),
    snapToGrid: (x: number, y: number) => ({ x, y }),
    findViewByCell: () => null,
    findViewByElem: () => null,
    createTransformWidget: vi.fn<(...args: any[]) => any>(),
    clearTransformWidgets: vi.fn<(...args: any[]) => any>(),
    toJSON: () => ({ cells: [] }),
  }
  return graph
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.ensureRoutingReady.mockReset()
  mocks.ensureRoutingReady.mockImplementation(async () => {})
  mocks.routeEdge.mockReset()
  mocks.routeEdge.mockImplementation(async () => {})
  mocks.routeEdges.mockReset()
  mocks.routeEdges.mockImplementation(async () => {})
  mocks.routeNodeEdges.mockReset()
  mocks.routeNodeEdges.mockImplementation(async () => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('BUG-06: post-dispose guards across edge-insertion, connection, transform, mouse-gestures, X6patch, and RatioAnchorTool', () => {
  test('clearEdgeInsertionPreview deletes WeakMap entry and skips attr/removeCells when disposed', () => {
    const node = makeFakeNode('n1')
    const targetEdge = makeFakeEdge(
      'e1',
      { cell: 'a', port: 'out1' },
      { cell: 'b', port: 'in1' },
    )
    const previewEdge = makeFakeEdge(
      'p1',
      { cell: 'a', port: 'out1' },
      { cell: 'n1', port: 'in1' },
    )
    const graph = makeFakeGraph([node, targetEdge, previewEdge])
    edgeInsertionPreviews.set(graph, {
      node: node as any,
      ownerWasInGraph: true,
      targetEdge: targetEdge as any,
      targetVisibility: undefined,
      snapPoint: { x: 10, y: 10 },
      previewEdges: [previewEdge as any],
    })
    graph.disposed = true

    clearEdgeInsertionPreview(graph)

    expect(edgeInsertionPreviews.has(graph)).toBe(false)
    expect(targetEdge.attr).not.toHaveBeenCalled()
    expect(graph.removeCells).not.toHaveBeenCalled()
  })

  test('commitEdgeInsertion bails out when disposed and skips stopBatch if disposed during routeEdges', async () => {
    const src = makeFakeNode('src', [{ id: 'out1', group: 'out' }])
    const tgt = makeFakeNode('tgt', [{ id: 'in1', group: 'in' }])
    const node = makeFakeNode('n1')
    const targetEdge = makeFakeEdge(
      'e1',
      { cell: 'src', port: 'out1' },
      { cell: 'tgt', port: 'in1' },
    )
    targetEdge.getSourceCell = () => src as any
    targetEdge.getTargetCell = () => tgt as any
    const previewEdge = makeFakeEdge(
      'p1',
      { cell: 'src', port: 'out1' },
      { cell: 'n1', port: 'in1' },
    )
    const graph = makeFakeGraph([src, tgt, targetEdge, previewEdge])

    edgeInsertionPreviews.set(graph, {
      node: node as any,
      ownerWasInGraph: false,
      targetEdge: targetEdge as any,
      targetVisibility: undefined,
      snapPoint: { x: 50, y: 50 },
      previewEdges: [previewEdge as any],
    })
    graph.disposed = true
    expect(await commitEdgeInsertion(graph, node as any)).toBe(false)
    expect(edgeInsertionPreviews.has(graph)).toBe(false)
    expect(graph.startBatch).not.toHaveBeenCalled()

    graph.disposed = false
    edgeInsertionPreviews.set(graph, {
      node: node as any,
      ownerWasInGraph: false,
      targetEdge: targetEdge as any,
      targetVisibility: undefined,
      snapPoint: { x: 50, y: 50 },
      previewEdges: [previewEdge as any],
    })
    mocks.routeEdges.mockImplementationOnce(async () => {
      graph.disposed = true
    })

    await commitEdgeInsertion(graph, node as any)

    expect(graph.startBatch).toHaveBeenCalledWith('insert-node-on-edge')
    expect(graph.stopBatch).not.toHaveBeenCalled()
  })

  test('nodeAddedHandler, nodeMovedHandler, and insertion.dispose guard against graph.disposed', async () => {
    const src = makeFakeNode('src', [{ id: 'out1', group: 'out' }])
    const tgt = makeFakeNode('tgt', [{ id: 'in1', group: 'in' }])
    const node = makeFakeNode('n1')
    const targetEdge = makeFakeEdge(
      'e1',
      { cell: 'src', port: 'out1' },
      { cell: 'tgt', port: 'in1' },
    )
    targetEdge.getSourceCell = () => src as any
    targetEdge.getTargetCell = () => tgt as any
    const graph = makeFakeGraph([src, tgt, node, targetEdge])
    const { insertion } = createNodeDragHandlers(graph)

    insertion.nodeMovingHandler({ node: node as any } as any)
    expect(graph.startBatch).toHaveBeenCalledWith('move-routing-node')
    graph.disposed = true
    insertion.dispose()
    expect(mocks.finishNodeRoutes).not.toHaveBeenCalled()
    expect(graph.stopBatch).not.toHaveBeenCalled()

    graph.disposed = false
    edgeInsertionPreviews.set(graph, {
      node: node as any,
      ownerWasInGraph: true,
      targetEdge: targetEdge as any,
      targetVisibility: undefined,
      snapPoint: { x: 50, y: 50 },
      previewEdges: [],
    })
    mocks.routeEdges.mockImplementationOnce(async () => {
      graph.disposed = true
    })
    await insertion.nodeAddedHandler({
      node: node as any,
      options: { stencil: true },
    } as any)
    expect(mocks.routeNodeEdges).not.toHaveBeenCalled()

    graph.disposed = false
    insertion.nodeMovingHandler({ node: node as any } as any)
    edgeInsertionPreviews.set(graph, {
      node: node as any,
      ownerWasInGraph: true,
      targetEdge: targetEdge as any,
      targetVisibility: undefined,
      snapPoint: { x: 50, y: 50 },
      previewEdges: [],
    })
    mocks.routeEdges.mockImplementationOnce(async () => {
      graph.disposed = true
    })
    await insertion.nodeMovedHandler({ node: node as any } as any)
    expect(mocks.finishNodeRoutes).not.toHaveBeenCalled()
    expect(mocks.routeNodeEdges).not.toHaveBeenCalled()
  })

  test('connectAvailablePorts bails out if graph disposes during ensureRoutingReady or routeEdges', async () => {
    const src = makeFakeNode('src', [{ id: 'out1', group: 'out' }])
    const tgt = makeFakeNode('tgt', [{ id: 'in1', group: 'in' }])
    const graph = makeFakeGraph([src, tgt])

    mocks.ensureRoutingReady.mockImplementationOnce(async () => {
      graph.disposed = true
    })
    expect(await connectAvailablePorts(graph, src as any, tgt as any)).toBe(0)
    expect(graph.startBatch).not.toHaveBeenCalled()

    graph.disposed = false
    mocks.routeEdges.mockImplementationOnce(async () => {
      graph.disposed = true
    })
    await connectAvailablePorts(graph, src as any, tgt as any)
    expect(graph.startBatch).toHaveBeenCalledWith('connect-available-ports')
    expect(graph.stopBatch).not.toHaveBeenCalled()
  })

  test('transform.dispose and nodeResizedHandler skip finishNodeRoutes and stopBatch when disposed', async () => {
    const node = makeFakeNode('n1')
    const graph = makeFakeGraph([node])
    const transform = createTransformHandlers(graph)

    transform.graph['node:resize']({ node: node as any } as any)
    expect(graph.startBatch).toHaveBeenCalledWith('transform-routing-node')
    graph.disposed = true
    transform.dispose()
    expect(mocks.finishNodeRoutes).not.toHaveBeenCalled()
    expect(graph.stopBatch).not.toHaveBeenCalled()
    expect(mocks.setIsTransforming).toHaveBeenCalledWith(false)
    expect(mocks.setCurrentNode).toHaveBeenCalledWith(null)

    graph.disposed = false
    transform.graph['node:resize']({ node: node as any } as any)
    mocks.routeNodeEdges.mockImplementationOnce(async () => {
      graph.disposed = true
    })
    transform.graph['node:resized']({ node: node as any } as any)
    await vi.waitFor(() => {
      expect(mocks.routeNodeEdges).toHaveBeenCalled()
    })
    expect(mocks.finishNodeRoutes).not.toHaveBeenCalled()
    expect(graph.stopBatch).not.toHaveBeenCalled()
  })

  test('mouse-gestures.dispose clears active edge-branch and pending timers without calling stopBatch or resetSelection on disposed graph', () => {
    vi.useFakeTimers()
    const origWindow = globalThis.window
    const origDocument = globalThis.document
    const origElement = globalThis.Element
    const origHtmlElement = globalThis.HTMLElement
    class MockElement {
      closest() {
        return null
      }
    }
    const windowMock = {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      cancelAnimationFrame: vi.fn<(...args: any[]) => any>(),
      requestAnimationFrame: vi.fn<(...args: any[]) => any>(() => 1),
    }
    ;(globalThis as any).window = windowMock
    ;(globalThis as any).document = { activeElement: null }
    ;(globalThis as any).Element = MockElement
    ;(globalThis as any).HTMLElement = MockElement

    try {
      const edge = makeFakeEdge(
        'e1',
        { cell: 'a', port: 'out1' },
        { cell: 'b', port: 'in1' },
      )
      const tempEdge = makeFakeEdge(
        'e2',
        { cell: 'e1', port: '' },
        { cell: 'b', port: 'in1' },
      )
      const edgeView = {
        cell: edge,
        getEventData: () => ({}),
        getClosestPointRatio: () => 0.5,
        prepareArrowheadDragging: () => ({}),
        setEventData: vi.fn<(...args: any[]) => any>(),
      }
      const tempView = {
        cell: tempEdge,
        prepareArrowheadDragging: () => ({}),
        setEventData: vi.fn<(...args: any[]) => any>(),
      }
      const graph = makeFakeGraph([edge, tempEdge])
      graph.view.getEventData = () => ({ currentView: edgeView })
      graph.findViewByElem = () => edgeView
      graph.findViewByCell = (cell: any) =>
        cell.id === 'e1' ? edgeView : tempView
      graph.addEdge = vi.fn<(...args: any[]) => any>(() => tempEdge)

      const handlers = createMouseGestureHandlers(graph)
      const downEvt = {
        button: 2,
        buttons: 2,
        clientX: 10,
        clientY: 10,
        pageX: 10,
        pageY: 10,
        target: new MockElement(),
        preventDefault: vi.fn<(...args: any[]) => any>(),
        stopPropagation: vi.fn<(...args: any[]) => any>(),
      } as unknown as MouseEvent
      handlers.onMouseDown(downEvt)
      handlers.handleEdgeBranchMouseDown({
        edge: edge as any,
        e: downEvt as any,
      } as any)
      handlers.onMouseMove({
        buttons: 2,
        clientX: 40,
        clientY: 40,
        preventDefault: vi.fn<(...args: any[]) => any>(),
      } as unknown as MouseEvent)
      handlers.onMouseUp({
        button: 2,
        buttons: 0,
        clientX: 40,
        clientY: 40,
        target: windowMock,
        preventDefault: vi.fn<(...args: any[]) => any>(),
      } as unknown as MouseEvent)

      handlers.onMouseDown(downEvt)
      handlers.handleEdgeBranchMouseDown({
        edge: edge as any,
        e: downEvt as any,
      } as any)
      handlers.onMouseMove({
        buttons: 2,
        clientX: 50,
        clientY: 50,
        preventDefault: vi.fn<(...args: any[]) => any>(),
      } as unknown as MouseEvent)

      graph.resetSelection.mockClear()
      graph.removeCell.mockClear()
      graph.removeCells.mockClear()
      graph.stopBatch.mockClear()
      graph.disposed = true
      handlers.dispose()
      vi.runAllTimers()

      expect(graph.view.undelegateDocumentEvents).not.toHaveBeenCalled()
      expect(graph.removeCell).not.toHaveBeenCalled()
      expect(graph.removeCells).not.toHaveBeenCalled()
      expect(graph.resetSelection).not.toHaveBeenCalled()
      expect(graph.stopBatch).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
      ;(globalThis as any).window = origWindow
      ;(globalThis as any).document = origDocument
      ;(globalThis as any).Element = origElement
      ;(globalThis as any).HTMLElement = origHtmlElement
    }
  })

  test('RatioAnchorTool cancelDrag and onMouseUp skip finishEdgeRoutes and stopBatch when graph is disposed', async () => {
    const origWindow = globalThis.window
    const origDocument = globalThis.document
    ;(globalThis as any).window = {
      addEventListener: vi.fn<(...args: any[]) => any>(),
      removeEventListener: vi.fn<(...args: any[]) => any>(),
    }
    ;(globalThis as any).document = {
      elementFromPoint: () => null,
    }

    try {
      const { Graph } = await import('@antv/x6')
      registerRatioAnchorTool()
      const registerCall = (Graph.registerEdgeTool as any).mock.calls.find(
        (c: any[]) => c[0] === 'ratio-anchor',
      )
      expect(registerCall).toBeTruthy()
      const RatioAnchorToolCtor = registerCall[1]

      const graph = makeFakeGraph()
      const edge = makeFakeEdge(
        'e-branch',
        { cell: 'e1', port: '' },
        { cell: 'n1', port: 'in1' },
      )
      const tool = new RatioAnchorToolCtor()
      tool.graph = graph
      tool.cell = edge
      tool.container = { style: {} }

      tool.onMouseDown({
        stopPropagation: vi.fn<(...args: any[]) => any>(),
        preventDefault: vi.fn<(...args: any[]) => any>(),
        data: {},
      })
      expect(graph.startBatch).toHaveBeenCalledWith('move-branch-anchor', {
        ui: true,
      })
      graph.disposed = true
      tool.onRemove()
      expect(mocks.finishEdgeRoutes).not.toHaveBeenCalled()
      expect(graph.stopBatch).not.toHaveBeenCalled()

      graph.disposed = false
      tool.onMouseDown({
        stopPropagation: vi.fn<(...args: any[]) => any>(),
        preventDefault: vi.fn<(...args: any[]) => any>(),
        data: {},
      })
      mocks.routeEdge.mockImplementationOnce(async () => {
        graph.disposed = true
      })
      await tool.onMouseUp({ clientX: 0, clientY: 0 })
      expect(mocks.finishEdgeRoutes).not.toHaveBeenCalled()
      expect(graph.stopBatch).not.toHaveBeenCalled()
    } finally {
      ;(globalThis as any).window = origWindow
      ;(globalThis as any).document = origDocument
    }
  })

  test('X6patch selection stopSelecting, EdgeView.onMouseUp, NodeView.stopMagnetDragging, and finishInterruptedEdgeMouseDrag guard against graph.disposed', async () => {
    const origSvgElement = globalThis.SVGElement
    ;(globalThis as any).SVGElement = class {}
    try {
      const src = makeFakeNode('src')
      const tgt = makeFakeNode('tgt')
      const boundaryEdge = makeFakeEdge(
        'eb',
        { cell: 'src', port: 'out1' },
        { cell: 'tgt', port: 'in1' },
      )
      boundaryEdge.getSourceCell = () => src as any
      boundaryEdge.getTargetCell = () => tgt as any
      const graph = makeFakeGraph([src, tgt, boundaryEdge])
      graph.getConnectedEdges = () => [boundaryEdge]

      graph.disposed = true
      finishInterruptedEdgeMouseDrag(graph, {} as any, {} as any)
      expect(graph.view.undelegateDocumentEvents).not.toHaveBeenCalled()
      graph.disposed = false

      const selection: any = new (SelectionImpl as any)()
      selection.cid = 'sel-1'
      selection.graph = graph
      selection.options = { following: true }
      selection.translatingCache = { selectedNodes: [src] }
      selection.collection = { toArray: () => [src] }
      selection.dragPendingOffset = null
      selection.getEventData = () => ({})
      selection.getSelectingRect = () => null
      selection.updateContainerPosition = vi.fn<(...args: any[]) => any>()
      selection.applyDraggingPreview({ dx: 10, dy: 0 })

      mocks.routeEdges.mockImplementationOnce(async () => {
        graph.disposed = true
      })
      selection.stopSelecting({} as any)
      await vi.waitFor(() => {
        expect(mocks.routeEdges).toHaveBeenCalled()
      })
      expect(mocks.finishEdgeRoutes).not.toHaveBeenCalled()
      expect(graph.stopBatch).not.toHaveBeenCalled()

      graph.disposed = false
      const edgeView: any = new (EdgeView as any)()
      edgeView.graph = graph
      edgeView.cell = boundaryEdge
      edgeView.getEventData = () => ({ action: 'drag-arrowhead' })
      mocks.routeEdge.mockImplementationOnce(async () => {
        graph.disposed = true
      })
      edgeView.onMouseUp({}, 0, 0)
      await vi.waitFor(() => {
        expect(mocks.routeEdge).toHaveBeenCalled()
      })
      expect(mocks.finishEdgeRoutes).not.toHaveBeenCalled()
      expect(graph.stopBatch).not.toHaveBeenCalled()

      graph.disposed = false
      mocks.routeEdge.mockClear()
      const nodeView: any = new (NodeView as any)()
      nodeView.graph = graph
      nodeView.getEventData = () => ({
        reverseSourceDrag: true,
        edgeView: {
          cell: boundaryEdge,
          onMouseUp: vi.fn<(...args: any[]) => any>(),
        },
      })
      mocks.routeEdge.mockImplementationOnce(async () => {
        graph.disposed = true
      })
      nodeView.stopMagnetDragging({}, 0, 0)
      await vi.waitFor(() => {
        expect(mocks.routeEdge).toHaveBeenCalledTimes(1)
      })
      expect(graph.model.stopBatch).not.toHaveBeenCalled()
    } finally {
      ;(globalThis as any).SVGElement = origSvgElement
    }
  })
})
