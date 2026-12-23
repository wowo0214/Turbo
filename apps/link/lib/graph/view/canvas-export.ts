import { captureEdgeLabelsForExport } from '@/plugin/EdgeEditTool'
import type { Graph } from '@antv/x6'
import type { ExportToSVGOptions } from '@antv/x6/lib/plugin/export/type'

const LABEL_SELECTOR = '[data-link-themed-label], .link-module-label'
const LABEL_FRAME_SELECTOR = '.link-module-label-frame'
const SVG_STYLE_SELECTOR = `${LABEL_SELECTOR}, ${LABEL_FRAME_SELECTOR}`
const TEXT_BOUNDS_SELECTOR = `${LABEL_SELECTOR}, [data-link-edge-label-index], .x6-graph-svg-stage text`
const EXPORT_PADDING = 30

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
  let bounds = graph.getContentArea()
  for (const el of graph.container.querySelectorAll(TEXT_BOUNDS_SELECTOR)) {
    if (!el.textContent?.trim()) continue
    if (getComputedStyle(el).visibility === 'hidden') continue
    const { left: x, top: y, width, height } = el.getBoundingClientRect()
    if (width <= 0 || height <= 0) continue
    const rect = graph.clientToLocal({ x, y, width, height })
    bounds = bounds.width > 0 || bounds.height > 0 ? bounds.union(rect) : rect
  }
  return bounds.inflate(EXPORT_PADDING)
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
      // X6 Export 仅清除 stage 的 transform，缩放/平移实际作用在 viewport 上。
      svg.querySelector('.x6-graph-svg-viewport')?.removeAttribute('transform')
      applyLabelStyles(svg)
      applyEdgeLabels(svg)
    },
  }
}
