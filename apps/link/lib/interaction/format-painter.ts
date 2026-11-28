import { applyCellFormat } from './cell-format'
import type { CellFormat } from './cell-format'
import type { Graph } from '@antv/x6'

const TARGET_ATTRIBUTE = 'data-format-painter-target'

function listenForFormatPainter(
  graph: Graph,
  format: CellFormat,
  onCancel: () => void,
) {
  const paper = graph.container.closest<HTMLElement>('.paper-container')
  if (!paper) return
  const controller = new AbortController()
  const options = { capture: true, signal: controller.signal }

  let activePointer: { id: number; x: number; y: number } | undefined

  function findTarget(event: Event) {
    const { target } = event
    if (!(target instanceof Element) || !graph.container.contains(target))
      return
    const cell = graph.findViewByElem(target)?.cell
    return cell?.isNode() || cell?.isEdge() ? cell : undefined
  }

  function blockCanvasGesture(event: Event) {
    event.preventDefault()
    event.stopPropagation()
  }

  function onPointerDown(event: PointerEvent) {
    if (
      !event.isPrimary ||
      (event.pointerType === 'mouse' && event.button !== 0)
    )
      return
    activePointer = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    }
  }

  function clearActivePointer(event: PointerEvent) {
    if (activePointer?.id === event.pointerId) activePointer = undefined
  }

  function paintTarget(event: PointerEvent) {
    if (
      !event.isPrimary ||
      (event.pointerType === 'mouse' && event.button !== 0)
    )
      return
    const current = activePointer
    clearActivePointer(event)
    if (
      current?.id === event.pointerId &&
      Math.hypot(event.clientX - current.x, event.clientY - current.y) > 8
    ) {
      return
    }
    blockCanvasGesture(event)
    const target = findTarget(event)
    if (target) applyCellFormat(target, format)
  }

  // 先于 X6 的拖拽、连线与右键菜单处理本次画布操作。
  paper.addEventListener('pointerdown', onPointerDown, options)
  paper.addEventListener('pointerup', paintTarget, options)
  paper.addEventListener('pointercancel', clearActivePointer, options)
  paper.addEventListener('mousedown', blockCanvasGesture, options)
  paper.addEventListener('touchstart', blockCanvasGesture, options)
  paper.addEventListener('dblclick', blockCanvasGesture, options)
  paper.addEventListener('click', blockCanvasGesture, options)
  paper.addEventListener(
    'pointerover',
    (event) => {
      paper.toggleAttribute(TARGET_ATTRIBUTE, findTarget(event) !== undefined)
    },
    options,
  )
  paper.addEventListener(
    'pointerleave',
    () => paper.removeAttribute(TARGET_ATTRIBUTE),
    { signal: controller.signal },
  )
  window.addEventListener(
    'contextmenu',
    (event) => {
      if (paper.closest('[inert]')) return
      blockCanvasGesture(event)
      onCancel()
    },
    options,
  )

  return () => {
    controller.abort()
    paper.removeAttribute(TARGET_ATTRIBUTE)
  }
}

export { listenForFormatPainter }
