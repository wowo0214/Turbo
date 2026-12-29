import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from 'vite-plus/test'
import { create } from 'zustand'
import type { Graph } from '@antv/x6'

const mocks = vi.hoisted(() => ({
  ensureRoutingReady: vi.fn<() => Promise<void>>(),
  routeEdgesImmediately: vi.fn<() => void>(),
  arrangeGraph: vi.fn<() => Promise<boolean>>(),
  updateBlockParameters: vi.fn<() => Promise<void>>(),
  syncBlockParameterView: vi.fn<() => void>(),
  rotateNodesWithRouting: vi.fn<() => Promise<void>>(),
  getNodeFlipAxis: vi.fn<() => 'horizontal' | 'vertical' | undefined>(),
  getCatalogBlock: vi.fn<(type: string) => unknown>(),
  captureCommittedGraph: vi.fn<() => { cells: unknown[] }>(),
}))

const mockSubGraphStore = create<{
  currentGraphId: string
  subGraphs: Record<string, { name: string }>
  catalogVersion: number
}>(() => ({
  currentGraphId: 'root',
  subGraphs: { root: { name: 'Root' }, sub1: { name: 'Sub1' } },
  catalogVersion: 1,
}))

vi.mock('libavoid-js/x6', () => ({
  ensureRoutingReady: mocks.ensureRoutingReady,
  routeEdgesImmediately: mocks.routeEdgesImmediately,
}))

vi.mock('@/lib/graph/layout/auto-arrange', () => ({
  arrangeGraph: mocks.arrangeGraph,
}))

vi.mock('@/lib/graph/params/block-param', () => ({
  updateBlockParameters: mocks.updateBlockParameters,
  syncBlockParameterView: mocks.syncBlockParameterView,
}))

vi.mock('@/lib/interaction/context-menu', () => ({
  getNodeFlipAxis: mocks.getNodeFlipAxis,
  rotateNodesWithRouting: mocks.rotateNodesWithRouting,
}))

vi.mock('@/assets/constant', async () => await import('../../assets/constant'))

vi.mock('@/lib/graph/params/block-parameter-rules', async () => {
  return await import('../../lib/graph/params/block-parameter-rules')
})

vi.mock('@/lib/graph/params/solvers', async () => {
  return await import('../../lib/graph/params/solvers')
})

vi.mock('@/store/interpreterStore', async () => {
  return await import('../../store/interpreterStore')
})

vi.mock('@/lib/client/blocks', () => ({
  getCatalogBlock: mocks.getCatalogBlock,
  fetchBlockResources: vi.fn<() => Promise<{ blocks: never[] }>>(async () => ({
    blocks: [],
  })),
}))

vi.mock('@/lib/graph/edge/committed-graph', () => ({
  captureCommittedGraph: mocks.captureCommittedGraph,
}))

vi.mock('@/lib/graph/view/rendering', () => ({
  flushGraphRendering: vi.fn<() => void>(),
}))

vi.mock('@/lib/graph/view/module-label-visibility', () => ({
  canSetModuleLabelVisibility: vi.fn<() => boolean>(() => false),
  getModuleLabelVisibility: vi.fn<() => string>(() => 'auto'),
  setModuleLabelVisibility: vi.fn<() => void>(),
}))

vi.mock('@/lib/interaction/annotation', () => ({
  addTextAnnotation: vi.fn<() => void>(),
}))

vi.mock('@/lib/services/commonService', () => ({
  createCommonService: () => ({
    getPortGroup: (port: { group?: string }) =>
      port.group === 'out' ? 'out' : 'in',
    isIONode: () => false,
    resolveSourceFromUpstreamEdge: () => null,
    getNodeType: (cell: { data?: { type?: string } }) =>
      cell.data?.type ?? 'Unknown',
  }),
}))

vi.mock('@/lib/services/interactiveService', () => ({
  createInteractiveService: () => ({
    createPlacedNode: (
      _graph: unknown,
      block: {
        data: Record<string, unknown>
        ports?: { items?: { id: string; group: string }[] }
      },
      x: number,
      y: number,
    ) =>
      createFakeNode(nextNodeId(), block.data, block.ports?.items ?? [], x, y),
    createCatalogNode: () => createFakeNode('cat', {}, []),
    zoomToFitWithVirtual: vi.fn<() => void>(),
  }),
}))

vi.mock('@/store/subGraphStore', () => ({
  useSubGraphStore: mockSubGraphStore,
}))

vi.mock('@/store/configStore', () => ({
  useConfigStore: {
    getState: () => ({ autoLayoutAlgorithm: 'dagre' as const }),
  },
}))

vi.mock('@/assets/x6Model', () => ({
  getEdgeAppearanceAttrs: () => ({}),
}))

let nodeSeq = 0
function nextNodeId() {
  nodeSeq += 1
  return `node_${nodeSeq}`
}

type FakePort = { id: string; group: string }
type FakeNode = {
  id: string
  data: Record<string, unknown>
  ports: FakePort[]
  x: number
  y: number
  angle: number
  labelText: string
  isNode: () => true
  isEdge: () => false
  getData: <T = Record<string, unknown>>() => T
  setData: (next: Record<string, unknown>) => void
  getPorts: () => FakePort[]
  getPort: (id: string) => FakePort | undefined
  getAngle: () => number
  rotate: (deg: number) => void
  attr: (path: string, value?: string) => string | undefined
  clone: () => FakeNode
}

function createFakeNode(
  id: string,
  data: Record<string, unknown>,
  ports: FakePort[],
  x = 0,
  y = 0,
): FakeNode {
  const node: FakeNode = {
    id,
    data: structuredClone(data),
    ports: structuredClone(ports),
    x,
    y,
    angle: 0,
    labelText: typeof data.title === 'string' ? data.title : id,
    isNode: () => true,
    isEdge: () => false,
    getData: <T = Record<string, unknown>>() => node.data as T,
    setData: (next) => {
      node.data = { ...node.data, ...next }
    },
    getPorts: () => node.ports,
    getPort: (portId) => node.ports.find((p) => p.id === portId),
    getAngle: () => node.angle,
    rotate: (deg) => {
      node.angle = (node.angle + deg) % 360
    },
    attr: (path, value) => {
      if (path === 'label/text') {
        if (value !== undefined) node.labelText = value
        return node.labelText
      }
      return undefined
    },
    clone: () => createFakeNode(node.id, node.data, node.ports, node.x, node.y),
  }
  return node
}

function createFakeGraph() {
  const cells = new Map<string, FakeNode | Record<string, unknown>>()
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>()
  let activeBatchCount = 0
  let edgeSeq = 0
  const addNodeCalls: { node: FakeNode; options?: Record<string, unknown> }[] =
    []
  const removeCellsCalls: unknown[][] = []

  const graph = {
    disposed: false,
    container: {
      isConnected: true,
      closest: () => null,
    },
    model: {
      hasActiveBatch: () => activeBatchCount > 0,
    },
    on(event: string, fn: (...args: unknown[]) => void) {
      let set = listeners.get(event)
      if (!set) {
        set = new Set()
        listeners.set(event, set)
      }
      set.add(fn)
    },
    off(event: string, fn: (...args: unknown[]) => void) {
      listeners.get(event)?.delete(fn)
    },
    emit(event: string, ...args: unknown[]) {
      for (const fn of listeners.get(event) ?? []) fn(...args)
    },
    getCellById(id: string) {
      return cells.get(id) ?? null
    },
    hasCell(cell: { id: string }) {
      return cells.has(cell.id)
    },
    addNode(node: FakeNode, options?: Record<string, unknown>) {
      addNodeCalls.push({ node, options })
      cells.set(node.id, node)
      return node
    },
    addEdge(spec: {
      source: Record<string, unknown>
      target: { cell: string; port: string }
    }) {
      edgeSeq += 1
      const id = `edge_${edgeSeq}`
      const edge = {
        id,
        source: spec.source,
        target: spec.target,
        isNode: () => false,
        isEdge: () => true,
        getSourceCellId: () =>
          'cell' in spec.source ? String(spec.source.cell) : '',
        getSourcePortId: () =>
          'port' in spec.source ? String(spec.source.port) : '',
        getTargetCellId: () => spec.target.cell,
        getTargetPortId: () => spec.target.port,
      }
      cells.set(id, edge)
      return edge
    },
    removeCells(list: { id: string }[]) {
      removeCellsCalls.push(list)
      if (graph.disposed) throw new Error('CANNOT_REMOVE_ON_DISPOSED_GRAPH')
      for (const cell of list) cells.delete(cell.id)
    },
    getEdges() {
      return [...cells.values()].filter(
        (c): c is Record<string, unknown> =>
          typeof (c as { isEdge?: () => boolean }).isEdge === 'function' &&
          (c as { isEdge: () => boolean }).isEdge(),
      )
    },
    getNodes() {
      return [...cells.values()].filter(
        (c): c is FakeNode =>
          typeof (c as { isNode?: () => boolean }).isNode === 'function' &&
          (c as { isNode: () => boolean }).isNode(),
      )
    },
    getConnectedEdges: () => [],
    getIncomingEdges: () => [],
    startBatch() {
      activeBatchCount += 1
    },
    stopBatch() {
      activeBatchCount = Math.max(0, activeBatchCount - 1)
    },
    zoom: () => 1,
    canUndo: () => false,
    canRedo: () => false,
    addNodeCalls,
    removeCellsCalls,
  }
  return graph
}

function deferred<T = void>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const { editTool } = await import('../../lib/mcp/edits')
const { registerModelState } = await import('../../lib/mcp/model-state')

type RegisteredTool = {
  name: string
  execute: (
    input: unknown,
    options?: { signal?: AbortSignal },
  ) => Promise<Record<string, unknown>>
}

function setupRegisteredTools(
  graph: ReturnType<typeof createFakeGraph>,
  modelId: string | number = 1,
) {
  const tools = new Map<string, RegisteredTool>()
  vi.stubGlobal('document', {
    modelContext: {
      registerTool: async (tool: RegisteredTool) => {
        tools.set(tool.name, tool)
      },
    },
  })
  const unregister = registerModelState(
    graph as unknown as Graph,
    modelId,
    'test-model',
    true,
  )
  return { tools, unregister }
}

beforeEach(() => {
  nodeSeq = 0
  mockSubGraphStore.setState({
    currentGraphId: 'root',
    subGraphs: { root: { name: 'Root' }, sub1: { name: 'Sub1' } },
    catalogVersion: 1,
  })
  mocks.ensureRoutingReady.mockReset().mockResolvedValue(undefined)
  mocks.routeEdgesImmediately.mockReset()
  mocks.arrangeGraph.mockReset().mockResolvedValue(true)
  mocks.updateBlockParameters.mockReset().mockResolvedValue(undefined)
  mocks.syncBlockParameterView.mockReset()
  mocks.rotateNodesWithRouting.mockReset().mockResolvedValue(undefined)
  mocks.getNodeFlipAxis.mockReset().mockReturnValue('horizontal')
  mocks.captureCommittedGraph.mockReset().mockReturnValue({ cells: [] })
  mocks.getCatalogBlock.mockReset().mockImplementation((type: string) => ({
    data: {
      type,
      blockType: type.replace(/Block$/, ''),
      title: type,
      description: type,
      paramValues: { Gain: '1' },
      paramOptions: {},
    },
    ports: {
      items: [
        { id: 'i1', group: 'in' },
        { id: 'o1', group: 'out' },
      ],
    },
  }))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('editTool idempotency, options, rollback, and lifecycle guards', () => {
  test('rejects stale requestId replay after rotation (including empty batch) and prunes prior applied entries', async () => {
    const graph = createFakeGraph()
    const { tools, unregister } = setupRegisteredTools(graph)
    const getState = tools.get('link_get_model_state')!
    const applyEdits = tools.get('link_apply_edits')!

    const s0 = await getState.execute({})
    const r1 = s0.nextRequestId as string

    // Commit an empty batch with r1 -> returns nextRequestId r2
    const res1 = await applyEdits.execute({
      modelId: 1,
      layerId: 'root',
      requestId: r1,
      nodes: [],
      connections: [],
    })
    expect(res1.error).toBeUndefined()
    const r2 = res1.nextRequestId as string
    expect(r2).not.toBe(r1)

    // Immediate retry of r1 while nextRequestId === r2 still succeeds idempotently
    const retry1 = await applyEdits.execute({
      modelId: 1,
      layerId: 'root',
      requestId: r1,
      nodes: [],
      connections: [],
    })
    expect(retry1).toEqual(res1)

    // Retry of r1 with a different payload while r2 is still current returns REQUEST_ID_CONFLICT
    const conflictRetry = await applyEdits.execute({
      modelId: 1,
      layerId: 'root',
      requestId: r1,
      nodes: [{ ref: 'extra', type: 'GainBlock' }],
      connections: [],
    })
    expect(conflictRetry).toEqual({ error: 'REQUEST_ID_CONFLICT' })

    // Canvas mutation rotates requestId to r3; retrying r1 (even empty batch) must fail
    graph.emit('history:change')
    const staleAfterMutation = await applyEdits.execute({
      modelId: 1,
      layerId: 'root',
      requestId: r1,
      nodes: [],
      connections: [],
    })
    expect(staleAfterMutation).toEqual({ error: 'STALE_OR_INVALID_REQUEST_ID' })

    // Fetch current r3, apply batch A -> r4, then apply batch B with r4 -> r5
    const s3 = await getState.execute({})
    const r3 = s3.nextRequestId as string
    const batchA = {
      modelId: 1,
      layerId: 'root',
      requestId: r3,
      nodes: [{ ref: 'g1', type: 'GainBlock' }],
      connections: [],
    }
    const resA = await applyEdits.execute(batchA)
    const r4 = resA.nextRequestId as string

    const resB = await applyEdits.execute({
      modelId: 1,
      layerId: 'root',
      requestId: r4,
      nodes: [{ ref: 'g2', type: 'GainBlock' }],
      connections: [],
    })
    expect(resB.nextRequestId).toBeTruthy()

    // Retrying r3 with a different payload must return STALE_OR_INVALID_REQUEST_ID (not REQUEST_ID_CONFLICT),
    // verifying r3 was pruned from `applied` when r4 was accepted.
    const prunedReplay = await applyEdits.execute({
      modelId: 1,
      layerId: 'root',
      requestId: r3,
      nodes: [{ ref: 'other', type: 'GainBlock' }],
      connections: [],
    })
    expect(prunedReplay).toEqual({ error: 'STALE_OR_INVALID_REQUEST_ID' })

    unregister()
  })

  test('passes defaultSubsystem instead of stencil on addNode and skips removeCells when graph is disposed during rollback', async () => {
    const graph = createFakeGraph()
    const { tools, unregister } = setupRegisteredTools(graph)
    const getState = tools.get('link_get_model_state')!
    const applyEdits = tools.get('link_apply_edits')!

    const s0 = await getState.execute({})
    const r1 = s0.nextRequestId as string

    await applyEdits.execute({
      modelId: 1,
      layerId: 'root',
      requestId: r1,
      nodes: [{ ref: 'sub', type: 'SubsystemBlock' }],
      connections: [],
    })
    expect(graph.addNodeCalls).toHaveLength(1)
    expect(graph.addNodeCalls[0].options).toEqual({ defaultSubsystem: true })

    // Trigger rollback failure after addNode while graph becomes disposed
    const s1 = await getState.execute({})
    const r2 = s1.nextRequestId as string
    mocks.routeEdgesImmediately.mockImplementationOnce(() => {
      graph.disposed = true
      throw new Error('ROUTE_BOOM')
    })

    const rollbackRes = await applyEdits.execute({
      modelId: 1,
      layerId: 'root',
      requestId: r2,
      nodes: [
        { ref: 'a', type: 'GainBlock' },
        { ref: 'b', type: 'GainBlock' },
      ],
      connections: [
        { from: { node: 'a', port: 'o1' }, to: { node: 'b', port: 'i1' } },
      ],
    })
    expect(rollbackRes).toEqual({ error: 'ROUTE_BOOM' })
    expect(graph.removeCellsCalls).toHaveLength(0)

    unregister()
  })

  test('replays a committed batch if the caller aborts during layout', async () => {
    const graph = createFakeGraph()
    const { tools, unregister } = setupRegisteredTools(graph)
    const state = await tools.get('link_get_model_state')!.execute({})
    const apply = tools.get('link_apply_edits')!
    const edit = {
      modelId: 1,
      layerId: 'root',
      requestId: state.nextRequestId,
      nodes: [{ ref: 'gain', type: 'GainBlock' }],
      connections: [],
    }
    const controller = new AbortController()
    mocks.arrangeGraph.mockImplementationOnce(async () => {
      controller.abort()
      return true
    })
    const aborted = await apply.execute(edit, { signal: controller.signal })
    expect(aborted.error).toBeTruthy()
    const receipt = await apply.execute(edit)
    expect(receipt.nextRequestId).toBeTruthy()
    expect(graph.addNodeCalls).toHaveLength(1)
    unregister()
  })

  test('rejects after arrangeGraph if graph disconnects or layer switches before rotating requestId', async () => {
    const graph = createFakeGraph()
    let currentRequestId = 'req_init'
    let rotateCount = 0
    const session = {
      isBusy: () => false,
      getRequestId: () => currentRequestId,
      rotateRequestId: () => {
        rotateCount += 1
        currentRequestId = `req_${rotateCount}`
        return currentRequestId
      },
      trackWrite: <T>(run: () => Promise<T>) => run(),
    }
    const tool = editTool(graph as unknown as Graph, 1, session)
    const arrangeGate = deferred<boolean>()
    mocks.arrangeGraph.mockReturnValueOnce(arrangeGate.promise)

    const pending = tool.execute({
      modelId: 1,
      layerId: 'root',
      requestId: 'req_init',
      nodes: [{ ref: 'g1', type: 'GainBlock' }],
      connections: [],
    })

    await vi.waitFor(() => expect(mocks.arrangeGraph).toHaveBeenCalledTimes(1))
    graph.container.isConnected = false
    arrangeGate.resolve(true)

    await expect(pending).resolves.toEqual({ error: 'EDITOR_CHANGED' })
    expect(rotateCount).toBe(0)
  })
})

describe('registerModelState async write & read synchronization', () => {
  test('link_update_parameters rejects with EDITOR_CHANGED or AbortError instead of false success when editor changes mid-update', async () => {
    const graph = createFakeGraph()
    const node = createFakeNode(
      'n1',
      { type: 'GainBlock', blockType: 'Gain', paramValues: { Gain: '1' } },
      [
        { id: 'i1', group: 'in' },
        { id: 'o1', group: 'out' },
      ],
    )
    graph.addNode(node)
    const { tools, unregister } = setupRegisteredTools(graph)
    const updateParams = tools.get('link_update_parameters')!

    const gate = deferred()
    mocks.updateBlockParameters.mockReturnValueOnce(gate.promise)
    const pendingLayerSwitch = updateParams.execute({
      modelId: 1,
      layerId: 'root',
      nodeId: 'n1',
      parameters: { Gain: '5' },
    })
    await vi.waitFor(() =>
      expect(mocks.updateBlockParameters).toHaveBeenCalledTimes(1),
    )
    mockSubGraphStore.setState({ currentGraphId: 'sub1' })
    gate.resolve()
    await expect(pendingLayerSwitch).resolves.toEqual({
      error: 'EDITOR_CHANGED',
    })

    mockSubGraphStore.setState({ currentGraphId: 'root' })
    const abortGate = deferred()
    mocks.updateBlockParameters.mockReturnValueOnce(abortGate.promise)
    const controller = new AbortController()
    const pendingAbort = updateParams.execute(
      {
        modelId: 1,
        layerId: 'root',
        nodeId: 'n1',
        parameters: { Gain: '7' },
      },
      { signal: controller.signal },
    )
    await vi.waitFor(() =>
      expect(mocks.updateBlockParameters).toHaveBeenCalledTimes(2),
    )
    controller.abort()
    abortGate.resolve()
    const abortResult = await pendingAbort
    expect(abortResult.error).toBeTruthy()

    unregister()
  })

  test('link_flip_nodes rejects when routing ready or flip rotation finishes after layer switch or disposal', async () => {
    const graph = createFakeGraph()
    const node = createFakeNode(
      'n1',
      { type: 'GainBlock', blockType: 'Gain', paramValues: { Gain: '1' } },
      [
        { id: 'i1', group: 'in' },
        { id: 'o1', group: 'out' },
      ],
    )
    graph.addNode(node)
    const { tools, unregister } = setupRegisteredTools(graph)
    const flipNodes = tools.get('link_flip_nodes')!

    const readyGate = deferred()
    mocks.ensureRoutingReady.mockReturnValueOnce(readyGate.promise)
    const pendingBeforeRotate = flipNodes.execute({
      modelId: 1,
      layerId: 'root',
      nodeIds: ['n1'],
      axis: 'horizontal',
    })
    await vi.waitFor(() =>
      expect(mocks.ensureRoutingReady).toHaveBeenCalledTimes(1),
    )
    mockSubGraphStore.setState({ currentGraphId: 'sub1' })
    readyGate.resolve()
    await expect(pendingBeforeRotate).resolves.toEqual({
      error: 'EDITOR_CHANGED',
    })
    expect(mocks.rotateNodesWithRouting).not.toHaveBeenCalled()

    mockSubGraphStore.setState({ currentGraphId: 'root' })
    const rotateGate = deferred()
    mocks.rotateNodesWithRouting.mockReturnValueOnce(rotateGate.promise)
    const pendingAfterRotate = flipNodes.execute({
      modelId: 1,
      layerId: 'root',
      nodeIds: ['n1'],
      axis: 'horizontal',
    })
    await vi.waitFor(() =>
      expect(mocks.rotateNodesWithRouting).toHaveBeenCalledTimes(1),
    )
    graph.disposed = true
    rotateGate.resolve()
    await expect(pendingAfterRotate).resolves.toEqual({
      error: 'EDITOR_CHANGED',
    })

    unregister()
  })

  test('link_auto_arrange distinguishes EDITOR_CHANGED / AbortError from ARRANGE_INCOMPLETE', async () => {
    const graph = createFakeGraph()
    const { tools, unregister } = setupRegisteredTools(graph)
    const autoArrange = tools.get('link_auto_arrange')!

    const arrangeGate = deferred<boolean>()
    mocks.arrangeGraph.mockReturnValueOnce(arrangeGate.promise)
    const pendingLayerSwitch = autoArrange.execute({
      modelId: 1,
      layerId: 'root',
    })
    await vi.waitFor(() => expect(mocks.arrangeGraph).toHaveBeenCalledTimes(1))
    mockSubGraphStore.setState({ currentGraphId: 'sub1' })
    arrangeGate.resolve(false)
    await expect(pendingLayerSwitch).resolves.toEqual({
      error: 'EDITOR_CHANGED',
    })

    mockSubGraphStore.setState({ currentGraphId: 'root' })
    mocks.arrangeGraph.mockResolvedValueOnce(false)
    await expect(
      autoArrange.execute({ modelId: 1, layerId: 'root' }),
    ).resolves.toEqual({ error: 'ARRANGE_INCOMPLETE' })

    unregister()
  })

  test('link_get_model_state waits through chained activeWrite tasks and returns EDITOR_INACTIVE when disconnected', async () => {
    const graph = createFakeGraph()
    const { tools, unregister } = setupRegisteredTools(graph)
    const getState = tools.get('link_get_model_state')!
    const autoArrange = tools.get('link_auto_arrange')!

    const write1 = deferred<boolean>()
    const write2 = deferred<boolean>()
    mocks.arrangeGraph
      .mockReturnValueOnce(write1.promise)
      .mockReturnValueOnce(write2.promise)

    const pWrite1 = autoArrange.execute({ modelId: 1, layerId: 'root' })
    await vi.waitFor(() => expect(mocks.arrangeGraph).toHaveBeenCalledTimes(1))

    // Start reading while write1 is active
    const pRead = getState.execute({})

    let readSettled = false
    void pRead.then(() => {
      readSettled = true
    })

    // Resolve write1 and advance two microtasks (1: fn returns, 2: trackWrite finally
    // clears writing/activeWrite) while pRead's `await activeWrite.catch(...)` is still pending,
    // then immediately start write2 before pRead resumes.
    write1.resolve(true)
    await Promise.resolve()
    await Promise.resolve()
    const pWrite2 = autoArrange.execute({ modelId: 1, layerId: 'root' })
    await pWrite1
    await vi.waitFor(() => expect(mocks.arrangeGraph).toHaveBeenCalledTimes(2))
    await Promise.resolve()
    expect(readSettled).toBe(false)

    mocks.captureCommittedGraph.mockReturnValueOnce({ cells: [{ id: 'c1' }] })
    write2.resolve(true)
    await pWrite2

    const state = await pRead
    expect(state.layerId).toBe('root')
    expect(state.nodes).toHaveLength(1)

    graph.container.isConnected = false
    await expect(getState.execute({})).resolves.toEqual({
      error: 'EDITOR_INACTIVE',
    })

    unregister()
  })
})
