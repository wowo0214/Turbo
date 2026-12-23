import { createDomService } from '@/lib/interaction/dom'
import { createInteractiveService } from '@/lib/services/interactiveService'
import { getDanglingTailClickRatio } from '@/plugin/edgePixelSnap'
import type { Cell, Edge, EventArgs, Graph } from '@antv/x6'

const domService = createDomService()
const interactiveService = createInteractiveService()

type ClickedEdgeOutline = { edge: Edge; mode: 'tree' | 'tail' }

// ── Cell 交互：按下即选中 ───────────────────────────────────────────────
function createCellSelectionHandlers(
  graph: Graph,
  setClickedEdgeOutline: (outline: ClickedEdgeOutline | null) => void,
) {
  let boxClick: { cell: Cell; x: number; y: number; moved: boolean } | null =
    null

  function cellMouseDownHandler({
    cell,
    e,
    view,
  }: EventArgs['cell:mousedown']) {
    // 点击 Port 时不选中 cell
    if (!graph.isSelectionEnabled() || e.target.closest('.x6-port')) return
    graph.resetSelection([cell])
    const isPlainClick =
      (e.button === 0 || e.originalEvent?.type === 'touchstart') &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.shiftKey &&
      !e.altKey
    if (isPlainClick && view.isEdgeView()) {
      // X6 的事件坐标已经吸附到网格，命中分段时使用指针的实际坐标。
      const { x, y } = graph.clientToLocal(e.clientX, e.clientY)
      const mode =
        getDanglingTailClickRatio(view, x, y) === undefined ? 'tree' : 'tail'
      setClickedEdgeOutline({ edge: view.cell, mode })
    } else {
      setClickedEdgeOutline(null)
    }
  }

  // 多选时节点上的 Selection box 会拦截 CellView 的鼠标事件。
  // 松开时才收缩选择，让整组拖动仍由 Selection 正常处理。
  function boxMouseDownHandler({ cell, e, x, y }: EventArgs['box:mousedown']) {
    boxClick = null
    if (!graph.isSelectionEnabled()) return
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)
      return
    const box = (e.target as Element).closest('.x6-widget-selection-box')
    if (!cell || box?.getAttribute('data-cell-id') !== cell.id) return
    boxClick = { cell, x, y, moved: false }
  }

  function boxMouseMoveHandler({ x, y }: EventArgs['box:mousemove']) {
    if (boxClick && (x !== boxClick.x || y !== boxClick.y))
      boxClick.moved = true
  }

  function boxMouseUpHandler({ x, y }: EventArgs['box:mouseup']) {
    const click = boxClick
    boxClick = null
    if (!click || click.moved || x !== click.x || y !== click.y) return
    if (graph.hasCell(click.cell)) graph.resetSelection([click.cell])
  }

  return {
    cellMouseDownHandler,
    boxMouseDownHandler,
    boxMouseMoveHandler,
    boxMouseUpHandler,
  }
}

// ── Outline 同步（框选/选择态） ────────────────────────────────────────
/**
 * @description 同步拖框和松手后的视图高亮
 * 拖动时以选框命中的图元为准，松手时同步 X6 的正式选区，并在视图重建时重新应用高亮。
 * @param graph 注册交互监听的画布实例
 * @author codex
 */
function createOutlineHandlers(graph: Graph) {
  const wheelBlocker = domService.createPageWheelBlocker()
  const outline = interactiveService.createSelectionOutline(graph)
  let outlinedCells = new Set<Cell>()
  let rubberbandCells: Set<Cell> | null = null
  let clickedEdgeOutline: ClickedEdgeOutline | null = null
  let branchPreviewEdge: Edge | null = null

  function isBranchPreview(cell: Cell) {
    return (
      cell === branchPreviewEdge &&
      graph.getCellById(branchPreviewEdge.getSourceCellId())?.isEdge()
    )
  }

  function syncOutline() {
    const cells = rubberbandCells ?? new Set(graph.getSelectedCells())
    if (
      rubberbandCells ||
      cells.size !== 1 ||
      !clickedEdgeOutline ||
      !cells.has(clickedEdgeOutline.edge)
    ) {
      clickedEdgeOutline = null
    } else if (clickedEdgeOutline.mode === 'tree') {
      // Set 按插入顺序继续访问刚加入的后代，同一条线最多访问一次。
      for (const cell of cells) {
        for (const branch of graph.getOutgoingEdges(cell) ?? []) {
          cells.add(branch)
        }
      }
    }
    if (
      !rubberbandCells &&
      branchPreviewEdge &&
      isBranchPreview(branchPreviewEdge)
    ) {
      cells.add(branchPreviewEdge)
    }
    outlinedCells = cells
    if (cells.size > 0) outline.prepare()
    outline.update(
      cells,
      clickedEdgeOutline?.mode === 'tail' ? clickedEdgeOutline.edge : null,
    )
  }

  function setClickedEdgeOutline(next: ClickedEdgeOutline | null) {
    if (
      clickedEdgeOutline?.edge === next?.edge &&
      clickedEdgeOutline?.mode === next?.mode
    )
      return
    clickedEdgeOutline = next
    syncOutline()
  }

  function edgeTopologyChangedHandler({ edge }: { edge: Edge }) {
    if (clickedEdgeOutline?.mode !== 'tree') return
    const parent = graph.getCellById(edge.getSourceCellId())
    if (outlinedCells.has(edge) || (parent && outlinedCells.has(parent))) {
      syncOutline()
    }
  }

  function edgeSourceChangedHandler(args: EventArgs['edge:change:source']) {
    const { edge, previous } = args
    const previousParent =
      typeof previous === 'string'
        ? previous
        : previous && 'cell' in previous
          ? previous.cell
          : undefined
    if (previousParent === edge.getSourceCellId()) return
    edgeTopologyChangedHandler(args)
  }

  function syncBranchSegments() {
    const segments = new Map<Edge, number>()
    if (
      branchPreviewEdge &&
      graph.getCellById(branchPreviewEdge.id) !== branchPreviewEdge
    ) {
      branchPreviewEdge = null
    }
    let edge = branchPreviewEdge
    while (edge) {
      const parent = graph.getCellById(edge.getSourceCellId())
      const anchor = edge.getPropByPath<{
        name: string
        args?: { ratio?: number }
      }>('source/anchor')
      const ratio = anchor?.name === 'ratio' ? anchor.args?.ratio : undefined
      if (
        !parent?.isEdge() ||
        parent === branchPreviewEdge ||
        segments.has(parent) ||
        typeof ratio !== 'number' ||
        !Number.isFinite(ratio)
      )
        break
      segments.set(parent, ratio)
      edge = parent
    }
    if (segments.size) outline.prepare()
    outline.updateBranchSegments(segments)
  }

  function updateBranchPreview(edge: Edge) {
    branchPreviewEdge = edge
    syncBranchSegments()
    syncOutline()
  }

  function clearBranchPreview(edge: Edge) {
    if (branchPreviewEdge !== edge) return
    branchPreviewEdge = null
    syncBranchSegments()
    syncOutline()
  }

  function boxMouseDownHandler({ cell }: EventArgs['box:mousedown']) {
    wheelBlocker.blockPageWheel()
    rubberbandCells = cell == null ? new Set() : null
    if (rubberbandCells) outline.prepare()
    syncOutline()
  }

  function boxMouseMoveHandler({ nodes, edges }: EventArgs['box:mousemove']) {
    if (!rubberbandCells) return
    rubberbandCells = new Set<Cell>([...nodes, ...edges])
    outlinedCells = rubberbandCells
    outline.update(outlinedCells)
  }

  function boxMouseUpHandler() {
    rubberbandCells = null
    syncOutline()
    wheelBlocker.releasePageWheel()
  }

  function selectionChangedHandler() {
    // 选区清空时，在同一次绘制前更新所有被取消的高亮。
    if (!rubberbandCells) syncOutline()
  }

  function viewRenderHandler({ view }: EventArgs['view:render']) {
    if (branchPreviewEdge && view.cell.isEdge()) syncBranchSegments()
    if (outlinedCells.has(view.cell)) {
      outline.prepare()
      outline.show(
        view,
        clickedEdgeOutline?.mode === 'tail' &&
          clickedEdgeOutline.edge === view.cell,
      )
    }
  }

  return {
    boxMouseDownHandler,
    boxMouseMoveHandler,
    boxMouseUpHandler,
    selectionChangedHandler,
    setClickedEdgeOutline,
    edgeTopologyChangedHandler,
    edgeSourceChangedHandler,
    viewRenderHandler,
    viewUnmountHandler({ view }: EventArgs['view:unmounted']) {
      outline.remove(view.cell)
      if (view.cell.isEdge()) {
        outline.removeBranchSegment(view.cell)
        if (
          branchPreviewEdge &&
          graph.getCellById(view.cell.id) !== view.cell
        ) {
          syncBranchSegments()
          syncOutline()
        }
      }
    },
    syncOutline,
    updateBranchPreview,
    clearBranchPreview,
    dispose() {
      outline.dispose()
      wheelBlocker.releasePageWheel()
    },
  }
}

function createSelectionHandlers(graph: Graph) {
  const outline = createOutlineHandlers(graph)
  return {
    selection: createCellSelectionHandlers(
      graph,
      outline.setClickedEdgeOutline,
    ),
    outline,
  }
}

export { createSelectionHandlers }
