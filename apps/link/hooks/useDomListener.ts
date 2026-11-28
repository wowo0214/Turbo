import { createMouseGestureHandlers } from '@/lib/interaction/mouse-gestures'
import type { Graph } from '@antv/x6'

function registerEdgeToolHover(
  graph: Graph,
  {
    mouseover,
    mouseout,
  }: {
    mouseover: (event: MouseEvent) => void
    mouseout: (event: MouseEvent) => void
  },
) {
  graph.container.addEventListener('mouseover', mouseover)
  graph.container.addEventListener('mouseout', mouseout)
  return () => {
    graph.container.removeEventListener('mouseover', mouseover)
    graph.container.removeEventListener('mouseout', mouseout)
  }
}

/** 将原生鼠标手势注册绑定到 React 生命周期。 */
function registerDomListener(
  graph: Graph,
  onGraphMouseMove: (e: MouseEvent) => void,
) {
  const container = graph.container
  const gestures = createMouseGestureHandlers(graph)
  container.addEventListener('mousemove', onGraphMouseMove)
  container.addEventListener('mousedown', gestures.onMouseDown, true)
  document.addEventListener('mousemove', gestures.onMouseMove, true)
  window.addEventListener('mouseup', gestures.onMouseUp, true)
  window.addEventListener('blur', gestures.cancelGesture)
  window.addEventListener('pointercancel', gestures.onPointerCancel, true)
  container.addEventListener('contextmenu', gestures.onContextMenu, true)

  return {
    handleEdgeBranchMouseDown: gestures.handleEdgeBranchMouseDown,
    dispose() {
      gestures.restoreGraphViewGuard()
      container.removeEventListener('mousemove', onGraphMouseMove)
      container.removeEventListener('mousedown', gestures.onMouseDown, true)
      document.removeEventListener('mousemove', gestures.onMouseMove, true)
      window.removeEventListener('mouseup', gestures.onMouseUp, true)
      window.removeEventListener('blur', gestures.cancelGesture)
      window.removeEventListener(
        'pointercancel',
        gestures.onPointerCancel,
        true,
      )
      container.removeEventListener('contextmenu', gestures.onContextMenu, true)
      gestures.dispose()
    },
  }
}

export { registerDomListener, registerEdgeToolHover }
