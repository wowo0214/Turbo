import { merge } from 'lodash-es'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from 'vite-plus/test'

const mocks = vi.hoisted(() => ({
  getCatalogBlock: vi.fn<(type: string) => unknown>(),
  snapshotToDataURL: vi.fn<() => Promise<string>>(
    async () => 'data:image/png;base64,stub',
  ),
  ensureRoutingReady: vi.fn<() => Promise<void>>(async () => undefined),
  routeEdgesImmediately: vi.fn<() => void>(),
  captureEdgeRoutes: vi.fn<() => void>(),
  invalidateRouting: vi.fn<() => void>(),
  getPortRouteGeometry: vi.fn<() => undefined>(),
  flushGraphRendering: vi.fn<() => void>(),
  getRubberbandSelectionRect: vi.fn<() => undefined>(() => undefined),
  messageError: vi.fn<(text: string) => void>(),
  messageWarning: vi.fn<(text: string) => void>(),
}))

vi.mock('@antv/x6', () => {
  let uuidSeq = 0
  const uuid = () => `uuid_${++uuidSeq}`

  class Cell {
    id: string
    shape: string
    props: Record<string, unknown>
    model: Model | null = null

    constructor(metadata: Record<string, unknown> = {}) {
      const cloned = structuredClone(metadata)
      this.id = typeof cloned.id === 'string' && cloned.id ? cloned.id : uuid()
      this.shape = typeof cloned.shape === 'string' ? cloned.shape : 'rect'
      this.props = cloned
    }

    isNode(): this is Node {
      return false
    }

    isEdge(): this is Edge {
      return false
    }

    getData<T = Record<string, unknown>>(): T {
      return (this.props.data ?? {}) as T
    }

    setData(data: Record<string, unknown>) {
      this.props.data = {
        ...((this.props.data as Record<string, unknown>) ?? {}),
        ...structuredClone(data),
      }
    }

    getAttrs() {
      return (this.props.attrs ?? {}) as Record<string, Record<string, unknown>>
    }

    attr(
      pathOrMap?: string | Record<string, unknown>,
      value?: unknown,
      options?: Record<string, unknown>,
    ): unknown {
      if (pathOrMap === undefined) return this.getAttrs()
      if (typeof pathOrMap === 'string') {
        const [group, key] = pathOrMap.split('/')
        const attrs = (this.props.attrs ??= {}) as Record<
          string,
          Record<string, unknown>
        >
        if (arguments.length >= 2 && value !== undefined) {
          attrs[group] = { ...attrs[group], [key]: value }
          this.model?.trigger('node:change:attrs', {
            node: this,
            cell: this,
            options: options ?? {},
          })
          return this
        }
        return attrs[group]?.[key]
      }
      this.updateAttrs(pathOrMap, value as Record<string, unknown>)
      return this
    }

    updateAttrs(
      patch: Record<string, unknown>,
      options?: Record<string, unknown>,
    ) {
      const attrs = (this.props.attrs ??= {}) as Record<
        string,
        Record<string, unknown>
      >
      for (const [k, v] of Object.entries(patch)) {
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          attrs[k] = {
            ...attrs[k],
            ...(structuredClone(v) as Record<string, unknown>),
          }
        } else {
          attrs[k] = v as Record<string, unknown>
        }
      }
      this.model?.trigger('node:change:attrs', {
        node: this,
        cell: this,
        options: options ?? {},
      })
    }

    getProp<T = unknown>(key: string): T {
      return this.props[key] as T
    }

    setProp(key: string, value: unknown) {
      this.props[key] = structuredClone(value)
    }

    prop(key: string, value?: unknown): unknown {
      if (arguments.length >= 2) {
        this.setProp(key, value)
        return this
      }
      return this.getProp(key)
    }

    removeProp(key: string) {
      delete this.props[key]
    }

    getZIndex() {
      return typeof this.props.zIndex === 'number'
        ? this.props.zIndex
        : undefined
    }

    setZIndex(z: number) {
      this.props.zIndex = z
    }

    toJSON(): Record<string, unknown> {
      return structuredClone({
        ...this.props,
        id: this.id,
        shape: this.shape,
      }) as Record<string, unknown>
    }

    clone(): this {
      return this.isEdge()
        ? (new Edge(this.toJSON()) as unknown as this)
        : (new Node(this.toJSON()) as unknown as this)
    }
  }

  class Node extends Cell {
    override isNode(): this is Node {
      return true
    }

    getPosition() {
      const pos = this.props.position as { x?: number; y?: number } | undefined
      return {
        x: pos?.x ?? (typeof this.props.x === 'number' ? this.props.x : 0),
        y: pos?.y ?? (typeof this.props.y === 'number' ? this.props.y : 0),
      }
    }

    setPosition(x: number, y: number) {
      this.props.position = { x, y }
    }

    translate(dx: number, dy: number) {
      const { x, y } = this.getPosition()
      this.setPosition(x + dx, y + dy)
    }

    getSize() {
      const size = this.props.size as
        | { width?: number; height?: number }
        | undefined
      return {
        width:
          size?.width ??
          (typeof this.props.width === 'number' ? this.props.width : 100),
        height:
          size?.height ??
          (typeof this.props.height === 'number' ? this.props.height : 60),
      }
    }

    setSize(size: { width: number; height: number }) {
      this.props.size = { ...size }
    }

    getPorts() {
      const ports = this.props.ports as
        | {
            groups?: Record<string, Record<string, unknown>>
            items?: Array<Record<string, unknown>>
          }
        | Array<Record<string, unknown>>
        | undefined
      if (!ports) return []
      const items = Array.isArray(ports) ? ports : (ports.items ?? [])
      const groups = Array.isArray(ports) ? undefined : ports.groups
      return items.map((item) => {
        const groupName =
          typeof item.group === 'string' ? item.group : undefined
        const groupDef = groupName ? groups?.[groupName] : undefined
        return groupDef ? { ...groupDef, ...item } : item
      })
    }

    getPort(portId: string) {
      return this.getPorts().find((port) => port.id === portId)
    }

    getPortsPosition(group: string) {
      const size = this.getSize()
      const ports = this.getPorts().filter((port) => port.group === group)
      const isRight = group.toLowerCase().startsWith('out')
      const result: Record<string, { position: { x: number; y: number } }> = {}
      ports.forEach((port, idx) => {
        if (typeof port.id !== 'string') return
        result[port.id] = {
          position: {
            x: isRight ? size.width : 0,
            y: ((idx + 1) * size.height) / (ports.length + 1),
          },
        }
      })
      return result
    }

    getMarkup() {
      return this.props.markup ?? []
    }

    setMarkup(markup: unknown) {
      this.props.markup = markup
    }
  }

  class Edge extends Cell {
    constructor(metadata: Record<string, unknown> = {}) {
      super({ ...metadata, shape: 'edge' })
    }

    override isEdge(): this is Edge {
      return true
    }

    getSource() {
      return (this.props.source ?? {}) as Record<string, unknown>
    }

    setSource(source: unknown) {
      this.props.source = structuredClone(source)
    }

    getTarget() {
      return (this.props.target ?? {}) as Record<string, unknown>
    }

    setTarget(target: unknown) {
      this.props.target = structuredClone(target)
    }

    getSourceCellId() {
      const src = this.getSource()
      return typeof src.cell === 'string' ? src.cell : ''
    }

    getSourcePortId() {
      const src = this.getSource()
      return typeof src.port === 'string' ? src.port : undefined
    }

    getSourceCell() {
      const id = this.getSourceCellId()
      return id ? (this.model?.getCell(id) ?? null) : null
    }

    getTargetCellId() {
      const tgt = this.getTarget()
      return typeof tgt.cell === 'string' ? tgt.cell : ''
    }

    getTargetPortId() {
      const tgt = this.getTarget()
      return typeof tgt.port === 'string' ? tgt.port : undefined
    }

    getTargetCell() {
      const id = this.getTargetCellId()
      return id ? (this.model?.getCell(id) ?? null) : null
    }

    getSourcePoint() {
      const src = this.getSource()
      return {
        x: typeof src.x === 'number' ? src.x : 0,
        y: typeof src.y === 'number' ? src.y : 0,
      }
    }

    getTargetPoint() {
      const tgt = this.getTarget()
      return {
        x: typeof tgt.x === 'number' ? tgt.x : 0,
        y: typeof tgt.y === 'number' ? tgt.y : 0,
      }
    }

    getVertices() {
      return (this.props.vertices as Array<{ x: number; y: number }>) ?? []
    }

    setVertices(vertices: Array<{ x: number; y: number }>) {
      this.props.vertices = structuredClone(vertices)
    }

    setRouter(router: unknown) {
      this.props.router = structuredClone(router)
    }

    translate(dx: number, dy: number) {
      const src = this.getSource()
      if (typeof src.x === 'number' && typeof src.y === 'number') {
        this.setSource({ ...src, x: src.x + dx, y: src.y + dy })
      }
      const tgt = this.getTarget()
      if (typeof tgt.x === 'number' && typeof tgt.y === 'number') {
        this.setTarget({ ...tgt, x: tgt.x + dx, y: tgt.y + dy })
      }
      const verts = this.getVertices()
      if (verts.length) {
        this.setVertices(verts.map((v) => ({ x: v.x + dx, y: v.y + dy })))
      }
    }
  }

  class Model {
    private cells = new Map<string, Cell>()
    private listeners = new Map<string, Set<(args: unknown) => void>>()
    private nextZ = 1

    static toJSON(cells: Cell[]) {
      return { cells: cells.map((cell) => cell.toJSON()) }
    }

    on(event: string, fn: (args: unknown) => void) {
      let set = this.listeners.get(event)
      if (!set) {
        set = new Set()
        this.listeners.set(event, set)
      }
      set.add(fn)
    }

    off(event: string, fn: (args: unknown) => void) {
      this.listeners.get(event)?.delete(fn)
    }

    trigger(event: string, args: unknown) {
      for (const fn of this.listeners.get(event) ?? []) {
        fn(args)
      }
    }

    has(id: string) {
      return this.cells.has(id)
    }

    getCell(id: string) {
      return this.cells.get(id) ?? null
    }

    getCells() {
      return [...this.cells.values()]
    }

    getNodes() {
      return this.getCells().filter((cell): cell is Node => cell.isNode())
    }

    getEdges() {
      return this.getCells().filter((cell): cell is Edge => cell.isEdge())
    }

    getConnectedEdges(cell: Cell) {
      return this.getEdges().filter(
        (edge) =>
          edge.getSourceCellId() === cell.id ||
          edge.getTargetCellId() === cell.id,
      )
    }

    getSubGraph(cells: Cell[]) {
      const ids = new Set(cells.map((c) => c.id))
      const connected = this.getEdges().filter(
        (edge) =>
          ids.has(edge.getSourceCellId()) && ids.has(edge.getTargetCellId()),
      )
      return [...cells, ...connected]
    }

    getCellsBBox(cells: Cell[]) {
      const nodes = cells.filter((c): c is Node => c.isNode())
      if (!nodes.length) return { x: 0, y: 0, width: 100, height: 60 }
      let minX = Infinity
      let minY = Infinity
      let maxX = -Infinity
      let maxY = -Infinity
      for (const node of nodes) {
        const { x, y } = node.getPosition()
        const { width, height } = node.getSize()
        minX = Math.min(minX, x)
        minY = Math.min(minY, y)
        maxX = Math.max(maxX, x + width)
        maxY = Math.max(maxY, y + height)
      }
      return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
    }

    createNode(metadata: Record<string, unknown>) {
      return new Node(metadata)
    }

    createEdge(metadata: Record<string, unknown>) {
      return new Edge(metadata)
    }

    addNode(
      nodeOrMeta: Node | Record<string, unknown>,
      options: Record<string, unknown> = {},
    ) {
      const node =
        nodeOrMeta instanceof Node ? nodeOrMeta : new Node(nodeOrMeta)
      this.addCells([node], options)
      return node
    }

    addEdge(
      edgeOrMeta: Edge | Record<string, unknown>,
      options: Record<string, unknown> = {},
    ) {
      const edge =
        edgeOrMeta instanceof Edge ? edgeOrMeta : new Edge(edgeOrMeta)
      this.addCells([edge], options)
      return edge
    }

    addCells(cells: Cell[], options: Record<string, unknown> = {}) {
      cells.forEach((cell, index) => {
        if (cell.getZIndex() === undefined) cell.setZIndex(this.nextZ++)
        cell.model = this
        this.cells.set(cell.id, cell)
        if (cell.isNode()) {
          this.trigger('node:added', { cell, node: cell, index, options })
        } else if (cell.isEdge()) {
          this.trigger('edge:added', { cell, edge: cell, index, options })
        }
      })
    }

    removeCells(cells: Cell[], options: Record<string, unknown> = {}) {
      for (const cell of cells) {
        if (!this.cells.has(cell.id)) continue
        this.cells.delete(cell.id)
        cell.model = null
        if (cell.isNode()) {
          this.trigger('node:removed', { cell, node: cell, options })
        } else if (cell.isEdge()) {
          this.trigger('edge:removed', { cell, edge: cell, options })
        }
      }
    }

    cloneCells(cells: Cell[]) {
      const idMap = new Map<string, string>()
      for (const cell of cells) {
        idMap.set(cell.id, uuid())
      }
      const result: Record<string, Cell> = {}
      for (const cell of cells) {
        const json = cell.toJSON()
        const newId = idMap.get(cell.id)!
        json.id = newId
        if (cell.isEdge()) {
          const src = json.source as Record<string, unknown> | undefined
          if (src && typeof src.cell === 'string' && idMap.has(src.cell)) {
            src.cell = idMap.get(src.cell)!
          }
          const tgt = json.target as Record<string, unknown> | undefined
          if (tgt && typeof tgt.cell === 'string' && idMap.has(tgt.cell)) {
            tgt.cell = idMap.get(tgt.cell)!
          }
          result[cell.id] = new Edge(json)
        } else {
          result[cell.id] = new Node(json)
        }
      }
      return result
    }

    resetCells(cells: Cell[]) {
      this.cells.clear()
      this.addCells(cells, { ignore: true })
    }

    startBatch() {}
    stopBatch() {}
    toJSON() {
      return Model.toJSON(this.getCells())
    }
  }

  return {
    Model,
    Node,
    Edge,
    Cell,
    Graph: {
      registerNode: vi.fn<() => void>(),
    },
    ObjectExt: {
      merge: (target: unknown, ...sources: unknown[]) =>
        merge(target, ...sources),
    },
    StringExt: {
      uuid,
    },
    Point: {
      isPointLike: (p: unknown) =>
        Boolean(
          p &&
          typeof p === 'object' &&
          typeof (p as { x?: unknown }).x === 'number' &&
          typeof (p as { y?: unknown }).y === 'number',
        ),
    },
  }
})

vi.mock('@/assets/constant', () => import('../../assets/constant'))
vi.mock('@/assets/x6Model', () => import('../../assets/x6Model'))
vi.mock('@/hof/withNodeGuard', () => import('../../hof/withNodeGuard'))
vi.mock(
  '@/lib/schemas/graph-model',
  () => import('../../lib/schemas/graph-model'),
)
vi.mock(
  '@/lib/schemas/solver-model',
  () => import('../../lib/schemas/solver-model'),
)
vi.mock('@/lib/schemas/stencil', () => import('../../lib/schemas/stencil'))
vi.mock(
  '@/lib/services/commonService',
  () => import('../../lib/services/commonService'),
)
vi.mock(
  '@/lib/services/subsystemService',
  () => import('../../lib/services/subsystemService'),
)
vi.mock(
  '@/lib/graph/events/subsystem',
  () => import('../../lib/graph/events/subsystem'),
)
vi.mock(
  '@/lib/graph/events/module-label',
  () => import('../../lib/graph/events/module-label'),
)
vi.mock(
  '@/lib/graph/view/clipboard',
  () => import('../../lib/graph/view/clipboard'),
)
vi.mock(
  '@/lib/graph/edge/committed-graph',
  () => import('../../lib/graph/edge/committed-graph'),
)
vi.mock(
  '@/lib/graph/params/mask-param',
  () => import('../../lib/graph/params/mask-param'),
)
vi.mock(
  '@/lib/graph/routing/orthogonal-branch',
  () => import('../../lib/graph/routing/orthogonal-branch'),
)
vi.mock(
  '@/lib/graph/view/module-content',
  () => import('../../lib/graph/view/module-content'),
)
vi.mock(
  '@/lib/graph/view/module-label-visibility',
  () => import('../../lib/graph/view/module-label-visibility'),
)
vi.mock('@/lib/ladder/block', () => import('../../lib/ladder/block'))
vi.mock(
  '@/lib/ladder/blockEditorStore',
  () => import('../../lib/ladder/blockEditorStore'),
)
vi.mock('@/lib/ladder/blockNode', () => import('../../lib/ladder/blockNode'))
vi.mock('@/store/flags', () => import('../../store/flags'))
vi.mock(
  '@/store/interpreterStore',
  () => import('../../store/interpreterStore'),
)
vi.mock('@/store/simulationStore', () => import('../../store/simulationStore'))
vi.mock('@/store/subGraphStore', () => import('../../store/subGraphStore'))
vi.mock('@/store/subSystemTabStore', () => ({
  useSubSystemTabStore: {
    getState: () => ({
      removeHistory: vi.fn<() => void>(),
      navigateWithin: vi.fn<() => void>(),
    }),
  },
}))

vi.mock('@/lib/client/blocks', () => ({
  getCatalogBlock: mocks.getCatalogBlock,
}))

vi.mock('@/lib/graph/view/snapshot', () => ({
  snapshotToDataURL: mocks.snapshotToDataURL,
}))

vi.mock('@/lib/interaction/keyboard-move', () => ({
  finishKeyboardMove: vi.fn<() => void>(),
}))

vi.mock('@/lib/services/interactiveService', () => ({
  createInteractiveService: () => ({
    createCatalogNode: (block: Record<string, unknown>) =>
      new Model().createNode(block as NodeProperties),
    openNodeParamWindow: vi.fn<() => void>(),
  }),
}))

vi.mock('libavoid-js/x6', () => ({
  ensureRoutingReady: mocks.ensureRoutingReady,
  routeEdgesImmediately: mocks.routeEdgesImmediately,
  captureEdgeRoutes: mocks.captureEdgeRoutes,
  invalidateRouting: mocks.invalidateRouting,
  getPortRouteGeometry: mocks.getPortRouteGeometry,
  isRoutingReplay: () => false,
  getRoutingSession: () => ({
    disposed: false,
    revision: 1,
    promise: null,
  }),
}))

vi.mock('@/lib/graph/view/rendering', () => ({
  flushGraphRendering: mocks.flushGraphRendering,
}))

vi.mock('@/plugin/X6patch', () => ({
  _patchScrollerForceUpdate: vi.fn<() => void>(),
  getRubberbandSelectionRect: mocks.getRubberbandSelectionRect,
}))

vi.mock('antd', () => ({
  message: {
    error: mocks.messageError,
    warning: mocks.messageWarning,
  },
}))

import { EventArgs, Model } from '@antv/x6'
import { ROOT_GRAPH_ID } from '../../assets/constant'
import {
  formalLinkAttrs,
  getEdgeAppearanceAttrs,
  Inport,
  Outport,
  signalPortGroups,
  subsystemPortGroups,
} from '../../assets/x6Model'
import { createModuleLabelHandlers } from '../../lib/graph/events/module-label'
import { createSubsystemHandlers } from '../../lib/graph/events/subsystem'
import { addCopiedCells, copyCells } from '../../lib/graph/view/clipboard'
import { createCommonService } from '../../lib/services/commonService'
import { createSubsystemService } from '../../lib/services/subsystemService'
import {
  SUBGRAPH_HISTORY_OPTION,
  useSubGraphStore,
} from '../../store/subGraphStore'
import type { SubGraphMap } from '../../lib/schemas/graph-model'
import type { Cell, Edge, Graph, Node, NodeProperties } from '@antv/x6'

const commonService = createCommonService()

function createGainTemplate() {
  return {
    shape: 'rect',
    size: { width: 60, height: 40 },
    attrs: { label: { text: 'Gain' } },
    data: { blockType: 'Gain', type: 'Gain', srcBlock: 'math/Gain' },
    ports: {
      groups: {
        in: signalPortGroups.in,
        out: signalPortGroups.out,
      },
      items: [
        { id: 'i1', group: 'in' },
        { id: 'o1', group: 'out' },
      ],
    },
  }
}

function createSubsystemTemplate() {
  return {
    shape: 'subsystem-block',
    size: { width: 100, height: 60 },
    attrs: { label: { text: 'Subsystem' } },
    data: { blockType: 'Subsystem' },
    ports: {
      groups: structuredClone(subsystemPortGroups),
      items: [],
    },
  }
}

function createTestGraph(model = new Model()) {
  const selection = new Set<Cell>()
  const clipboard: Cell[] = []
  let historyEnabled = true

  const graph = {
    model,
    disposed: false,
    getCellById: (id: string) => model.getCell(id),
    hasCell: (cell: Cell | string) =>
      model.has(typeof cell === 'string' ? cell : cell.id),
    getNodes: () => model.getNodes(),
    getEdges: () => model.getEdges(),
    getCells: () => model.getCells(),
    getCellCount: () => model.getCells().length,
    getConnectedEdges: (cell: Cell) => model.getConnectedEdges(cell),
    getCellsBBox: (cells: Cell[]) =>
      model.getCellsBBox(cells) ?? { x: 0, y: 0, width: 100, height: 60 },
    createNode: (metadata: NodeProperties) => model.createNode(metadata),
    createEdge: (metadata: Record<string, unknown>) =>
      model.createEdge(metadata),
    addNode: (node: Node | NodeProperties, options?: Record<string, unknown>) =>
      model.addNode(node, options),
    addEdge: (
      edge: Edge | Record<string, unknown>,
      options?: Record<string, unknown>,
    ) => model.addEdge(edge, options),
    removeCells: (cells: Cell[], options?: Record<string, unknown>) =>
      model.removeCells(cells, options),
    startBatch: (name: Parameters<Model['startBatch']>[0]) =>
      model.startBatch(name),
    stopBatch: (name: Parameters<Model['stopBatch']>[0]) =>
      model.stopBatch(name),
    cleanSelection: () => selection.clear(),
    resetSelection: (cells: Cell[]) => {
      selection.clear()
      cells.forEach((cell) => selection.add(cell))
    },
    getSelectedCells: () => [...selection],
    copy: (cells: Cell[]) => {
      clipboard.length = 0
      clipboard.push(...Object.values(model.cloneCells(cells)))
    },
    getCellsInClipboard: () => clipboard.map((cell) => cell.clone()),
    isClipboardEnabled: () => true,
    isClipboardEmpty: () => clipboard.length === 0,
    isHistoryEnabled: () => historyEnabled,
    enableHistory: () => {
      historyEnabled = true
    },
    disableHistory: () => {
      historyEnabled = false
    },
    findViewByCell: () => null,
    getPlugin: () => undefined,
    on: (event: string, fn: (...args: unknown[]) => void) => {
      model.on(event as keyof EventArgs, fn as never)
    },
    off: (event: string, fn: (...args: unknown[]) => void) => {
      model.off(event as keyof EventArgs, fn as never)
    },
    toJSON: () => model.toJSON(),
  }

  return graph as unknown as Graph
}

function assertSingleTrunkPerOutputPort(model: Model) {
  const seenTrunks = new Map<string, string>()
  const violations: string[] = []
  for (const edge of model.getEdges()) {
    const sourceCell = edge.getSourceCell()
    if (!sourceCell) {
      violations.push(`Edge ${edge.id} has missing source cell`)
      continue
    }
    if (sourceCell.isNode()) {
      const portId = edge.getSourcePortId()
      if (!portId) {
        violations.push(
          `Edge ${edge.id} from node ${sourceCell.id} lacks portId`,
        )
        continue
      }
      const key = `${sourceCell.id}:${portId}`
      const existing = seenTrunks.get(key)
      if (existing) {
        violations.push(
          `Output port ${key} has multiple trunk edges: ${existing} and ${edge.id}`,
        )
      } else {
        seenTrunks.set(key, edge.id)
      }
    } else if (sourceCell.isEdge()) {
      const source = edge.getSource() as {
        cell?: unknown
        anchor?: { name?: unknown; args?: { ratio?: unknown } }
      }
      if (
        source.cell !== sourceCell.id ||
        source.anchor?.name !== 'ratio' ||
        typeof source.anchor?.args?.ratio !== 'number'
      ) {
        violations.push(
          `Branch edge ${edge.id} lacks ratio anchor on ${sourceCell.id}`,
        )
      }
      if (!commonService.resolveSourceFromUpstreamEdge(edge)) {
        violations.push(
          `Branch edge ${edge.id} does not resolve to an output port`,
        )
      }
    }
  }
  expect(violations).toEqual([])
}

function resetSubGraphStore(
  subGraphs?: SubGraphMap,
  currentGraphId = ROOT_GRAPH_ID,
) {
  const initial: SubGraphMap = subGraphs ?? {
    [ROOT_GRAPH_ID]: {
      id: ROOT_GRAPH_ID,
      name: 'root',
      deep: 0,
      parentId: null,
      childrenIds: [],
      graphJson: { cells: [] },
    },
  }
  useSubGraphStore.setState({
    currentGraphId,
    currentPathIds: [ROOT_GRAPH_ID],
    rootId: ROOT_GRAPH_ID,
    subGraphs: initial,
  })
}

function createIOJson(
  dir: 'in' | 'out',
  id: string,
  label: string,
): NodeProperties {
  const template = structuredClone(
    dir === 'in' ? Inport : Outport,
  ) as NodeProperties
  return {
    ...template,
    id,
    position: { x: dir === 'in' ? 0 : 400, y: 100 },
    attrs: {
      ...template.attrs,
      label: { ...template.attrs?.label, text: label },
    },
  }
}

function createGainJson(
  id: string,
  label: string,
  x = 200,
  y = 100,
): NodeProperties {
  const template = createGainTemplate()
  return {
    ...template,
    id,
    position: { x, y },
    attrs: { label: { text: label } },
  }
}

function createEdgeJson(
  id: string,
  source: Record<string, unknown>,
  target: { cell: string; port: string },
) {
  const appearance = getEdgeAppearanceAttrs(true, true)
  return {
    id,
    shape: 'edge',
    source,
    target,
    attrs: {
      ...appearance,
      line: {
        ...appearance.line,
        ...(typeof source.port !== 'string' ? { sourceMarker: null } : {}),
      },
    },
  }
}

describe('BUG-04: mergeToSubsystem & unmergeSubsystem single-trunk invariant', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal(
      'Image',
      class {
        src = ''
        decode() {
          return Promise.resolve()
        }
      },
    )
    mocks.getCatalogBlock.mockImplementation((type: string) => {
      if (type === 'SubsystemBlock') return createSubsystemTemplate()
      if (type === 'InBlock') return structuredClone(Inport)
      if (type === 'OutBlock') return structuredClone(Outport)
      return undefined
    })
    resetSubGraphStore()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  test('unmergeSubsystem branches fanout from internal Inport instead of duplicating upstream trunks', async () => {
    const model = new Model()
    const graph = createTestGraph(model)
    const upstream = model.addNode(createGainJson('u1', 'Upstream', 0, 100))
    const subNode = model.addNode({
      ...createSubsystemTemplate(),
      id: 'sub1',
      position: { x: 200, y: 100 },
      ports: {
        groups: structuredClone(subsystemPortGroups),
        items: [
          {
            id: 'i1',
            group: 'in',
            ioNodeId: 'in1',
            label: {
              markup: { tagName: 'text', selector: 'text', textContent: 'In1' },
            },
          },
        ],
      },
    })
    const eIn = model.addEdge({
      id: 'e_in',
      source: { cell: upstream.id, port: 'o1' },
      target: { cell: subNode.id, port: 'i1' },
      ...formalLinkAttrs,
    })

    resetSubGraphStore({
      [ROOT_GRAPH_ID]: {
        id: ROOT_GRAPH_ID,
        name: 'root',
        deep: 0,
        parentId: null,
        childrenIds: ['sub1'],
        graphJson: model.toJSON(),
      },
      sub1: {
        id: 'sub1',
        name: 'Subsystem',
        deep: 1,
        parentId: ROOT_GRAPH_ID,
        childrenIds: [],
        graphJson: {
          cells: [
            createIOJson('in', 'in1', 'In1'),
            createGainJson('b1', 'B1', 150, 50),
            createGainJson('b2', 'B2', 150, 150),
            createEdgeJson(
              'e_inner1',
              { cell: 'in1', port: 'o1' },
              { cell: 'b1', port: 'i1' },
            ),
            createEdgeJson(
              'e_inner2',
              {
                cell: 'e_inner1',
                anchor: { name: 'ratio', args: { ratio: 0.5 } },
              },
              { cell: 'b2', port: 'i1' },
            ),
          ],
        },
      },
    })

    await createSubsystemService().unmergeSubsystem(subNode, graph)

    assertSingleTrunkPerOutputPort(model)
    const edgesToBlocks = model
      .getEdges()
      .filter(
        (e) => e.getTargetCellId() === 'b1' || e.getTargetCellId() === 'b2',
      )
    expect(edgesToBlocks).toHaveLength(2)
    expect(eIn.getSource()).toEqual({ cell: 'u1', port: 'o1' })
    const branchEdge = edgesToBlocks.find((e) => e.id !== eIn.id)!
    expect(branchEdge.getSource()).toEqual({
      cell: eIn.id,
      anchor: { name: 'ratio', args: { ratio: 0.5 } },
    })
    expect(branchEdge.attr('line/sourceMarker')).toBeNull()
  })

  test('unmergeSubsystem branches pass-through when Inport also feeds an internal block', async () => {
    const model = new Model()
    const graph = createTestGraph(model)
    const upstream = model.addNode(createGainJson('u1', 'Upstream', 0, 100))
    const downstream = model.addNode(
      createGainJson('d1', 'Downstream', 450, 100),
    )
    const subNode = model.addNode({
      ...createSubsystemTemplate(),
      id: 'sub1',
      position: { x: 200, y: 100 },
      ports: {
        groups: structuredClone(subsystemPortGroups),
        items: [
          {
            id: 'i1',
            group: 'in',
            ioNodeId: 'in1',
            label: {
              markup: { tagName: 'text', selector: 'text', textContent: 'In1' },
            },
          },
          {
            id: 'o1',
            group: 'out',
            ioNodeId: 'out1',
            label: {
              markup: {
                tagName: 'text',
                selector: 'text',
                textContent: 'Out1',
              },
            },
          },
        ],
      },
    })
    const eIn = model.addEdge({
      id: 'e_in',
      source: { cell: upstream.id, port: 'o1' },
      target: { cell: subNode.id, port: 'i1' },
      ...formalLinkAttrs,
    })
    const eOut = model.addEdge({
      id: 'e_out',
      source: { cell: subNode.id, port: 'o1' },
      target: { cell: downstream.id, port: 'i1' },
      ...formalLinkAttrs,
    })

    resetSubGraphStore({
      [ROOT_GRAPH_ID]: {
        id: ROOT_GRAPH_ID,
        name: 'root',
        deep: 0,
        parentId: null,
        childrenIds: ['sub1'],
        graphJson: model.toJSON(),
      },
      sub1: {
        id: 'sub1',
        name: 'Subsystem',
        deep: 1,
        parentId: ROOT_GRAPH_ID,
        childrenIds: [],
        graphJson: {
          cells: [
            createIOJson('in', 'in1', 'In1'),
            createGainJson('b1', 'B1', 150, 50),
            createIOJson('out', 'out1', 'Out1'),
            createEdgeJson(
              'e_inner1',
              { cell: 'in1', port: 'o1' },
              { cell: 'b1', port: 'i1' },
            ),
            createEdgeJson(
              'e_pass',
              {
                cell: 'e_inner1',
                anchor: { name: 'ratio', args: { ratio: 0.5 } },
              },
              { cell: 'out1', port: 'i1' },
            ),
          ],
        },
      },
    })

    await createSubsystemService().unmergeSubsystem(subNode, graph)

    assertSingleTrunkPerOutputPort(model)
    expect(eIn.getSource()).toEqual({ cell: 'u1', port: 'o1' })
    expect(eIn.getTarget()).toEqual({ cell: 'b1', port: 'i1' })
    expect(eOut.getSource()).toEqual({
      cell: eIn.id,
      anchor: { name: 'ratio', args: { ratio: 0.5 } },
    })
  })

  test('unmergeSubsystem branches multiple Outport pass-throughs off one surviving trunk', async () => {
    const model = new Model()
    const graph = createTestGraph(model)
    const upstream = model.addNode(createGainJson('u1', 'Upstream', 0, 100))
    const d1 = model.addNode(createGainJson('d1', 'D1', 450, 50))
    const d2 = model.addNode(createGainJson('d2', 'D2', 450, 150))
    const subNode = model.addNode({
      ...createSubsystemTemplate(),
      id: 'sub1',
      position: { x: 200, y: 100 },
      ports: {
        groups: structuredClone(subsystemPortGroups),
        items: [
          {
            id: 'i1',
            group: 'in',
            ioNodeId: 'in1',
            label: {
              markup: { tagName: 'text', selector: 'text', textContent: 'In1' },
            },
          },
          {
            id: 'o1',
            group: 'out',
            ioNodeId: 'out1',
            label: {
              markup: {
                tagName: 'text',
                selector: 'text',
                textContent: 'Out1',
              },
            },
          },
          {
            id: 'o2',
            group: 'out',
            ioNodeId: 'out2',
            label: {
              markup: {
                tagName: 'text',
                selector: 'text',
                textContent: 'Out2',
              },
            },
          },
        ],
      },
    })
    const eIn = model.addEdge({
      id: 'e_in',
      source: { cell: upstream.id, port: 'o1' },
      target: { cell: subNode.id, port: 'i1' },
      ...formalLinkAttrs,
    })
    const eOut1 = model.addEdge({
      id: 'e_out1',
      source: { cell: subNode.id, port: 'o1' },
      target: { cell: d1.id, port: 'i1' },
      ...formalLinkAttrs,
    })
    const eOut2 = model.addEdge({
      id: 'e_out2',
      source: { cell: subNode.id, port: 'o2' },
      target: { cell: d2.id, port: 'i1' },
      ...formalLinkAttrs,
    })

    resetSubGraphStore({
      [ROOT_GRAPH_ID]: {
        id: ROOT_GRAPH_ID,
        name: 'root',
        deep: 0,
        parentId: null,
        childrenIds: ['sub1'],
        graphJson: model.toJSON(),
      },
      sub1: {
        id: 'sub1',
        name: 'Subsystem',
        deep: 1,
        parentId: ROOT_GRAPH_ID,
        childrenIds: [],
        graphJson: {
          cells: [
            createIOJson('in', 'in1', 'In1'),
            createIOJson('out', 'out1', 'Out1'),
            createIOJson('out', 'out2', 'Out2'),
            createEdgeJson(
              'e_p1',
              { cell: 'in1', port: 'o1' },
              { cell: 'out1', port: 'i1' },
            ),
            createEdgeJson(
              'e_p2',
              {
                cell: 'e_p1',
                anchor: { name: 'ratio', args: { ratio: 0.5 } },
              },
              { cell: 'out2', port: 'i1' },
            ),
          ],
        },
      },
    })

    await createSubsystemService().unmergeSubsystem(subNode, graph)

    assertSingleTrunkPerOutputPort(model)
    expect(model.has(eIn.id)).toBe(false)
    expect(eOut1.getSource()).toEqual({ cell: 'u1', port: 'o1' })
    expect(eOut2.getSource()).toEqual({
      cell: eOut1.id,
      anchor: { name: 'ratio', args: { ratio: 0.5 } },
    })
  })

  test('unmergeSubsystem keeps single trunk when internal block feeds both inner block and Outports', async () => {
    const model = new Model()
    const graph = createTestGraph(model)
    const d1 = model.addNode(createGainJson('d1', 'D1', 450, 50))
    const d2 = model.addNode(createGainJson('d2', 'D2', 450, 150))
    const subNode = model.addNode({
      ...createSubsystemTemplate(),
      id: 'sub1',
      position: { x: 200, y: 100 },
      ports: {
        groups: structuredClone(subsystemPortGroups),
        items: [
          {
            id: 'o1',
            group: 'out',
            ioNodeId: 'out1',
            label: {
              markup: {
                tagName: 'text',
                selector: 'text',
                textContent: 'Out1',
              },
            },
          },
          {
            id: 'o2',
            group: 'out',
            ioNodeId: 'out2',
            label: {
              markup: {
                tagName: 'text',
                selector: 'text',
                textContent: 'Out2',
              },
            },
          },
        ],
      },
    })
    const eOut1 = model.addEdge({
      id: 'e_out1',
      source: { cell: subNode.id, port: 'o1' },
      target: { cell: d1.id, port: 'i1' },
      ...formalLinkAttrs,
    })
    const eOut2 = model.addEdge({
      id: 'e_out2',
      source: { cell: subNode.id, port: 'o2' },
      target: { cell: d2.id, port: 'i1' },
      ...formalLinkAttrs,
    })

    resetSubGraphStore({
      [ROOT_GRAPH_ID]: {
        id: ROOT_GRAPH_ID,
        name: 'root',
        deep: 0,
        parentId: null,
        childrenIds: ['sub1'],
        graphJson: model.toJSON(),
      },
      sub1: {
        id: 'sub1',
        name: 'Subsystem',
        deep: 1,
        parentId: ROOT_GRAPH_ID,
        childrenIds: [],
        graphJson: {
          cells: [
            createGainJson('a1', 'A1', 100, 100),
            createGainJson('b1', 'B1', 250, 100),
            createIOJson('out', 'out1', 'Out1'),
            createIOJson('out', 'out2', 'Out2'),
            createEdgeJson(
              'e_ab',
              { cell: 'a1', port: 'o1' },
              { cell: 'b1', port: 'i1' },
            ),
            createEdgeJson(
              'e_to_out1',
              { cell: 'e_ab', anchor: { name: 'ratio', args: { ratio: 0.5 } } },
              { cell: 'out1', port: 'i1' },
            ),
            createEdgeJson(
              'e_to_out2',
              { cell: 'e_ab', anchor: { name: 'ratio', args: { ratio: 0.7 } } },
              { cell: 'out2', port: 'i1' },
            ),
          ],
        },
      },
    })

    await createSubsystemService().unmergeSubsystem(subNode, graph)

    assertSingleTrunkPerOutputPort(model)
    expect(eOut1.getSource()).toEqual({
      cell: 'e_ab',
      anchor: { name: 'ratio', args: { ratio: 0.5 } },
    })
    expect(eOut2.getSource()).toEqual({
      cell: 'e_ab',
      anchor: { name: 'ratio', args: { ratio: 0.5 } },
    })
  })

  test('unmergeSubsystem keeps single trunk when dropped Outport feeder has multiple internal branches', async () => {
    const model = new Model()
    const graph = createTestGraph(model)
    const d1 = model.addNode(createGainJson('d1', 'D1', 450, 100))
    const subNode = model.addNode({
      ...createSubsystemTemplate(),
      id: 'sub1',
      position: { x: 200, y: 100 },
      ports: {
        groups: structuredClone(subsystemPortGroups),
        items: [
          {
            id: 'o1',
            group: 'out',
            ioNodeId: 'out1',
            label: {
              markup: {
                tagName: 'text',
                selector: 'text',
                textContent: 'Out1',
              },
            },
          },
        ],
      },
    })
    const eOut = model.addEdge({
      id: 'e_out',
      source: { cell: subNode.id, port: 'o1' },
      target: { cell: d1.id, port: 'i1' },
      ...formalLinkAttrs,
    })

    resetSubGraphStore({
      [ROOT_GRAPH_ID]: {
        id: ROOT_GRAPH_ID,
        name: 'root',
        deep: 0,
        parentId: null,
        childrenIds: ['sub1'],
        graphJson: model.toJSON(),
      },
      sub1: {
        id: 'sub1',
        name: 'Subsystem',
        deep: 1,
        parentId: ROOT_GRAPH_ID,
        childrenIds: [],
        graphJson: {
          cells: [
            createGainJson('a1', 'A1', 100, 100),
            createGainJson('b1', 'B1', 250, 50),
            createGainJson('c1', 'C1', 250, 150),
            createIOJson('out', 'out1', 'Out1'),
            createEdgeJson(
              'e_to_out',
              { cell: 'a1', port: 'o1' },
              { cell: 'out1', port: 'i1' },
            ),
            createEdgeJson(
              'e_b1',
              {
                cell: 'e_to_out',
                anchor: { name: 'ratio', args: { ratio: 0.4 } },
              },
              { cell: 'b1', port: 'i1' },
            ),
            createEdgeJson(
              'e_b2',
              {
                cell: 'e_to_out',
                anchor: { name: 'ratio', args: { ratio: 0.7 } },
              },
              { cell: 'c1', port: 'i1' },
            ),
          ],
        },
      },
    })

    await createSubsystemService().unmergeSubsystem(subNode, graph)

    assertSingleTrunkPerOutputPort(model)
    const eB1 = model.getCell('e_b1') as Edge
    const eB2 = model.getCell('e_b2') as Edge
    expect(eB1.getSource()).toEqual({ cell: 'a1', port: 'o1' })
    expect(eB2.getSource()).toEqual({
      cell: 'e_b1',
      anchor: { name: 'ratio', args: { ratio: 0.5 } },
    })
    expect(eOut.getSource()).toEqual({
      cell: 'e_b1',
      anchor: { name: 'ratio', args: { ratio: 0.5 } },
    })
  })

  test('mergeToSubsystem consolidates multiple crossing branches off an internal edge into one trunk', async () => {
    const model = new Model()
    const graph = createTestGraph(model)
    const a = model.addNode(createGainJson('a1', 'A1', 100, 100))
    const b = model.addNode(createGainJson('b1', 'B1', 250, 100))
    const x = model.addNode(createGainJson('x1', 'X1', 450, 40))
    const y = model.addNode(createGainJson('y1', 'Y1', 450, 160))

    const eInt = model.addEdge({
      id: 'e_int',
      source: { cell: a.id, port: 'o1' },
      target: { cell: b.id, port: 'i1' },
      ...formalLinkAttrs,
    })
    const eCross1 = model.addEdge({
      id: 'e_cross1',
      source: {
        cell: eInt.id,
        anchor: { name: 'ratio', args: { ratio: 0.4 } },
      },
      target: { cell: x.id, port: 'i1' },
      ...formalLinkAttrs,
    })
    const eCross2 = model.addEdge({
      id: 'e_cross2',
      source: {
        cell: eInt.id,
        anchor: { name: 'ratio', args: { ratio: 0.7 } },
      },
      target: { cell: y.id, port: 'i1' },
      ...formalLinkAttrs,
    })

    resetSubGraphStore({
      [ROOT_GRAPH_ID]: {
        id: ROOT_GRAPH_ID,
        name: 'root',
        deep: 0,
        parentId: null,
        childrenIds: [],
        graphJson: model.toJSON(),
      },
    })

    await createSubsystemService().mergeToSubsystem([a, b], graph)

    assertSingleTrunkPerOutputPort(model)
    const subNode = model
      .getNodes()
      .find((node) => node.getData()?.blockType === 'Subsystem')!
    expect(subNode).toBeDefined()
    expect(eCross1.getSourceCellId()).toBe(subNode.id)
    expect(eCross2.getSource()).toEqual({
      cell: eCross1.id,
      anchor: { name: 'ratio', args: { ratio: 0.5 } },
    })
  })

  test('mergeToSubsystem keeps single trunk when direct crossing edge and internal-branch crossing edge share an output port', async () => {
    const model = new Model()
    const graph = createTestGraph(model)
    const a = model.addNode(createGainJson('a1', 'A1', 100, 100))
    const b = model.addNode(createGainJson('b1', 'B1', 250, 100))
    const x = model.addNode(createGainJson('x1', 'X1', 450, 40))
    const y = model.addNode(createGainJson('y1', 'Y1', 450, 160))

    const eDirect = model.addEdge({
      id: 'e_direct',
      source: { cell: a.id, port: 'o1' },
      target: { cell: x.id, port: 'i1' },
      ...formalLinkAttrs,
    })
    const eIntBranch = model.addEdge({
      id: 'e_int_branch',
      source: {
        cell: eDirect.id,
        anchor: { name: 'ratio', args: { ratio: 0.5 } },
      },
      target: { cell: b.id, port: 'i1' },
      ...formalLinkAttrs,
    })
    const eCrossBranch = model.addEdge({
      id: 'e_cross_branch',
      source: {
        cell: eIntBranch.id,
        anchor: { name: 'ratio', args: { ratio: 0.5 } },
      },
      target: { cell: y.id, port: 'i1' },
      ...formalLinkAttrs,
    })

    resetSubGraphStore({
      [ROOT_GRAPH_ID]: {
        id: ROOT_GRAPH_ID,
        name: 'root',
        deep: 0,
        parentId: null,
        childrenIds: [],
        graphJson: model.toJSON(),
      },
    })

    await createSubsystemService().mergeToSubsystem([a, b], graph)

    assertSingleTrunkPerOutputPort(model)
    const subNode = model
      .getNodes()
      .find((node) => node.getData()?.blockType === 'Subsystem')!
    expect(subNode).toBeDefined()
    expect(eDirect.getSourceCellId()).toBe(subNode.id)
    expect(eCrossBranch.getSource()).toEqual({
      cell: eDirect.id,
      anchor: { name: 'ratio', args: { ratio: 0.5 } },
    })
  })

  test('mergeToSubsystem prefers direct crossing edge over internal-branch crossing edge regardless of edge order', async () => {
    const model = new Model()
    const graph = createTestGraph(model)
    const a = model.addNode(createGainJson('a1', 'A1', 100, 100))
    const b = model.addNode(createGainJson('b1', 'B1', 250, 100))
    const x = model.addNode(createGainJson('x1', 'X1', 450, 40))
    const y = model.addNode(createGainJson('y1', 'Y1', 450, 160))

    // Place eCrossBranch in model before eDirect
    const eCrossBranch = model.createEdge({
      id: 'e_cross_branch',
      source: {
        cell: 'e_int_branch',
        anchor: { name: 'ratio', args: { ratio: 0.5 } },
      },
      target: { cell: y.id, port: 'i1' },
      ...formalLinkAttrs,
    })
    const eIntBranch = model.createEdge({
      id: 'e_int_branch',
      source: {
        cell: 'e_direct',
        anchor: { name: 'ratio', args: { ratio: 0.5 } },
      },
      target: { cell: b.id, port: 'i1' },
      ...formalLinkAttrs,
    })
    const eDirect = model.createEdge({
      id: 'e_direct',
      source: { cell: a.id, port: 'o1' },
      target: { cell: x.id, port: 'i1' },
      ...formalLinkAttrs,
    })
    model.addCells([eCrossBranch, eIntBranch, eDirect], { ignore: true })

    resetSubGraphStore({
      [ROOT_GRAPH_ID]: {
        id: ROOT_GRAPH_ID,
        name: 'root',
        deep: 0,
        parentId: null,
        childrenIds: [],
        graphJson: model.toJSON(),
      },
    })

    await createSubsystemService().mergeToSubsystem([a, b], graph)

    assertSingleTrunkPerOutputPort(model)
    const subNode = model
      .getNodes()
      .find((node) => node.getData()?.blockType === 'Subsystem')!
    expect(subNode).toBeDefined()
    expect(eDirect.getSourceCellId()).toBe(subNode.id)
    expect(eCrossBranch.getSource()).toEqual({
      cell: eDirect.id,
      anchor: { name: 'ratio', args: { ratio: 0.5 } },
    })
  })
})

describe('BUG-02 (part 2) & BUG-05: clipboard paste & syncAddSubsystemHandler', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal(
      'Image',
      class {
        src = ''
        decode() {
          return Promise.resolve()
        }
      },
    )
    mocks.getCatalogBlock.mockImplementation((type: string) => {
      if (type === 'SubsystemBlock') return createSubsystemTemplate()
      if (type === 'InBlock') return structuredClone(Inport)
      if (type === 'OutBlock') return structuredClone(Outport)
      return undefined
    })
    resetSubGraphStore()
  })

  test('addCopiedCells omits ignore: true so node:added deduplicates Subsystem and IO labels', () => {
    const model = new Model()
    const graph = createTestGraph(model)
    const subsystemHandlers = createSubsystemHandlers(graph)
    const moduleLabelHandlers = createModuleLabelHandlers(graph)

    const addedEvents: Array<{ node: Node; options: Record<string, unknown> }> =
      []
    model.on('node:added', (args) => {
      addedEvents.push(args as { node: Node; options: Record<string, unknown> })
      if (!args.options?.ignore) {
        subsystemHandlers.onAdd(args)
        moduleLabelHandlers.nodeAddedHandler(args)
      }
    })

    const originalSub = model.addNode(
      {
        ...createSubsystemTemplate(),
        id: 'orig_sub',
        attrs: { label: { text: 'Subsystem' } },
      },
      { ignore: true },
    )
    const originalIn = model.addNode(createIOJson('in', 'orig_in', 'In1'), {
      ignore: true,
    })

    const innerBlock = createGainJson('inner_g', 'InnerGain', 120, 120)
    resetSubGraphStore({
      [ROOT_GRAPH_ID]: {
        id: ROOT_GRAPH_ID,
        name: 'root',
        deep: 0,
        parentId: null,
        childrenIds: ['orig_sub'],
        graphJson: model.toJSON(),
      },
      orig_sub: {
        id: 'orig_sub',
        name: 'Subsystem',
        deep: 1,
        parentId: ROOT_GRAPH_ID,
        childrenIds: [],
        graphJson: { cells: [innerBlock] },
      },
    })

    copyCells(graph, [originalSub, originalIn])
    const copied = graph.getCellsInClipboard()
    addedEvents.length = 0

    addCopiedCells(graph, copied)

    expect(addedEvents).toHaveLength(2)
    for (const evt of addedEvents) {
      expect(evt.options.ignore).toBeUndefined()
    }
    const subEvent = addedEvents.find(
      (evt) => evt.node.getData()?.blockType === 'Subsystem',
    )!
    expect(subEvent.options[SUBGRAPH_HISTORY_OPTION]).toBeDefined()

    const pastedSub = copied.find(
      (c): c is Node => c.isNode() && c.getData()?.blockType === 'Subsystem',
    )!
    const pastedIn = copied.find(
      (c): c is Node => c.isNode() && c.getData()?.blockType === 'In',
    )!

    expect(pastedSub.attr('label/text')).toBe('Subsystem1')
    expect(pastedIn.attr('label/text')).toBe('In2')

    const subGraph = useSubGraphStore.getState().subGraphs[pastedSub.id]
    expect(subGraph).toBeDefined()
    expect(subGraph.graphJson.cells).toHaveLength(1)
    expect(subGraph.graphJson.cells[0].attrs?.label?.text).toBe('InnerGain')
  })

  test('syncAddSubsystemHandler checks subGraphs[node.id] before subGraphHistory and supports defaultSubsystem', () => {
    const model = new Model()
    const graph = createTestGraph(model)
    const subsystemHandlers = createSubsystemHandlers(graph)

    const existingSub = model.createNode({
      ...createSubsystemTemplate(),
      id: 'sub_existing',
    })
    const staleInner = createGainJson('stale', 'Stale', 0, 0)
    const liveInner = createGainJson('live', 'Live', 10, 10)
    resetSubGraphStore({
      [ROOT_GRAPH_ID]: {
        id: ROOT_GRAPH_ID,
        name: 'root',
        deep: 0,
        parentId: null,
        childrenIds: ['sub_existing'],
        graphJson: { cells: [] },
      },
      sub_existing: {
        id: 'sub_existing',
        name: 'Subsystem',
        deep: 1,
        parentId: ROOT_GRAPH_ID,
        childrenIds: [],
        graphJson: { cells: [liveInner] },
      },
    })

    subsystemHandlers.onAdd({
      node: existingSub,
      index: 0,
      options: {
        [SUBGRAPH_HISTORY_OPTION]: {
          items: {
            sub_existing: {
              id: 'sub_existing',
              name: 'Overwritten',
              deep: 1,
              parentId: ROOT_GRAPH_ID,
              childrenIds: [],
              graphJson: { cells: [staleInner] },
            },
          },
          parentChildrenIds: { [ROOT_GRAPH_ID]: ['sub_existing'] },
        },
      },
    } as unknown as EventArgs['node:added'])

    expect(
      useSubGraphStore.getState().subGraphs.sub_existing.graphJson.cells[0].id,
    ).toBe('live')

    const mcpSub = model.createNode({
      ...createSubsystemTemplate(),
      id: 'sub_mcp',
    })
    model.addNode(mcpSub, { ignore: true })
    subsystemHandlers.onAdd({
      node: mcpSub,
      index: 1,
      options: { defaultSubsystem: true },
    } as unknown as EventArgs['node:added'])

    const mcpSubGraph = useSubGraphStore.getState().subGraphs.sub_mcp
    expect(mcpSubGraph).toBeDefined()
    expect(mcpSubGraph.graphJson.cells).toHaveLength(3)
    expect(
      mcpSubGraph.graphJson.cells.map(
        (cell) => cell.data?.blockType ?? cell.shape,
      ),
    ).toEqual(['In', 'Out', 'edge'])

    const restoredSub = model.createNode({
      ...createSubsystemTemplate(),
      id: 'sub_restored',
    })
    model.addNode(restoredSub, { ignore: true })
    subsystemHandlers.onAdd({
      node: restoredSub,
      index: 2,
      options: {
        [SUBGRAPH_HISTORY_OPTION]: {
          items: {
            sub_restored: {
              id: 'sub_restored',
              name: 'Restored',
              deep: 1,
              parentId: ROOT_GRAPH_ID,
              childrenIds: [],
              graphJson: { cells: [liveInner] },
            },
          },
          parentChildrenIds: {
            [ROOT_GRAPH_ID]: ['sub_existing', 'sub_mcp', 'sub_restored'],
          },
        },
      },
    } as unknown as EventArgs['node:added'])

    expect(useSubGraphStore.getState().subGraphs.sub_restored?.name).toBe(
      'Restored',
    )
  })
})
