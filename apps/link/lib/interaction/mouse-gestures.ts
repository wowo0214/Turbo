import { Dom } from '@antv/x6'
import { routeEdge, routeNodeEdges } from 'libavoid-js/x6'
import { RED, RIGHT_DRAG_COPY_THRESHOLD } from '@/assets/constant'
import { previewLinkAttrs } from '@/assets/x6Model'
import {
  connectAvailablePorts,
  connectNearbyPreviewPorts,
} from '@/lib/graph/edge/connection'
import {
  clearEdgeInsertionPreview,
  commitEdgeInsertion,
  updateEdgeInsertionPreview,
} from '@/lib/graph/edge/edge-insertion'
import { restoreBranchJoins } from '@/lib/graph/routing/orthogonal-branch'
import {
  addCopiedCells,
  cloneSelectedCells,
  getCellsToCopy,
} from '@/lib/graph/view/clipboard'
import { flushGraphRendering } from '@/lib/graph/view/rendering'
import { createCommonService } from '@/lib/services/commonService'
import { setHoverEdgeToolsVisible } from '@/plugin/edgeToolVisibility'
import {
  finishInterruptedEdgeMouseDrag,
  transferEdgeMouseBatch,
} from '@/plugin/X6patch'
import { setRightEdgeDragging } from '@/store/flags'
import type {
  Cell,
  Edge,
  EdgeView,
  EventArgs,
  Graph,
  Node,
  PointLike,
  Scroller,
} from '@antv/x6'

type EdgeMouseDownEvent = EventArgs['edge:mousedown']['e']
type MouseButton = 0 | 2

const commonService = createCommonService()

type CellCopyPreview = {
  element: SVGGElement
  pointer: PointLike
  frame: number | null
}

type MouseGesture =
  | {
      type: 'edge-branch'
      button: MouseButton
      edge: Edge
      edgeView: EdgeView
      downEvent: EdgeMouseDownEvent | null
      startX: number
      startY: number
      pageX: number
      pageY: number
      batchStarted: boolean
      temporaryView: EdgeView | null
      selection: Cell[]
    }
  | {
      type: 'cell-copy'
      button: MouseButton
      sourceCells: Cell[]
      startX: number
      startY: number
      startPoint: PointLike
      preview: CellCopyPreview | null
      insertionNode: Node | null
      batchStarted: boolean
      hideSelectionOverlay: boolean
      connectionSourceNode: Node | null
      targetNode: Node | null
    }

type EdgeBranchGesture = Extract<MouseGesture, { type: 'edge-branch' }>
type CellCopyGesture = Extract<MouseGesture, { type: 'cell-copy' }>
type ContextMenuEvent = { target: Element; event: MouseEvent }

/**
 * 注册必须先于 X6 处理的原生鼠标手势。
 * 右键与 Ctrl/Command 共用 Cell 复制流程；Ctrl 未形成拖拽时转为模块连接。
 */
function createMouseGestureHandlers(graph: Graph) {
  const scroller = graph.getPlugin<Scroller>('scroller')
  const container = graph.container
  let gesture: MouseGesture | null = null
  let previousPanning: boolean | undefined
  let previousCursor: string | undefined
  let deferredContextMenu: ContextMenuEvent | undefined
  let suppressLateContextMenu = false
  let contextMenuReplay: number | undefined
  const branchReleases = new Map<number, EdgeBranchGesture>()

  function restorePanning() {
    if (previousPanning === undefined) return
    if (!graph.disposed) scroller?.togglePanning(previousPanning)
    previousPanning = undefined
  }

  let selectionOverlayVisibility: Array<{
    element: HTMLElement
    visibility: string
  }> | null = null

  function setSelectionOverlayVisibility(visible: boolean) {
    if (visible) {
      selectionOverlayVisibility?.forEach(({ element, visibility }) => {
        element.style.visibility = visibility
      })
      selectionOverlayVisibility = null
      return
    }

    if (selectionOverlayVisibility !== null) return

    const selection = graph.container.querySelector<HTMLElement>(
      '.x6-widget-selection',
    )
    if (!selection) return

    const elements = [
      selection,
      selection.querySelector<HTMLElement>('.x6-widget-selection-inner'),
      selection.querySelector<HTMLElement>('.x6-widget-selection-content'),
    ].filter((element): element is HTMLElement => element !== null)
    selectionOverlayVisibility = elements.map((element) => ({
      element,
      visibility: element.style.visibility,
    }))
    elements.forEach((element) => {
      element.style.visibility = 'hidden'
    })
  }

  const graphView = graph.view
  const originalGuard = graphView.guard.bind(graphView)
  graphView.guard = (e, view) => {
    if (e.type === 'mousedown' && e.button === 2 && view?.cell?.isEdge?.()) {
      return false
    }
    return originalGuard(e, view)
  }

  function restoreCursor() {
    if (previousCursor === undefined) return
    container.style.cursor = previousCursor
    previousCursor = undefined
  }

  function setEdgeDragEvent(
    edge: Edge,
    edgeView: EdgeView,
    e: EdgeMouseDownEvent,
  ) {
    const state = gesture
    if (state?.type !== 'edge-branch' || state.edge !== edge) return
    state.edgeView = edgeView
    state.downEvent = e
    if (state.button === 0) {
      queueMicrotask(() => {
        if (gesture === state) startEdgeBranch(state)
      })
    }
  }

  // ── Ctrl+Click 拉线 ──────────────────────────────────────────────────────
  function handleEdgeBranchMouseDown({ edge, e }: EventArgs['edge:mousedown']) {
    if (edge.getAttrs()?.line?.stroke === RED) return

    const edgeView = graph.findViewByCell(edge) as EdgeView
    if (edgeView?.getEventData(e)?.action === 'drag-arrowhead') return
    if (e.button === 2) {
      setEdgeDragEvent(edge, edgeView, e)
    } else if (e.button === 0 && e[commonService.getPrimaryModifierKey()]) {
      e.stopPropagation()
      e.preventDefault()
      setEdgeDragEvent(edge, edgeView, e)
    }
  }

  function startEdgeBranch(state: EdgeBranchGesture) {
    const { downEvent, edge, edgeView } = state
    if (
      !downEvent ||
      !graph.hasCell(edge) ||
      graphView.getEventData(downEvent).currentView !== edgeView
    )
      return

    const startPosition = graph.pageToLocal(state.pageX, state.pageY)
    const ratio = edgeView.getClosestPointRatio(startPosition) ?? 0.5
    graph.startBatch('add-edge')
    state.batchStarted = true
    const temporaryEdge = graph.addEdge({
      source: {
        cell: edge.id,
        anchor: { name: 'ratio', args: { ratio } },
      },
      target: { x: startPosition.x, y: startPosition.y },
      ...previewLinkAttrs,
    })
    const temporaryEdgeView = graph.findViewByCell(
      temporaryEdge,
    ) as EdgeView | null
    if (!temporaryEdgeView) {
      graph.removeCell(temporaryEdge)
      closeEdgeBatch(state)
      return
    }
    state.temporaryView = temporaryEdgeView
    graph.resetSelection([temporaryEdge])
    // 不建议修改以下代码，除非清楚X6的事件系统和拖拽机制
    temporaryEdgeView.setEventData(
      downEvent,
      temporaryEdgeView.prepareArrowheadDragging('target', {
        x: startPosition.x,
        y: startPosition.y,
        isNewEdge: true,
        fallbackAction: 'remove',
      }),
    )
    transferEdgeMouseBatch(edgeView, temporaryEdgeView)
    graphView.setEventData(downEvent, { currentView: temporaryEdgeView })
    // 拉出 Branch 时只隐藏箭头和 ratio anchor，常驻 EdgeEdit/label 保持不变。
    setHoverEdgeToolsVisible(graph, edge.id, false)
    setRightEdgeDragging(state.button === 2)
  }

  function closeEdgeBatch(state: EdgeBranchGesture) {
    if (!state.batchStarted) return
    state.batchStarted = false
    if (!graph.disposed) graph.stopBatch('add-edge')
  }

  async function finishEdgeBranch(state: EdgeBranchGesture) {
    try {
      const edge = state.temporaryView?.cell
      if (
        !graph.disposed &&
        edge &&
        graph.hasCell(edge) &&
        edge.getTargetCell()?.isNode()
      ) {
        await routeEdge(edge, { reason: 'connect' })
      }
    } finally {
      closeEdgeBatch(state)
    }
  }

  function cancelEdgeBranch(state: EdgeBranchGesture) {
    const view = state.temporaryView ?? state.edgeView
    const edge = state.temporaryView?.cell
    try {
      if (!graph.disposed && state.downEvent) {
        const position = graph.pageToLocal(state.pageX, state.pageY)
        // 先解除候选端口，再让 X6 正常清理高亮和鼠标批次。
        if (edge && graph.hasCell(edge)) edge.setTarget(position)
        finishInterruptedEdgeMouseDrag(graph, view, state.downEvent)
      }
    } finally {
      if (!graph.disposed && edge && graph.hasCell(edge)) graph.removeCell(edge)
      closeEdgeBatch(state)
      if (!graph.disposed) {
        graph.resetSelection(
          state.selection.filter((cell) => graph.hasCell(cell)),
        )
      }
    }
  }

  // ── Cell 复制与快捷连线 ──────────────────────────────────────────────────
  function createCellCopyPreview(
    cells: Cell[],
    e: MouseEvent,
  ): CellCopyPreview {
    const element = Dom.createSvgElement<SVGGElement>('g')
    element.classList.add('link-cell-copy-preview')
    element.setAttribute('aria-hidden', 'true')
    for (const cell of cells) {
      const view = graph.findViewByCell(cell)
      if (!view) continue
      const clone = view.container.cloneNode(true) as Element
      clone.removeAttribute('data-cell-id')
      clone.removeAttribute('id')
      clone
        .querySelectorAll('[id]')
        .forEach((child) => child.removeAttribute('id'))
      element.appendChild(clone)
    }
    graph.view.overlay.appendChild(element)
    return { element, pointer: { x: e.clientX, y: e.clientY }, frame: null }
  }

  function getCopyOffset(state: CellCopyGesture, pointer: PointLike) {
    const point = graph.clientToLocal(pointer.x, pointer.y)
    return {
      dx: point.x - state.startPoint.x,
      dy: point.y - state.startPoint.y,
    }
  }

  function removeCellCopyPreview(state: CellCopyGesture) {
    const preview = state.preview
    if (!preview) return
    if (preview.frame !== null) window.cancelAnimationFrame(preview.frame)
    preview.element.remove()
    state.preview = null
  }

  function startOrMoveCellCopy(state: CellCopyGesture, e: MouseEvent) {
    if (!state.preview && !state.insertionNode) {
      const dx = e.clientX - state.startX
      const dy = e.clientY - state.startY
      if (Math.hypot(dx, dy) < RIGHT_DRAG_COPY_THRESHOLD) return

      const sourceCells = state.sourceCells.filter((cell) =>
        graph.hasCell(cell),
      )
      if (!sourceCells.length) return
      const [source] = sourceCells
      if (sourceCells.length === 1 && source.isNode()) {
        const node = cloneSelectedCells(graph, sourceCells)[source.id] as Node
        const center = source.getBBox().getCenter()
        const position = graph.clientToLocal(e.clientX, e.clientY)
        node.translate(position.x - center.x, position.y - center.y)
        graph.startBatch('copy-cell')
        state.batchStarted = true
        state.insertionNode = node
        addCopiedCells(graph, [node])
        graph.resetSelection([node])
      } else {
        state.preview = createCellCopyPreview(
          getCellsToCopy(graph, sourceCells),
          e,
        )
      }
      previousCursor = container.style.cursor
      container.style.cursor = 'copy'
    }

    e.preventDefault()
    moveCellCopy(state, e)
  }

  function moveCellCopy(state: CellCopyGesture, e: MouseEvent) {
    const preview = state.preview
    if (preview) {
      preview.pointer = { x: e.clientX, y: e.clientY }
      if (preview.frame === null) {
        preview.frame = window.requestAnimationFrame(() => {
          preview.frame = null
          if (graph.disposed) return
          const { dx, dy } = getCopyOffset(state, preview.pointer)
          preview.element.setAttribute('transform', `translate(${dx}, ${dy})`)
        })
      }
      return
    }

    if (state.insertionNode) {
      const position = graph.clientToLocal(e.clientX, e.clientY)
      const size = state.insertionNode.getSize()
      state.insertionNode.position(
        position.x - size.width / 2,
        position.y - size.height / 2,
        { ignore: true },
      )
      updateEdgeInsertionPreview(graph, state.insertionNode)
    }
  }

  async function finishCellCopy(state: CellCopyGesture, e: MouseEvent) {
    try {
      e.preventDefault()
      if (graph.disposed) return
      if (state.insertionNode) {
        moveCellCopy(state, e)
        const committed = await commitEdgeInsertion(graph, state.insertionNode)
        if (graph.disposed || !graph.hasCell(state.insertionNode)) return
        connectNearbyPreviewPorts(graph, state.insertionNode)
        if (!committed) await routeNodeEdges(graph, [state.insertionNode])
      } else if (state.preview) {
        const sourceCells = state.sourceCells.filter((cell) =>
          graph.hasCell(cell),
        )
        const copies = cloneSelectedCells(graph, sourceCells, {
          preserveRoutes: true,
        })
        const cells = Object.values(copies).sort(
          (a, b) => Number(a.isEdge()) - Number(b.isEdge()),
        )
        const { dx, dy } = getCopyOffset(state, { x: e.clientX, y: e.clientY })
        // 节点、折点和自由端点在加入图模型前统一平移。
        cells.forEach((cell) => cell.translate(dx, dy))
        graph.startBatch('copy-cell')
        state.batchStarted = true
        addCopiedCells(graph, cells, { groupCopy: true })
        flushGraphRendering(graph)
        const joins = new Map<Edge, PointLike>()
        for (const [originalId, copy] of Object.entries(copies)) {
          if (!copy.isEdge() || !copy.getSourceCell()?.isEdge()) continue
          const original = graph.getCellById(originalId)
          const view = original && graph.findViewByCell(original)
          if (view?.isEdgeView() && view.sourcePoint) {
            const { x, y } = view.sourcePoint
            joins.set(copy, { x: x + dx, y: y + dy })
          }
        }
        if (joins.size) restoreBranchJoins(graph, joins)
        graph.resetSelection(cells)
      }
    } finally {
      removeCellCopyPreview(state)
      if (state.hideSelectionOverlay) setSelectionOverlayVisibility(true)
      closeCopyBatch(state)
    }
  }

  function finishCtrlClick(state: CellCopyGesture, e: MouseEvent) {
    if (state.hideSelectionOverlay) setSelectionOverlayVisibility(true)
    if (!state.connectionSourceNode || !state.targetNode) return

    const releasePoint = graph.clientToLocal(e.clientX, e.clientY)
    if (!state.targetNode.getBBox().containsPoint(releasePoint)) return
    void connectAvailablePorts(
      graph,
      state.connectionSourceNode,
      state.targetNode,
    )
  }

  function closeCopyBatch(state: CellCopyGesture) {
    if (!state.batchStarted) return
    state.batchStarted = false
    if (!graph.disposed) graph.stopBatch('copy-cell')
  }

  // ── 原生右键菜单 ─────────────────────────────────────────────────────────
  function cancelContextMenuReplay() {
    if (contextMenuReplay !== undefined) window.clearTimeout(contextMenuReplay)
    contextMenuReplay = undefined
    deferredContextMenu = undefined
  }

  function finishContextMenu(state: MouseGesture) {
    const dragged =
      state.type === 'edge-branch'
        ? state.temporaryView
        : state.preview || state.insertionNode
    if (state.button === 2) {
      const menu = deferredContextMenu
      deferredContextMenu = undefined
      suppressLateContextMenu = !!(dragged || menu)
      if (!dragged && menu) {
        // X6 在当前 mouseup 结束时重新注册画布菜单事件。
        contextMenuReplay = window.setTimeout(() => {
          contextMenuReplay = undefined
          if (graph.disposed || !container.contains(menu.target)) return
          menu.target.dispatchEvent(
            new MouseEvent('contextmenu', {
              bubbles: true,
              cancelable: true,
              button: menu.event.button,
              clientX: menu.event.clientX,
              clientY: menu.event.clientY,
            }),
          )
        }, 0)
      }
    }
  }

  function onContextMenu(e: MouseEvent) {
    if (!e.isTrusted || e.button !== 2) return
    if ('pointerType' in e && e.pointerType && e.pointerType !== 'mouse') return
    if (gesture?.button === 2) {
      if (e.target instanceof Element)
        deferredContextMenu = { event: e, target: e.target }
    } else if (suppressLateContextMenu) {
      suppressLateContextMenu = false
    } else {
      return
    }
    e.preventDefault()
    e.stopImmediatePropagation()
  }

  // ── 鼠标手势分发 ─────────────────────────────────────────────────────────
  function onMouseDown(e: MouseEvent) {
    if (gesture) {
      if (e.button !== gesture.button && e.buttons & buttonMask(gesture)) {
        e.stopPropagation()
        return
      }
      cancelGesture()
    }
    cancelContextMenuReplay()
    suppressLateContextMenu = false

    const target = e.target instanceof Element ? e.target : null
    const isRightDrag = e.button === 2
    const isCtrlDrag =
      e.button === 0 && e[commonService.getPrimaryModifierKey()]
    if (!target || (!isRightDrag && !isCtrlDrag)) return
    const focused = document.activeElement
    if (
      target.closest('input, textarea, select') ||
      (focused instanceof HTMLElement &&
        focused.isContentEditable &&
        focused.contains(target))
    )
      return
    const view = graph.findViewByElem(target)
    if (view?.cell?.isEdge?.()) {
      const edge = view.cell as Edge
      if (
        edge.getAttrs()?.line?.stroke === RED ||
        target.closest('[data-terminal]')
      )
        return
      previousPanning = scroller?.isPannable()
      scroller?.togglePanning(false)
      gesture = {
        type: 'edge-branch',
        button: isCtrlDrag ? 0 : 2,
        edge,
        edgeView: view as EdgeView,
        downEvent: null,
        startX: e.clientX,
        startY: e.clientY,
        pageX: e.pageX,
        pageY: e.pageY,
        batchStarted: false,
        temporaryView: null,
        selection: graph.getSelectedCells().slice(),
      }
      e.preventDefault()
      return
    }

    if (target.closest('.x6-port')) return

    const isSelectionContent = !!target.closest('.x6-widget-selection-content')
    const isSelectionContainer =
      !isSelectionContent && !!target.closest('.x6-widget-selection-inner')
    const selectedCells = graph.getSelectedCells().slice()

    if (view?.cell?.isNode?.()) {
      const node = view.cell as Node
      const isNodeSelected = selectedCells.some((cell) => cell.id === node.id)
      const sourceCells = isNodeSelected ? selectedCells : [node]
      const selectedNodes = selectedCells.filter((cell) => cell.isNode())
      if (!isNodeSelected) graph.resetSelection([node])

      gesture = {
        type: 'cell-copy',
        button: isCtrlDrag ? 0 : 2,
        sourceCells,
        startX: e.clientX,
        startY: e.clientY,
        startPoint: graph.clientToLocal(e.clientX, e.clientY),
        preview: null,
        insertionNode: null,
        batchStarted: false,
        hideSelectionOverlay:
          sourceCells.filter((cell) => cell.isNode()).length > 1,
        connectionSourceNode:
          isCtrlDrag && selectedNodes.length === 1
            ? (selectedNodes[0] as Node)
            : null,
        targetNode: isCtrlDrag ? node : null,
      }
      if (gesture.hideSelectionOverlay) {
        setSelectionOverlayVisibility(false)
      }
      e.preventDefault()
      e.stopPropagation()
      return
    }

    if (!isSelectionContainer || selectedCells.length === 0) return
    gesture = {
      type: 'cell-copy',
      button: isCtrlDrag ? 0 : 2,
      sourceCells: selectedCells,
      startX: e.clientX,
      startY: e.clientY,
      startPoint: graph.clientToLocal(e.clientX, e.clientY),
      preview: null,
      insertionNode: null,
      batchStarted: false,
      hideSelectionOverlay:
        selectedCells.filter((cell) => cell.isNode()).length > 1,
      connectionSourceNode: null,
      targetNode: null,
    }
    if (gesture.hideSelectionOverlay) {
      setSelectionOverlayVisibility(false)
    }
    e.preventDefault()
    e.stopPropagation()
  }

  function buttonMask(state: MouseGesture) {
    return state.button === 0 ? 1 : 2
  }

  function onMouseMove(e: MouseEvent) {
    const state = gesture
    if (!state) return
    if (!(e.buttons & buttonMask(state))) {
      cancelGesture()
      return
    }
    if (state.type === 'cell-copy') {
      startOrMoveCellCopy(state, e)
      return
    }
    if (
      !state.temporaryView &&
      Math.hypot(e.clientX - state.startX, e.clientY - state.startY) >=
        RIGHT_DRAG_COPY_THRESHOLD
    ) {
      startEdgeBranch(state)
    }
    if (state.temporaryView) e.preventDefault()
  }

  function cancelGesture() {
    const state = gesture
    gesture = null
    cancelContextMenuReplay()
    if (!state) return
    if (state.button === 2) suppressLateContextMenu = true
    if (state.type === 'edge-branch') {
      setRightEdgeDragging(false)
      restorePanning()
      cancelEdgeBranch(state)
      return
    }
    restoreCursor()
    setSelectionOverlayVisibility(true)
    removeCellCopyPreview(state)
    const node = state.insertionNode
    if (!node) return
    try {
      clearEdgeInsertionPreview(graph, node.id)
      if (!graph.disposed) {
        if (graph.hasCell(node)) graph.removeCells([node])
        graph.resetSelection(
          state.sourceCells.filter((cell) => graph.hasCell(cell)),
        )
      }
    } finally {
      closeCopyBatch(state)
    }
  }

  function onMouseUp(e: MouseEvent) {
    const state = gesture
    if (!state) return
    if (e.button !== state.button) {
      if (e.buttons & buttonMask(state)) e.stopPropagation()
      else cancelGesture()
      return
    }
    gesture = null
    finishContextMenu(state)
    if (state.type === 'edge-branch') {
      setRightEdgeDragging(false)
      restorePanning()
      if (!graph.disposed && state.downEvent && e.target === window) {
        finishInterruptedEdgeMouseDrag(
          graph,
          state.temporaryView ?? state.edgeView,
          state.downEvent,
        )
      }
      if (state.batchStarted) {
        const timer = window.setTimeout(() => {
          branchReleases.delete(timer)
          void finishEdgeBranch(state).catch(console.error)
        }, 0)
        branchReleases.set(timer, state)
      }
      return
    }
    restoreCursor()
    if (state.preview || state.insertionNode)
      void finishCellCopy(state, e).catch(console.error)
    else finishCtrlClick(state, e)
  }

  function onPointerCancel(e: PointerEvent) {
    if (e.pointerType === 'mouse') cancelGesture()
  }

  function restoreGraphViewGuard() {
    graphView.guard = originalGuard
  }

  function dispose() {
    cancelGesture()
    for (const [timer, state] of branchReleases) {
      window.clearTimeout(timer)
      closeEdgeBatch(state)
    }
    branchReleases.clear()
  }

  return {
    handleEdgeBranchMouseDown,
    onMouseDown,
    onMouseMove,
    onMouseUp,
    cancelGesture,
    onPointerCancel,
    onContextMenu,
    restoreGraphViewGuard,
    dispose,
  }
}

export { createMouseGestureHandlers }
