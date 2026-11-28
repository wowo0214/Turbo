import { startTouchRubberband } from '@/plugin/X6patch'
import type { Cell, Graph } from '@antv/x6'

const TAP_DISTANCE = 8
const LONG_PRESS_MS = 500
const NATIVE_TOUCH_MENU_TIMEOUT_MS = 750
const INTERACTIVE_SELECTOR =
  'button, input, textarea, select, a, [contenteditable]'
const HANDLE_SELECTOR =
  '.x6-port, .x6-cell-tools, .x6-widget-transform, .x6-widget-selection-box, .x6-widget-selection-inner, [data-mask="subsystem"]'
const TOUCH_CONTEXT_MENU_EVENT = 'canvas:touch-contextmenu'

type TouchContextMenuEvent = { event: PointerEvent; cell?: Cell }

declare module '@antv/x6/lib/graph/events' {
  interface EventArgs {
    [TOUCH_CONTEXT_MENU_EVENT]: TouchContextMenuEvent
  }
}

function isNear(start: MouseEvent, end: MouseEvent) {
  return (
    Math.hypot(end.clientX - start.clientX, end.clientY - start.clientY) <=
    TAP_DISTANCE
  )
}

function listenForCanvasTaps(
  graph: Graph,
  onTap: (event: PointerEvent, cell?: Cell) => void,
  getTouchMenuGraphId: () => string | undefined,
) {
  const container = graph.container
  let press:
    | {
        start: PointerEvent
        touchMenu?: { graphId: string; cell?: Cell }
        rubberband?: ReturnType<typeof startTouchRubberband>
      }
    | undefined
  let recentTouch: { start: PointerEvent; expiresAt: number } | undefined
  let openTimer: number | undefined

  function cancelPendingOpen() {
    if (openTimer !== undefined) window.clearTimeout(openTimer)
    openTimer = undefined
  }

  function cancelPress() {
    const rubberband = press?.rubberband
    press = undefined
    rubberband?.cancel()
  }

  function isActiveGraph(graphId: string) {
    return graphId === getTouchMenuGraphId() && !container.closest('[inert]')
  }

  function onPointerDown(event: PointerEvent) {
    cancelPress()
    cancelPendingOpen()
    if (event.pointerType !== 'touch') recentTouch = undefined
    if (!event.isPrimary || event.button !== 0) return
    const { target } = event
    if (
      !(target instanceof Element) ||
      !container.contains(target) ||
      container.closest('[inert]')
    )
      return
    if (target.closest(INTERACTIVE_SELECTOR)) return

    press = { start: event }
    if (event.pointerType === 'touch') {
      // X6 已处理 TouchEvent，阻止同一次触摸再次触发它的鼠标监听器。
      event.preventDefault()
      recentTouch = { start: event, expiresAt: Infinity }
      const graphId = getTouchMenuGraphId()
      if (graphId !== undefined && !target.closest(HANDLE_SELECTOR)) {
        press.touchMenu = { graphId, cell: graph.findViewByElem(target)?.cell }
      }
    }
  }

  function onPointerMove(event: PointerEvent) {
    const current = press
    if (current?.start.pointerId !== event.pointerId) return
    if (current.rubberband) {
      if (current.touchMenu && isActiveGraph(current.touchMenu.graphId)) {
        current.rubberband.move(event)
      } else {
        cancelPress()
      }
      return
    }
    if (isNear(current.start, event)) return

    const touchMenu = current.touchMenu
    if (
      touchMenu &&
      !touchMenu.cell &&
      event.timeStamp - current.start.timeStamp >= LONG_PRESS_MS &&
      isActiveGraph(touchMenu.graphId)
    ) {
      const rubberband = startTouchRubberband(graph, current.start)
      if (rubberband) {
        current.rubberband = rubberband
        rubberband.move(event)
        return
      }
    }
    press = undefined
  }

  function finishTouch(event: PointerEvent) {
    if (recentTouch?.start.pointerId === event.pointerId) {
      recentTouch.expiresAt = performance.now() + NATIVE_TOUCH_MENU_TIMEOUT_MS
    }
  }

  function onPointerUp(event: PointerEvent) {
    finishTouch(event)
    const current = press
    if (current?.start.pointerId !== event.pointerId) return
    press = undefined
    if (current.rubberband) {
      if (current.touchMenu && isActiveGraph(current.touchMenu.graphId)) {
        current.rubberband.finish(event)
      } else {
        current.rubberband.cancel()
      }
      return
    }
    const target = document.elementFromPoint(event.clientX, event.clientY)
    if (!target || !container.contains(target) || !isNear(current.start, event))
      return
    const cell = graph.findViewByElem(target)?.cell
    const touchMenu = current.touchMenu
    if (
      touchMenu &&
      event.timeStamp - current.start.timeStamp >= LONG_PRESS_MS
    ) {
      if (
        touchMenu.cell !== cell ||
        target.closest(`${INTERACTIVE_SELECTOR}, ${HANDLE_SELECTOR}`)
      )
        return
      // 等 X6 处理完 touchend 及它产生的 click，再打开菜单。
      openTimer = window.setTimeout(() => {
        openTimer = undefined
        if (
          isActiveGraph(touchMenu.graphId) &&
          (!cell || graph.getCellById(cell.id) === cell)
        ) {
          void graph.trigger(TOUCH_CONTEXT_MENU_EVENT, { event, cell })
        }
      }, 0)
      return
    }
    onTap(event, cell)
  }

  function onPointerCancel(event: PointerEvent) {
    finishTouch(event)
    if (press?.start.pointerId === event.pointerId) cancelPress()
  }

  function cancel() {
    cancelPress()
    recentTouch = undefined
    cancelPendingOpen()
  }

  function onContextMenu(event: MouseEvent) {
    if (
      !(event.target instanceof Element) ||
      event.target.closest(INTERACTIVE_SELECTOR)
    )
      return

    const pointerType = 'pointerType' in event ? event.pointerType : undefined
    // Safari 可能用普通 MouseEvent 派发触摸菜单。
    const fromRecentTouch =
      !pointerType &&
      recentTouch &&
      performance.now() <= recentTouch.expiresAt &&
      (event.target === recentTouch.start.target ||
        isNear(recentTouch.start, event))
    if (pointerType !== 'touch' && !fromRecentTouch) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  document.addEventListener('pointerdown', onPointerDown, true)
  document.addEventListener('pointermove', onPointerMove, true)
  document.addEventListener('pointerup', onPointerUp, true)
  document.addEventListener('pointercancel', onPointerCancel, true)
  window.addEventListener('blur', cancel)
  container.addEventListener('contextmenu', onContextMenu, true)
  return {
    cancel,
    dispose() {
      cancel()
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('pointermove', onPointerMove, true)
      document.removeEventListener('pointerup', onPointerUp, true)
      document.removeEventListener('pointercancel', onPointerCancel, true)
      window.removeEventListener('blur', cancel)
      container.removeEventListener('contextmenu', onContextMenu, true)
    },
  }
}

export { listenForCanvasTaps, TOUCH_CONTEXT_MENU_EVENT }
export type { TouchContextMenuEvent }
