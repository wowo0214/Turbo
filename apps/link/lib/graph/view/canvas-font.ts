import {
  readLabelFont,
  getLabelFontTarget,
} from '@/lib/interaction/cell-format'
import { useConfigStore } from '@/store/configStore'
import type { LabelFont } from '@/lib/schemas/link-theme'
import type { EventArgs, Graph, Node, NodeView } from '@antv/x6'

const canvasThemeAttribute = 'data-link-canvas-font-theme'

function applyLabelFont(element: HTMLElement | SVGElement, font: LabelFont) {
  element.setAttribute('data-link-themed-label', '')
  element.style.fontFamily = font.fontFamily
  element.style.fontSize = `${font.fontSize}px`
  element.style.fontWeight = font.fontWeight
  element.style.fontStyle = font.fontStyle
}

function syncCanvasNodeLabelFont(view: NodeView) {
  if (
    !view.graph.container.hasAttribute(canvasThemeAttribute) ||
    !getLabelFontTarget(view.cell)
  ) {
    return
  }
  const label = view.findOne('label')
  if (label instanceof HTMLElement || label instanceof SVGElement) {
    applyLabelFont(label, readLabelFont(view.cell))
  }
}

function registerCanvasFontTheme(graph: Graph) {
  graph.container.setAttribute(canvasThemeAttribute, '')
  function syncNode(node: Node) {
    const view = graph.findViewByCell(node)
    if (view?.isNodeView()) syncCanvasNodeLabelFont(view)
  }
  function syncOverrides({
    node,
    current,
    previous,
  }: EventArgs['node:change:data']) {
    if (current?.labelFontOverrides !== previous?.labelFontOverrides)
      syncNode(node)
  }
  graph.on('node:change:data', syncOverrides)
  const unsubscribe = useConfigStore.subscribe(
    (state) => state.canvasFonts,
    () => graph.getNodes().forEach(syncNode),
  )
  return () => {
    unsubscribe()
    graph.off('node:change:data', syncOverrides)
    graph.container.removeAttribute(canvasThemeAttribute)
  }
}

export { applyLabelFont, registerCanvasFontTheme, syncCanvasNodeLabelFont }
