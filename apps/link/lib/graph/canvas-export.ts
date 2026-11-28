import { captureEdgeLabelsForExport } from '@/plugin/EdgeEditTool'
import type { Graph } from '@antv/x6'
import type { ExportToSVGOptions } from '@antv/x6/lib/plugin/export/type'

const LABEL_SELECTOR = '[data-link-themed-label], .link-module-label'
const LABEL_FRAME_SELECTOR = '.link-module-label-frame'
const SVG_STYLE_SELECTOR = `${LABEL_SELECTOR}, ${LABEL_FRAME_SELECTOR}`

const FONT_STYLES = [
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'line-height',
]

const MODULE_LABEL_STYLES = [
  ...FONT_STYLES,
  'box-sizing',
  'color',
  'width',
  'padding',
  'text-align',
  'transform',
  'white-space',
]

function getExportViewBox(graph: Graph) {
  let bounds = graph.graphToLocal(graph.getContentBBox())
  for (const label of graph.container.querySelectorAll(LABEL_SELECTOR)) {
    const { left: x, top: y, width, height } = label.getBoundingClientRect()
    if (width > 0 && height > 0) {
      bounds = bounds.union(graph.clientToLocal({ x, y, width, height }))
    }
  }
  return bounds.inflate(30)
}

function captureLabelStyles(svg: SVGSVGElement) {
  const captured = Array.from(
    svg.querySelectorAll(SVG_STYLE_SELECTOR),
    (el) => {
      const computed = getComputedStyle(el)
      const properties = el.matches(LABEL_FRAME_SELECTOR)
        ? ['overflow']
        : el.matches('.link-module-label')
          ? MODULE_LABEL_STYLES
          : FONT_STYLES
      return properties.map((name) => [name, computed.getPropertyValue(name)])
    },
  )
  return (clone: SVGSVGElement) => {
    const labels = clone.querySelectorAll<HTMLElement | SVGElement>(
      SVG_STYLE_SELECTOR,
    )
    labels.forEach((el, index) => {
      for (const [name, value] of captured[index])
        el.style.setProperty(name, value)
    })
  }
}

export async function prepareCanvasExport(
  graph: Graph,
): Promise<ExportToSVGOptions | undefined> {
  await document.fonts.ready
  if (graph.disposed) return

  const applyLabelStyles = captureLabelStyles(graph.view.svg)
  const applyEdgeLabels = captureEdgeLabelsForExport(graph)
  return {
    viewBox: getExportViewBox(graph),
    copyStyles: false,
    beforeSerialize(svg) {
      applyLabelStyles(svg)
      applyEdgeLabels(svg)
    },
  }
}
