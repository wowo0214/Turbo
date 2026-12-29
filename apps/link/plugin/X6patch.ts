import {
  CellView,
  Dom,
  EdgeView,
  FunctionExt,
  Model,
  Node,
  NodeView,
  Scroller,
  Shape,
  routerPresets,
} from '@antv/x6'
import { SelectionImpl } from '@antv/x6/es/plugin/selection/selection'
import {
  routeEdge,
  routeEdges,
  captureEdgeRoutes,
  finishEdgeRoutes,
} from 'libavoid-js/x6'
import { syncEdgeAppearance } from '@/assets/x6Model'
import { connectNearbyPreviewPorts } from '@/lib/graph/edge/connection'
import {
  commitSelectionRoutePreview,
  createSelectionRoutePreview,
  getSelectionRouteAnchor,
  getSelectionRouteVertices,
  updateSelectionRoutePreview,
} from '@/lib/graph/routing/selection-route-preview'
import { syncCanvasNodeLabelFont } from '@/lib/graph/view/canvas-font'
import {
  findModuleLabel,
  syncModuleContentLayout,
  syncModuleLabel,
  withModuleContentMarkup,
} from '@/lib/graph/view/module-content'
import { flushGraphRendering } from '@/lib/graph/view/rendering'
import { createCommonService } from '@/lib/services/commonService'
import type {
  Cell,
  Edge,
  EventArgs,
  Graph,
  Path,
  Point,
  PointLike,
  Rectangle,
} from '@antv/x6'
import type { PortMetadata } from '@antv/x6/lib/model/port'
import type { ScrollerImpl } from '@antv/x6/lib/plugin/scroller/scroller'
import type { Selection } from '@antv/x6/lib/plugin/selection'
import type { SelectionImplBoxEventArgsRecord } from '@antv/x6/lib/plugin/selection/selection'
import type { MarkupJSONMarkup } from '@antv/x6/lib/view/markup'

const commonService = createCommonService()
const arrowheadDrags = new WeakMap<Edge, 'source' | 'target'>()

export const NODE_REMOVAL_DETACH_OPTION = 'nodeRemovalDetach'

function detachNodeEdges(
  model: Model,
  node: Node,
  options: Parameters<Model['removeCell']>[1] = {},
  removedPorts?: ReadonlySet<string>,
) {
  // 一次性读取所有端点，避免前一条线的更新影响后续几何信息。
  const terminals = model.getConnectedEdges(node).map((edge) => {
    const view = model.graph?.findViewByCell(edge) as EdgeView | undefined
    return {
      edge,
      source:
        edge.getSourceCellId() === node.id &&
        (!removedPorts || removedPorts.has(edge.getSourcePortId()))
          ? (view?.sourcePoint ?? edge.getSourcePoint()).clone()
          : null,
      target:
        edge.getTargetCellId() === node.id &&
        (!removedPorts || removedPorts.has(edge.getTargetPortId()))
          ? (view?.targetPoint ?? edge.getTargetPoint()).clone()
          : null,
      route: view?.routePoints,
    }
  })
  const detachOptions = { ...options, [NODE_REMOVAL_DETACH_OPTION]: true }
  for (const { edge, source, target, route } of terminals) {
    if (!(source || target)) continue
    if (removedPorts && route && edge.getRouter()) {
      edge.setVertices(route, detachOptions)
      edge.removeRouter(detachOptions)
    }
    // 坐标端点的第二个参数是端点属性，事件 options 必须传第三个参数。
    if (source)
      edge.setSource({ x: source.x, y: source.y }, undefined, detachOptions)
    if (target)
      edge.setTarget({ x: target.x, y: target.y }, undefined, detachOptions)
  }
}

export function detachRemovedPortEdges(node: Node, nextPorts: PortMetadata[]) {
  const model = node.model
  if (!model) return
  const nextIds = new Set(nextPorts.map((port) => port.id))
  const removed = new Set(
    node
      .getPorts()
      .flatMap((port) => (port.id && !nextIds.has(port.id) ? [port.id] : [])),
  )
  if (removed.size) detachNodeEdges(model, node, undefined, removed)
}

export function isReverseSourceDragEdge(edge: Edge) {
  return (
    arrowheadDrags.get(edge) === 'source' && !!edge.getTargetCell()?.isNode()
  )
}

export function isDraggingEdgeArrowhead(edge: Edge) {
  return arrowheadDrags.has(edge)
}

/**
 * EdgeView 之间转移 X6 的 mouse batch，
 * 由新 EdgeView.onMouseUp 按 X6 原有生命周期关闭。
 */
export function transferEdgeMouseBatch(
  sourceView: EdgeView,
  targetView: EdgeView,
) {
  type MouseBatchView = EdgeView & {
    cachedModelForMouseEvent: Graph['model'] | null
  }
  const source = sourceView as MouseBatchView
  const target = targetView as MouseBatchView
  const model = source.cachedModelForMouseEvent
  if (!model) return
  target.cachedModelForMouseEvent = model
  source.cachedModelForMouseEvent = null
}

/** 用 X6 的释放流程收尾中断的连线拖动。 */
export function finishInterruptedEdgeMouseDrag(
  graph: Graph,
  view: EdgeView,
  downEvent: EventArgs['edge:mousedown']['e'],
) {
  if (graph.disposed) return
  const graphView = graph.view
  if (graphView.getEventData(downEvent).currentView !== view) return

  const { button, clientX, clientY } = downEvent
  const position = graph.snapToGrid(clientX, clientY)
  const release = new Dom.EventObject(
    new MouseEvent('mouseup', { button, clientX, clientY }),
    { data: downEvent.data, target: graph.container },
  ) as Dom.MouseUpEvent
  graphView.undelegateDocumentEvents()
  try {
    view.onMouseUp(release, position.x, position.y)
  } finally {
    if (!graph.disposed) graphView.delegateEvents()
  }
}

// ── X6 运行时原型补丁 ────────────────────────────────────────────────────────
// _xxx 前缀表示自定义框架补丁方法，避免与 X6 未来版本的方法名冲突。
// ─────────────────────────────────────────────────────────────────────────────

// X6 3.1.8：Model.onCellRemoved 默认级联删除连线；内置 disconnectEdges
// 又会把端点重置到 (0, 0)。必须在 removeCell 删除节点前读取端口坐标。
const modelProto = Model.prototype as Model & {
  _preserveNodeEdgesPatched?: boolean
}
if (!modelProto._preserveNodeEdgesPatched) {
  const originalRemoveCell = modelProto.removeCell
  modelProto.removeCell = function (cellOrId, options = {}) {
    const cell =
      typeof cellOrId === 'string' ? this.getCell(cellOrId) : cellOrId
    if (!cell?.isNode() || !this.has(cell) || options.clear) {
      return originalRemoveCell.call(this, cellOrId as Cell, options)
    }

    this.startBatch('remove', options)
    try {
      detachNodeEdges(this, cell, options)
      return originalRemoveCell.call(this, cell, options)
    } finally {
      this.stopBatch('remove', options)
    }
  }
  modelProto._preserveNodeEdgesPatched = true
}

/**
 * X6 Selection 插件的模块扩展声明
 * api.d.ts 已将 SelectionImplEventArgsRecord（cell:selected 等）合并进 EventArgs，
 * 但 box:mousedown / box:mousemove / box:mouseup 位于 SelectionImplBoxEventArgsRecord，
 * 未被 api.d.ts 扩展——此文件补充该部分，使 graph.on('box:mousemove', ...) 有完整类型。
 */
declare module '@antv/x6/lib/graph/events' {
  // oxlint-disable-next-line @typescript-eslint/no-empty-object-type
  interface EventArgs extends SelectionImplBoxEventArgsRecord {}
}

// ── 自定义补丁：公开 CellView 的 protected selectors ── //
declare module '@antv/x6' {
  interface CellView {
    /** 自定义补丁：公开访问 protected selectors */
    _getSelectors(): Record<string, Element>
  }

  interface Node {
    /** 自定义补丁：获取 item + group 合并后的完整 port metadata */
    _getMergedPort(portId: string): PortMetadata
  }
}

CellView.prototype._getSelectors = function () {
  return (this as unknown as { selectors: Record<string, Element> }).selectors
}

const nodeViewProto = NodeView.prototype as unknown as Record<string, any>
const edgeViewProto = EdgeView.prototype as unknown as Record<string, any>

const selectionProto = SelectionImpl.prototype as unknown as Record<string, any>

// X6 给 Edge 候选只生成 { cell }，BranchEdge 必须保留所指位置的 ratio anchor。
if (!edgeViewProto._sourceBranchTerminalPatched) {
  const originalGetEdgeTerminal = edgeViewProto.getEdgeTerminal as (
    this: EdgeView,
    magnet: Element,
    x: number,
    y: number,
    edge: Edge,
    type: 'source' | 'target',
  ) => ReturnType<EdgeView['getEdgeTerminal']>
  edgeViewProto.getEdgeTerminal = function (
    this: EdgeView,
    magnet: Element,
    x: number,
    y: number,
    edge: Edge,
    type: 'source' | 'target',
  ) {
    const terminal = originalGetEdgeTerminal.call(
      this,
      magnet,
      x,
      y,
      edge,
      type,
    )
    if (type !== 'source' || !edge.getTargetCell()?.isNode()) return terminal
    const ratio = this.getClosestPointRatio({ x, y })
    if (ratio == null) {
      throw new Error(`Cannot locate branch anchor on Edge ${this.cell.id}`)
    }
    return { ...terminal, anchor: { name: 'ratio', args: { ratio } } }
  }
  edgeViewProto._sourceBranchTerminalPatched = true
}

// X6 对同一候选 magnet 只更新一次端点；沿 Edge 移动时继续更新 ratio 预览。
if (!edgeViewProto._reverseSourceEdgePreviewPatched) {
  const originalSnapArrowhead = edgeViewProto.snapArrowhead as (
    this: EdgeView,
    x: number,
    y: number,
    data: {
      terminalType: 'source' | 'target'
      closestView?: EdgeView | null
      closestMagnet?: Element | null
    },
  ) => void
  edgeViewProto.snapArrowhead = function (
    this: EdgeView,
    x: number,
    y: number,
    data: {
      terminalType: 'source' | 'target'
      closestView?: EdgeView | null
      closestMagnet?: Element | null
    },
  ) {
    originalSnapArrowhead.call(this, x, y, data)
    if (!isReverseSourceDragEdge(this.cell) || data.terminalType !== 'source')
      return
    const sourceView = data.closestView
    if (!sourceView?.cell.isEdge()) return
    const terminal = sourceView.getEdgeTerminal(
      data.closestMagnet ?? sourceView.container,
      x,
      y,
      this.cell,
      'source',
    )
    if (JSON.stringify(this.cell.getSource()) !== JSON.stringify(terminal)) {
      this.cell.setSource(terminal, { ui: true })
    }
  }
  edgeViewProto._reverseSourceEdgePreviewPatched = true
}

// 保留节点模型中的名称与坐标，只在 NodeView 中布局可编辑名称和图片。
if (!nodeViewProto._moduleContentPatched) {
  const originalRenderMarkup = nodeViewProto.renderJSONMarkup as (
    this: NodeView,
    markup: MarkupJSONMarkup | MarkupJSONMarkup[],
  ) => void
  nodeViewProto.renderJSONMarkup = function (
    this: NodeView,
    markup: MarkupJSONMarkup | MarkupJSONMarkup[],
  ) {
    return originalRenderMarkup.call(
      this,
      withModuleContentMarkup(this, markup),
    )
  }

  const originalUpdateAttrs = NodeView.prototype.updateAttrs
  type UpdateAttrsArgs = Parameters<typeof originalUpdateAttrs>
  function bodyAttrs(attrs: UpdateAttrsArgs[1]) {
    return Object.fromEntries(
      Object.entries(attrs).filter(
        ([selector]) => selector !== 'label' && selector !== 'foreignObject',
      ),
    )
  }

  nodeViewProto.updateAttrs = function (
    this: NodeView,
    root: UpdateAttrsArgs[0],
    attrs: UpdateAttrsArgs[1],
    options?: UpdateAttrsArgs[2],
  ) {
    const label = root === this.container ? findModuleLabel(this) : null
    if (!label) {
      originalUpdateAttrs.call(this, root, attrs, options)
      if (root === this.container) syncCanvasNodeLabelFont(this)
      return
    }

    originalUpdateAttrs.call(this, root, bodyAttrs(attrs), {
      ...options,
      attrs: options?.attrs ? bodyAttrs(options.attrs) : undefined,
    })
    syncModuleLabel(this, label)
    syncCanvasNodeLabelFont(this)
    syncModuleContentLayout(this)
  }

  const originalRotate = NodeView.prototype.rotate
  nodeViewProto.rotate = function (this: NodeView) {
    originalRotate.call(this)
    syncModuleContentLayout(this)
  }
  nodeViewProto._moduleContentPatched = true
}
const RUBBERBAND_SELECTION_RECT_KEY = '_rubberbandSelectionRect'

/**
 * X6 框选结束后默认用已选节点的包围盒重算选择外框。
 * 保留 mousedown 到 mouseup 形成的框选区域，并在整体移动时同步该区域。
 */
if (!selectionProto._preserveRubberbandPatched) {
  for (const methodName of ['select', 'unselect', 'reset', 'clean']) {
    const original = selectionProto[methodName]
    selectionProto[methodName] = function (this: any, ...args: any[]) {
      this[RUBBERBAND_SELECTION_RECT_KEY] = null
      return original.apply(this, args)
    }
  }

  const originalStopSelecting = selectionProto.stopSelecting
  selectionProto.stopSelecting = function (this: any, evt: any) {
    const eventData = this.getEventData(evt)
    const selectingRect =
      eventData?.action === 'selecting' ? this.getSelectingRect() : null

    const result = originalStopSelecting.call(this, evt)
    if (selectingRect && this.length > 0) {
      this[RUBBERBAND_SELECTION_RECT_KEY] = selectingRect
      this.updateContainer()
    }
    return result
  }

  const originalUpdateContainer = selectionProto.updateContainer
  selectionProto.updateContainer = function (this: any) {
    const result = originalUpdateContainer.call(this)
    const localRect = this[RUBBERBAND_SELECTION_RECT_KEY]
    if (!localRect) {
      Dom.css(this.selectionContainer, { display: 'none' })
      return result
    }
    const graphRect = this.graph.localToGraph(localRect)
    Dom.css(this.selectionContainer, {
      display: 'block',
      left: graphRect.x,
      top: graphRect.y,
      width: graphRect.width,
      height: graphRect.height,
    })
    return result
  }

  const originalApplyDraggingPreview = selectionProto.applyDraggingPreview
  selectionProto.applyDraggingPreview = function (
    this: any,
    offset: { dx: number; dy: number },
  ) {
    if (this.options.following) {
      this[RUBBERBAND_SELECTION_RECT_KEY]?.translate(offset.dx, offset.dy)
    }
    return originalApplyDraggingPreview.call(this, offset)
  }

  selectionProto._preserveRubberbandPatched = true
}

/** 获取最近一次有效框选所形成的画布逻辑坐标区域。 */
export function getRubberbandSelectionRect(graph: Graph): Rectangle | null {
  const selection = graph.getPlugin<Selection>('selection') as unknown as
    | { selectionImpl?: Record<string, unknown> }
    | undefined
  const rect = selection?.selectionImpl?.[RUBBERBAND_SELECTION_RECT_KEY] as
    | Rectangle
    | undefined
  return rect?.clone() ?? null
}

type TouchSelectionImpl = Pick<
  SelectionImpl,
  'startSelecting' | 'undelegateDocumentEvents'
> & {
  adjustSelection: (event: Dom.MouseMoveEvent) => void
  stopSelecting: (event: Dom.MouseUpEvent) => void
  hideRubberband: () => void
}

type TouchSelectionEvents = {
  touchstart: Dom.MouseDownEvent
  touchmove: Dom.MouseMoveEvent
  touchend: Dom.MouseUpEvent
  touchcancel: Dom.MouseUpEvent
}

/** 将已经开始的空白处触摸平移交给 X6 的框选。 */
export function startTouchRubberband(graph: Graph, start: PointerEvent) {
  if (!graph.isSelectionEnabled() || !graph.isRubberbandEnabled()) return

  const plugin = graph.getPlugin('selection') as unknown as {
    selectionImpl: TouchSelectionImpl
  }
  const scroller = graph.getPlugin('scroller') as unknown as
    | { scrollerImpl: Pick<ScrollerImpl, 'stopPanning'> }
    | undefined
  const selection = plugin.selectionImpl

  function createEvent<K extends keyof TouchSelectionEvents>(
    type: K,
    event: PointerEvent,
    data: object = {},
  ) {
    return new Dom.EventObject(type, {
      target: graph.container,
      button: 0,
      pointerType: 'touch',
      clientX: event.clientX,
      clientY: event.clientY,
      data,
    }) as TouchSelectionEvents[K]
  }

  const down = createEvent('touchstart', start)
  scroller?.scrollerImpl.stopPanning(createEvent('touchend', start))
  // 原来的 GraphView touchend 会派发 blank:click，清空新选区。
  graph.view.undelegateDocumentEvents()
  graph.view.delegateEvents()
  selection.startSelecting(down)
  // 继续由同一组 PointerEvent 推进，避免和 X6 原生 touchmove 重复处理。
  selection.undelegateDocumentEvents()

  return {
    move(event: PointerEvent) {
      selection.adjustSelection(createEvent('touchmove', event, down.data))
    },
    finish(event: PointerEvent) {
      selection.stopSelecting(createEvent('touchend', event, down.data))
    },
    cancel() {
      if (graph.disposed) return
      const event = createEvent('touchcancel', start)
      selection.hideRubberband()
      selection.stopSelecting(event)
      const { x, y } = graph.snapToGrid(start.clientX, start.clientY)
      void graph.trigger('box:mouseup', {
        e: event,
        x,
        y,
        view: null,
        cell: null,
        nodes: [],
        edges: [],
      })
    },
  }
}

interface SelectionAreaState {
  graph: Graph
  options: {
    rubberNode?: boolean
    rubberEdge?: boolean
    strict?: boolean
  }
}

/**
 * X6 默认使用整条 Edge 的 BBox 判断框选命中。折线路径跨度较大时，
 * BBox 内没有线段的空白区域也会误选 Edge。
 *
 * Node 保留 X6 原有的 BBox 判断；Edge 改用 EdgeView 中的最终渲染路径，
 * 以覆盖 Avoid 等只反映在 View Path 中的路由结果。
 */
if (!selectionProto._preciseRubberEdgePatched) {
  const edgeGeometry = new WeakMap<
    EdgeView,
    {
      data: string
      bounds: Rectangle
      polylines: NonNullable<ReturnType<Path['toPolylines']>>
    }
  >()

  function getEdgeGeometry(view: EdgeView) {
    const data = view.getConnectionPathData()
    if (!data) return
    const cached = edgeGeometry.get(view)
    if (cached?.data === data) return cached

    const path = view.path
    const bounds = path.bbox()
    const polylines = path.toPolylines({
      segmentSubdivisions: view.getConnectionSubdivisions(),
    })
    if (!bounds || !polylines?.length) return
    const geometry = { data, bounds, polylines }
    edgeGeometry.set(view, geometry)
    return geometry
  }

  const originalGetCellViewsInArea = selectionProto.getCellViewsInArea as (
    this: SelectionAreaState,
    rect: Rectangle,
  ) => CellView[]

  selectionProto.getCellViewsInArea = function (
    this: SelectionAreaState,
    rect: Rectangle,
  ) {
    if (!this.options.rubberEdge)
      return originalGetCellViewsInArea.call(this, rect)

    const { graph, options } = this
    // 使用 X6 原有的节点命中规则，Edge 只检查渲染路径。
    const nodeViews = options.rubberNode
      ? graph.model
          .getNodesInArea(rect, { strict: options.strict })
          .map((node) => graph.renderer.findViewByCell(node))
          .filter((view): view is CellView => view != null)
      : []
    const rectBoundary = [
      rect.topLine,
      rect.rightLine,
      rect.bottomLine,
      rect.leftLine,
    ]

    for (const edge of graph.getEdges()) {
      const view = graph.findViewByCell(edge)
      if (!view?.isEdgeView()) continue
      const geometry = getEdgeGeometry(view)
      if (!geometry) continue
      const { bounds, polylines } = geometry
      if (
        bounds.x + bounds.width < rect.x ||
        rect.x + rect.width < bounds.x ||
        bounds.y + bounds.height < rect.y ||
        rect.y + rect.height < bounds.y
      )
        continue

      const hit = options.strict
        ? polylines.every((polyline) =>
            polyline.points.every((point) => rect.containsPoint(point)),
          )
        : polylines.some(
            (polyline) =>
              polyline.points.some((point) => rect.containsPoint(point)) ||
              rectBoundary.some(
                (boundary) => polyline.intersectsWithLine(boundary) !== null,
              ),
          )
      if (hit) nodeViews.push(view)
    }
    return nodeViews
  }

  selectionProto._preciseRubberEdgePatched = true
}

type SelectionOffset = { dx: number; dy: number }

type BoundaryPreview = {
  vertices: PointLike[]
  source?: Point
  target?: Point
}

const boundaryPreviews = new WeakMap<Edge, BoundaryPreview>()

// 拖动时仅对跨选区的连线补横竖折点，保留模型里的路由和分支比例。
if (!edgeViewProto._selectionBoundaryPreviewPatched) {
  const findRoutePoints = edgeViewProto.findRoutePoints
  edgeViewProto.findRoutePoints = function (
    this: EdgeView,
    vertices?: PointLike[],
  ) {
    const selectionVertices = getSelectionRouteVertices(this.cell)
    if (selectionVertices) return selectionVertices
    const preview = boundaryPreviews.get(this.cell)
    if (!preview) return findRoutePoints.call(this, vertices)
    return routerPresets.orth.call(this, preview.vertices, { padding: 8 }, this)
  }

  const findAnchors = edgeViewProto.findAnchors as (
    this: EdgeView,
    vertices: PointLike[],
  ) => { source: Point; target: Point }
  edgeViewProto.findAnchors = function (this: EdgeView, vertices: PointLike[]) {
    const anchors = findAnchors.call(this, vertices)
    anchors.source =
      getSelectionRouteAnchor(this.cell, 'source') ?? anchors.source
    anchors.target =
      getSelectionRouteAnchor(this.cell, 'target') ?? anchors.target
    return anchors
  }

  const getAnchor = edgeViewProto.getAnchor
  edgeViewProto.getAnchor = function (
    this: EdgeView,
    definition: unknown,
    terminalView: CellView,
    magnet: Element | null,
    ref: Point | Element | null,
    end: 'source' | 'target',
  ) {
    const tap = boundaryPreviews.get(this.cell)?.[end]
    if (tap && terminalView.isEdgeView()) {
      const anchor = terminalView.getClosestPoint(tap)
      if (anchor) return anchor.round(2)
    }
    return getAnchor.call(this, definition, terminalView, magnet, ref, end)
  }
  edgeViewProto._selectionBoundaryPreviewPatched = true
}

interface SelectionTranslationState {
  cid: string
  graph: Graph
  collection: { toArray(): Cell[] }
  options: { following?: boolean }
  translatingCache: { selectedNodes: Node[] } | null
  dragPendingOffset: SelectionOffset | null
  updateContainerPosition: (offset: SelectionOffset) => void
  applyDraggingPreview: (offset: SelectionOffset) => void
  [RUBBERBAND_SELECTION_RECT_KEY]?: Rectangle | null
}

function startSelectionMove(
  graph: Graph,
  selected: Cell[],
  nodes: Node[],
  bounds?: Rectangle | null,
) {
  const embedded = new Set(
    nodes.flatMap((node) => node.getDescendants({ deep: true })),
  )
  const movingCells = new Set<Cell>([...nodes, ...embedded])
  const roots = nodes.filter((node) => !embedded.has(node))
  const routes = bounds
    ? createSelectionRoutePreview(
        graph,
        new Set([...movingCells].map((cell) => cell.id)),
        bounds,
      )
    : undefined
  if (routes) {
    return {
      routes,
      cells: roots,
      boundary: [] as Edge[],
      views: new Map<SVGElement, string>(),
      offset: { dx: 0, dy: 0 },
      hasStationaryCells: true,
    }
  }
  const affected = new Set<Edge>(selected.filter((cell) => cell.isEdge()))
  for (const cell of movingCells) {
    if (cell.isEdge()) affected.add(cell)
    for (const edge of graph.getConnectedEdges(cell)) affected.add(edge)
  }
  for (const edge of affected) {
    for (const child of graph.getConnectedEdges(edge)) affected.add(child)
  }

  const follows = new Map<Edge, boolean>()
  function followsSelection(edge: Edge): boolean {
    const cached = follows.get(edge)
    if (cached !== undefined) return cached
    follows.set(edge, false)
    const followsTerminal = (cell: Cell | null) =>
      !cell || (cell.isEdge() ? followsSelection(cell) : movingCells.has(cell))
    const moves =
      affected.has(edge) &&
      followsTerminal(edge.getSourceCell()) &&
      followsTerminal(edge.getTargetCell())
    follows.set(edge, moves)
    return moves
  }

  const internal: Edge[] = []
  const boundary: Edge[] = []
  for (const edge of affected) {
    if (followsSelection(edge)) {
      movingCells.add(edge)
      if (!embedded.has(edge)) internal.push(edge)
    } else {
      boundary.push(edge)
    }
  }

  // 没有跨选区连线时，只平移 SVG 视图及其工具，松手时统一提交。
  const views = new Map<SVGElement, string>()
  if (!boundary.length) {
    const ids = new Set<string>()
    for (const cell of movingCells) {
      ids.add(cell.id)
      const container = graph.findViewByCell(cell)?.container
      if (container instanceof SVGElement)
        views.set(container, container.style.translate)
    }
    for (const tool of graph.view.decorator.children) {
      if (
        tool instanceof SVGElement &&
        ids.has(tool.getAttribute('data-cell-id') ?? '')
      )
        views.set(tool, tool.style.translate)
    }
  }

  if (boundary.length) {
    captureEdgeRoutes(graph, boundary, { gesture: true })
    const boundaryEdges = new Set<Cell | null>(boundary)
    for (const edge of boundary) {
      const view = graph.findViewByCell(edge)
      if (!view?.isEdgeView()) continue
      boundaryPreviews.set(edge, {
        vertices: (view.routePoints ?? edge.getVertices()).map(({ x, y }) => ({
          x,
          y,
        })),
        source: boundaryEdges.has(edge.getSourceCell())
          ? view.sourceAnchor?.clone()
          : undefined,
        target: boundaryEdges.has(edge.getTargetCell())
          ? view.targetAnchor?.clone()
          : undefined,
      })
    }
  }
  return {
    routes,
    cells: [...roots, ...internal],
    boundary,
    views,
    offset: { dx: 0, dy: 0 },
    hasStationaryCells: graph.getCells().some((cell) => !movingCells.has(cell)),
  }
}

type SelectionMove = ReturnType<typeof startSelectionMove>

function translateSelection(
  selection: SelectionTranslationState,
  move: SelectionMove,
  { dx, dy }: SelectionOffset,
) {
  if (!dx && !dy) return
  for (const cell of move.cells)
    cell.translate(dx, dy, { selection: selection.cid })
  selection[RUBBERBAND_SELECTION_RECT_KEY]?.translate(dx, dy)
}

// Keep the selection's geometry and final async route in one history transaction.
if (!selectionProto._rigidSelectionMovePatched) {
  const moves = new WeakMap<SelectionTranslationState, SelectionMove>()
  const applyDraggingPreview = selectionProto.applyDraggingPreview
  selectionProto.applyDraggingPreview = function (
    this: SelectionTranslationState,
    offset: SelectionOffset,
  ) {
    const nodes = this.translatingCache?.selectedNodes
    const bounds = this[RUBBERBAND_SELECTION_RECT_KEY]
    if (!this.options.following || !nodes || (!nodes.length && !bounds))
      return applyDraggingPreview.call(this, offset)
    if (!offset.dx && !offset.dy) return

    let move = moves.get(this)
    if (!move) {
      move = startSelectionMove(
        this.graph,
        this.collection.toArray(),
        nodes,
        bounds,
      )
      moves.set(this, move)
    }
    move.offset.dx += offset.dx
    move.offset.dy += offset.dy
    if (move.routes) {
      translateSelection(this, move, offset)
      updateSelectionRoutePreview(
        this.graph,
        move.routes,
        move.offset.dx,
        move.offset.dy,
      )
    } else if (move.boundary.length) {
      translateSelection(this, move, offset)
    } else {
      const translate = `${move.offset.dx}px ${move.offset.dy}px`
      for (const view of move.views.keys()) view.style.translate = translate
    }
    this.updateContainerPosition(offset)
  }

  const stopSelecting = selectionProto.stopSelecting
  selectionProto.stopSelecting = function (
    this: SelectionTranslationState,
    e: Dom.MouseUpEvent,
  ) {
    const nodes = this.translatingCache?.selectedNodes
    if (!this.options.following || !nodes) return stopSelecting.call(this, e)

    const pending = this.dragPendingOffset
    this.dragPendingOffset = null
    if (pending) this.applyDraggingPreview(pending)
    const move = moves.get(this)
    if (!move) return stopSelecting.call(this, e)
    moves.delete(this)
    for (const edge of move.boundary) boundaryPreviews.delete(edge)

    const { graph } = this
    graph.startBatch('route-selection')
    try {
      if (move.routes) {
        commitSelectionRoutePreview(
          graph,
          move.routes,
          this.cid,
          !!(move.offset.dx || move.offset.dy),
        )
      } else if (!move.boundary.length) {
        for (const [view, translate] of move.views)
          view.style.translate = translate
        translateSelection(this, move, move.offset)
        flushGraphRendering(graph)
      }
      stopSelecting.call(this, e)
      if (move.hasStationaryCells && (move.offset.dx || move.offset.dy))
        nodes.forEach((node) => connectNearbyPreviewPorts(graph, node))
    } catch (error) {
      if (!graph.disposed) {
        finishEdgeRoutes(graph, move.boundary)
        graph.stopBatch('route-selection')
      }
      throw error
    }
    if (!move.boundary.length) {
      if (!graph.disposed) graph.stopBatch('route-selection')
      return
    }
    void routeEdges(graph, move.boundary, {
      reason: 'node',
      preserveVertices: true,
    }).finally(() => {
      try {
        if (!graph.disposed) {
          finishEdgeRoutes(graph, move.boundary)
          const pending = new Set(move.boundary)
          function refresh(edge: Edge) {
            if (!pending.delete(edge)) return
            const source = edge.getSourceCell()
            const target = edge.getTargetCell()
            if (source?.isEdge()) refresh(source)
            if (target?.isEdge()) refresh(target)
            const view = graph.findViewByCell(edge)
            if (view?.isEdgeView()) view.update()
          }
          pending.forEach(refresh)
        }
      } finally {
        if (!graph.disposed) graph.stopBatch('route-selection')
      }
    })
  }
  selectionProto._rigidSelectionMovePatched = true
}

// X6 closes the pointer batch synchronously; retain it until the final route commits.
if (!edgeViewProto._localRouteMouseUpPatched) {
  const prepare = EdgeView.prototype.prepareArrowheadDragging
  EdgeView.prototype.prepareArrowheadDragging = function (type, options) {
    captureEdgeRoutes(this.graph, [this.cell], { gesture: true })
    const data = prepare.call(this, type, options)
    arrowheadDrags.set(this.cell, type)
    return data
  }
  const originalMouseUp = edgeViewProto.onMouseUp
  edgeViewProto.onMouseUp = function (
    this: EdgeView,
    e: Dom.MouseUpEvent,
    x: number,
    y: number,
  ) {
    const data = this.getEventData(e)
    if (data.action !== 'drag-arrowhead')
      return originalMouseUp.call(this, e, x, y)
    const graph = this.graph
    graph.startBatch('route-terminal')
    let result
    try {
      result = originalMouseUp.call(this, e, x, y)
    } catch (error) {
      if (!graph.disposed) graph.stopBatch('route-terminal')
      throw error
    } finally {
      arrowheadDrags.delete(this.cell)
    }
    void routeEdge(this.cell, { reason: 'terminal' }).finally(() => {
      if (graph.disposed) return
      try {
        finishEdgeRoutes(graph, [this.cell])
      } finally {
        if (!graph.disposed) graph.stopBatch('route-terminal')
      }
    })
    return result
  }
  edgeViewProto._localRouteMouseUpPatched = true
}

/**
 * X6 默认把 mousedown 的端口固定为 source，只拖动 target；
 * 从 in 端口拉线时改为固定 target 拖动 source
 */
if (!nodeViewProto._startConnecttingPatched) {
  const originalStartConnectting = nodeViewProto.startConnectting

  nodeViewProto.startConnectting = function (
    this: any,
    e: any,
    magnet: Element,
    x: number,
    y: number,
  ) {
    const portId = this.findAttr('port', magnet)
    const portGroup = portId
      ? commonService.getPortGroup(this.cell.getPort(portId))
      : null

    if (portGroup !== 'in') {
      return originalStartConnectting.call(this, e, magnet, x, y)
    }

    this.graph.model.startBatch('add-edge')

    const edge = this.getDefaultEdge(this, magnet) ?? new Shape.Edge()
    edge.setTarget({
      ...edge.getTarget(),
      ...this.getEdgeTerminal(magnet, x, y, edge, 'target'),
    })
    edge.setSource({
      ...edge.getSource(),
      x,
      y,
    })
    syncEdgeAppearance(edge)
    edge.addTo(this.graph.model, { async: false, ui: true })

    const edgeView = edge.findView(this.graph)
    edgeView.setEventData(
      e,
      edgeView.prepareArrowheadDragging('source', {
        x,
        y,
        isNewEdge: true,
        fallbackAction: 'remove',
      }),
    )
    this.setEventData(e, { edgeView, reverseSourceDrag: true })
    edgeView.notifyMouseDown(e, x, y)
  }

  nodeViewProto._startConnecttingPatched = true
}

// 输入端口反向拉线：等 EdgeView 完成 source 吸附后再寻路，最后提交同一历史批次。
if (!nodeViewProto._stopReverseConnecttingPatched) {
  const originalStopMagnetDragging = nodeViewProto.stopMagnetDragging
  nodeViewProto.stopMagnetDragging = function (
    this: any,
    e: any,
    x: number,
    y: number,
  ) {
    const data = this.getEventData(e)
    if (!data.reverseSourceDrag) {
      return originalStopMagnetDragging.call(this, e, x, y)
    }
    const edgeView = data.edgeView as EdgeView
    if (!edgeView) throw new Error('Reverse source drag EdgeView is required')
    const edge = edgeView.cell
    const graph = this.graph as Graph
    void (async () => {
      try {
        if (graph.disposed) return
        edgeView.onMouseUp(e, x, y)
        if (
          !graph.disposed &&
          graph.hasCell(edge) &&
          edge.getSourceCell() &&
          edge.getTargetCell()
        ) {
          await routeEdge(edge, { reason: 'connect' })
        }
      } finally {
        if (!graph.disposed) graph.model.stopBatch('add-edge')
      }
    })()
  }
  nodeViewProto._stopReverseConnecttingPatched = true
}

/**
 * 将 scroller 构造时默认的 debounce(200ms) 替换为 throttle(60ms)，
 * 使画布滚动/缩放时的 autoResize 响应更即时。
 * 参考: https://github.com/antvis/X6/issues/3223
 */
export function _patchScrollerOnUpdate(scroller: Scroller) {
  const impl = (scroller as unknown as Record<string, any>).scrollerImpl
  if (!impl) {
    console.warn('[X6patch] _patchScrollerOnUpdate: scrollerImpl 不存在，跳过')
    return
  }

  const proto = Object.getPrototypeOf(impl) as Record<string, Function>
  const originalOnUpdate = proto.onUpdate as Function
  const previousOnUpdate = impl.onUpdate as Function & { cancel?: () => void }
  const modelEvents = ['reseted', 'cell:added', 'cell:removed', 'cell:changed']

  // 只替换模型更新监听。X6 的 stopListening() 无法正确解绑带冒号的
  // before:export/after:export，重启完整监听会导致导出后重复恢复滚动位置。
  modelEvents.forEach((eventName) => {
    impl.model.off(eventName, previousOnUpdate, impl)
  })
  previousOnUpdate.cancel?.()
  impl.onUpdate = FunctionExt.throttle(originalOnUpdate.bind(impl), 60)
  modelEvents.forEach((eventName) => {
    impl.model.on(eventName, impl.onUpdate, impl)
  })
}

/**
 * 强制 scroller 立即重新计算内容尺寸和 page 分页。
 * 用于 fromJSON 切换图层后，确保 scroller 同步新图层的内容范围。
 */
export function _patchScrollerForceUpdate(scroller: Scroller) {
  const impl = (scroller as unknown as Record<string, any>).scrollerImpl
  if (!impl) {
    console.warn(
      '[X6patch] _patchScrollerForceUpdate: scrollerImpl 不存在，跳过',
    )
    return
  }
  const { graph, options } = impl
  // 更新 graph size
  graph?.fitToContent({
    gridWidth: options?.pageWidth,
    gridHeight: options?.pageHeight,
    allowNewOrigin: 'negative',
    useCellGeometry: true,
  })
}

export function mergePortMetadata(
  item: PortMetadata,
  groups?: Record<string, PortMetadata>,
): PortMetadata {
  const groupName = item.group
  if (!groupName) return item
  const groupDef = groups?.[groupName]
  if (!groupDef) return item
  return {
    ...groupDef,
    ...item,
    attrs: { ...groupDef.attrs, ...item.attrs },
    label: {
      ...groupDef.label,
      ...item.label,
    },
  }
}

/**
 * 获取合并后的完整 PortMetadata（item + group）
 * X6 getPort() 只返回 item 自身数据，不包含 group 定义。
 * 此补丁将 group 的 markup/attrs/label 与 item 合并，得到渲染时的完整数据。
 */
Node.prototype._getMergedPort = function (
  this: Node,
  portId: string,
): PortMetadata {
  const item = this.getPort(portId)
  const groupName = item.group
  if (!groupName) return item
  // 通过 ports getter 获取完整 ports 数据（含 groups）
  const portsData = (
    this as unknown as { ports: { groups?: Record<string, PortMetadata> } }
  ).ports
  return mergePortMetadata(item, portsData?.groups)
}
