import {
  COMPILE_MODEL_EVENT,
  GRAPH_GRID,
  SAVE_MODEL_EVENT,
} from '@/assets/constant'
import { createCommonService } from '@/lib/common'
import { removeCellsWithSubGraphHistory } from '@/lib/graph/cell-removal'
import {
  copySelection,
  cutSelection,
  pasteAndSelect,
} from '@/lib/graph/clipboard'
import { isComposingKey } from '@/lib/interaction/input-events'
import { createInteractiveService } from '@/lib/interaction/interactive'
import {
  createKeyboardMoveHandler,
  finishKeyboardMove,
} from '@/lib/interaction/keyboard-move'
import { useBottomPanelStore } from '@/store/bottomPanelStore'
import { isSelectionByKey, setIsSelectionByKey } from '@/store/flags'
import type { EventArgs, Graph, Node, Scroller } from '@antv/x6'

const interactiveService = createInteractiveService()
const commonService = createCommonService()

// ── 方向键辅助（纯函数） ──────────────────────────────────────────────────────

type ArrowDirection = 'up' | 'down' | 'left' | 'right'

const ARROW_DIRECTIONS = new Map<string, ArrowDirection>([
  ['ArrowLeft', 'left'],
  ['ArrowRight', 'right'],
  ['ArrowUp', 'up'],
  ['ArrowDown', 'down'],
])
const MOVE_STEP: Record<ArrowDirection, { dx: number; dy: number }> = {
  up: { dx: 0, dy: -GRAPH_GRID },
  down: { dx: 0, dy: GRAPH_GRID },
  left: { dx: -GRAPH_GRID, dy: 0 },
  right: { dx: GRAPH_GRID, dy: 0 },
}

/**
 * @description 检查当前焦点是否在可编辑元素上，若是则应跳过快捷键处理
 */
function isKeyboardControl(target: EventTarget | null) {
  return (
    target instanceof Element &&
    ((target instanceof HTMLElement && target.isContentEditable) ||
      target.closest(
        'input, textarea, select, button, a[href], dialog, [role="dialog"], [role="combobox"], [role="menuitem"], [role="textbox"]',
      ) !== null)
  )
}

function findNeighbor(graph: Graph, current: Node, direction: ArrowDirection) {
  const center = current.getBBox().getCenter()
  const candidates = graph.getNodes().filter((node) => {
    if (node === current) return false
    const candidateCenter = node.getBBox().getCenter()
    const dx = candidateCenter.x - center.x
    const dy = candidateCenter.y - center.y
    if (direction === 'left') return dx < 0
    if (direction === 'right') return dx > 0
    if (direction === 'up') return dy < 0
    return dy > 0
  })
  if (!candidates.length) return null

  return candidates.reduce((nearest, node) => {
    const nodeCenter = node.getBBox().getCenter()
    const nearestCenter = nearest.getBBox().getCenter()
    return Math.hypot(nodeCenter.x - center.x, nodeCenter.y - center.y) <
      Math.hypot(nearestCenter.x - center.x, nearestCenter.y - center.y)
      ? node
      : nearest
  })
}

function createMoveHandler(graph: Graph) {
  const keyboardMove = createKeyboardMoveHandler(graph)
  let selectingByKey = false

  function move(direction: ArrowDirection) {
    const nodes = graph.getNodes()
    if (!nodes.length) return

    const selectedNodes = graph
      .getSelectedCells()
      .filter((cell) => cell.isNode())
    const selectedEdges = graph
      .getSelectedCells()
      .filter((cell) => cell.isEdge())
    if (selectedNodes.length > 0 && !isSelectionByKey) {
      keyboardMove.move(selectedNodes, MOVE_STEP[direction])
    } else if (!selectedEdges.length) {
      const current = (isSelectionByKey && selectedNodes[0]) || nodes[0]
      current.removeTool('boundary', { undo: false })
      const neighbor = findNeighbor(graph, current, direction) ?? current
      setIsSelectionByKey(true)
      selectingByKey = true
      try {
        graph.resetSelection([neighbor])
      } finally {
        selectingByKey = false
      }
      interactiveService.addBoundaryTool(neighbor)
      graph.getPlugin<Scroller>('scroller')?.scrollToCell(neighbor)
    }
  }

  return {
    move,
    isSelectingByKey: () => selectingByKey,
    dispose: keyboardMove.dispose,
  }
}

function zoomToFit(graph: Graph) {
  interactiveService.zoomToFitWithVirtual(graph, {
    scaleGrid: 0.05,
    padding: 20,
  })
}

// ── Space 键闭包 ────────────────────────────────────────────────────────────

function isSpaceKey(event: KeyboardEvent) {
  return event.key === ' ' || event.code === 'Space'
}

function panViewport(scroller: Scroller | null, direction: ArrowDirection) {
  if (!scroller) return
  const position = scroller.getScrollbarPosition()
  scroller.setScrollbarPosition(
    position.left + MOVE_STEP[direction].dx * 5,
    position.top + MOVE_STEP[direction].dy * 5,
  )
}

function focusCanvas(graph: Graph) {
  const target =
    graph.getPlugin<Scroller>('scroller')?.container ?? graph.container
  target.focus({ preventScroll: true })
}

// ── 快捷键注册 ──────────────────────────────────────────────────────────────

/**
 * 注册画布的原生键盘快捷键。
 * Graph 实例由调用方显式传入，避免键盘服务反向依赖 graphStore。
 */
function registerKeyboard(graph: Graph) {
  const scroller = graph.getPlugin<Scroller>('scroller')
  const target = scroller?.container ?? graph.container
  const primaryModifierKey = commonService.getPrimaryModifierKey()
  const movement = createMoveHandler(graph)
  const abort = new AbortController()
  const { signal } = abort
  const previousTabIndex = target.getAttribute('tabindex')
  let heldSpace: { comboUsed: boolean; physical: boolean } | undefined

  function finishMove() {
    finishKeyboardMove(graph)
  }

  function runKeyAction(
    event: KeyboardEvent,
    action: (() => void) | undefined,
  ) {
    if (!action) return
    event.preventDefault()
    if (event.repeat) return
    finishMove()
    action()
  }

  function removeSelection() {
    const cells = graph.getSelectedCells()
    if (!cells.length) return
    removeCellsWithSubGraphHistory(graph, cells)
    graph.resetSelection([])
  }

  function selectAll() {
    const cells = graph.getCells()
    if (cells.length) graph.resetSelection(cells)
  }

  function zoomToSelection() {
    const bounds = graph.getCellsBBox(graph.getSelectedCells())
    if (bounds) graph.zoomToRect(bounds, { padding: 20 })
  }

  const redo = () => graph.redo()
  const primaryActions = new Map<string, () => void>([
    ['s', () => graph.trigger(SAVE_MODEL_EVENT)],
    ['b', () => graph.trigger(COMPILE_MODEL_EVENT)],
    ['c', () => copySelection(graph)],
    ['v', () => pasteAndSelect(graph)],
    ['x', () => cutSelection(graph)],
    ['a', selectAll],
    ['z', () => graph.undo()],
  ])
  if (primaryModifierKey === 'ctrlKey') primaryActions.set('y', redo)

  const spaceActions = new Map<string, () => void>([
    ['0', () => graph.zoomTo(1)],
    ['g', () => zoomToFit(graph)],
    ['f', zoomToSelection],
  ])

  function onKeyDown(event: KeyboardEvent) {
    if (
      event.defaultPrevented ||
      isComposingKey(event) ||
      event.altKey ||
      isKeyboardControl(event.target)
    ) {
      return
    }

    const key = event.key.toLowerCase()
    if (event.ctrlKey || event.metaKey) {
      if (!event[primaryModifierKey] || (event.ctrlKey && event.metaKey)) return
      const action = event.shiftKey
        ? key === 'z'
          ? redo
          : undefined
        : primaryActions.get(key)
      runKeyAction(event, action)
      return
    }
    if (event.shiftKey && key !== '+') return

    if (isSpaceKey(event)) {
      event.preventDefault()
      if (!event.repeat)
        heldSpace ??= { comboUsed: false, physical: event.isTrusted }
      return
    }

    // 方向键合并：Space 按住时走 pan，否则走 move。
    const direction = ARROW_DIRECTIONS.get(event.key)
    if (direction) {
      event.preventDefault()
      if (heldSpace) {
        heldSpace.comboUsed = true
        panViewport(scroller ?? null, direction)
      } else {
        movement.move(direction)
      }
      return
    }

    if (key === 'delete' || key === 'backspace') {
      runKeyAction(event, removeSelection)
      return
    }
    if (!heldSpace) return

    if (key === '=' || key === '+' || key === '-') {
      heldSpace.comboUsed = true
      event.preventDefault()
      graph.zoom(key === '-' ? -0.1 : 0.1)
      return
    }

    const action = spaceActions.get(key)
    if (action) {
      heldSpace.comboUsed = true
      runKeyAction(event, action)
    }
  }

  function cancelSpace() {
    heldSpace = undefined
  }

  function onFind(event: KeyboardEvent) {
    if (
      event.defaultPrevented ||
      isComposingKey(event) ||
      !event[primaryModifierKey] ||
      event.altKey ||
      event.shiftKey ||
      event.key.toLowerCase() !== 'f' ||
      target.closest('[inert]')
    )
      return

    runKeyAction(event, () =>
      useBottomPanelStore.getState().togglePanel('search'),
    )
  }

  function onKeyUp(event: KeyboardEvent) {
    if (
      !heldSpace ||
      !isSpaceKey(event) ||
      heldSpace.physical !== event.isTrusted
    )
      return
    const shouldFit = !heldSpace.comboUsed
    cancelSpace()
    if (
      event.defaultPrevented ||
      isComposingKey(event) ||
      !(event.target instanceof Element) ||
      !target.contains(event.target) ||
      isKeyboardControl(event.target)
    ) {
      return
    }
    event.preventDefault()
    if (shouldFit) zoomToFit(graph)
  }

  function onFocusOut(event: FocusEvent) {
    const next = event.relatedTarget
    if (
      !(next instanceof Element) ||
      !target.contains(next) ||
      isKeyboardControl(next)
    ) {
      finishMove()
      if (heldSpace?.physical) cancelSpace()
    }
  }

  function onCanvasMouseUp({
    e,
  }: EventArgs['cell:mouseup'] | EventArgs['blank:mouseup']) {
    if (!isKeyboardControl(e.target)) focusCanvas(graph)
  }

  function onSelectionChanged({ removed }: EventArgs['selection:changed']) {
    if (movement.isSelectingByKey() || !isSelectionByKey) return
    setIsSelectionByKey(false)
    for (const cell of removed) {
      cell.removeTool('boundary', { undo: false })
    }
    for (const cell of graph.getSelectedCells()) {
      cell.removeTool('boundary', { undo: false })
    }
  }

  graph.use({
    name: 'link-keyboard',
    init() {
      target.tabIndex = -1
      target.addEventListener('keydown', onKeyDown, { signal })
      target.addEventListener('focusout', onFocusOut, { signal })
      window.addEventListener('keyup', onKeyUp, { capture: true, signal })
      window.addEventListener('pointerdown', finishMove, {
        capture: true,
        signal,
      })
      window.addEventListener('blur', finishMove, { signal })
      window.addEventListener('blur', cancelSpace, { signal })
      document.addEventListener('keydown', onFind, { signal })
      document.addEventListener('visibilitychange', cancelSpace, { signal })
      graph.on('cell:mouseup', onCanvasMouseUp)
      graph.on('blank:mouseup', onCanvasMouseUp)
      graph.on('selection:changed', onSelectionChanged)
    },
    dispose() {
      abort.abort()
      cancelSpace()
      movement.dispose()
      if (previousTabIndex === null) target.removeAttribute('tabindex')
      else target.setAttribute('tabindex', previousTabIndex)
      graph.off('cell:mouseup', onCanvasMouseUp)
      graph.off('blank:mouseup', onCanvasMouseUp)
      graph.off('selection:changed', onSelectionChanged)
    },
  })
}

export { focusCanvas, registerKeyboard }
