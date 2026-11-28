import { Dom, EdgeView, Graph } from '@antv/x6'
import { getEdgeAppearanceAttrs } from '@/assets/x6Model'
import type { EdgeStyleData } from '@/assets/x6Model'
import type { Cell, EdgeProperties } from '@antv/x6'

/**
 * Chrome 不遵循 shape-rendering: crispEdges，画布缩放（如 120%）或平移后，
 * Edge 折线的设备像素坐标常落在 .25/.75 上，1px 描边会被抗锯齿成 2 行灰色，
 * 选中时 feMorphology 滤镜还会把它放大成"模糊 + 色偏"。
 * 这里把折线顶点吸附到设备像素中心（整数 + 0.5），1px 描边即可锐利渲染。
 *
 * 只改写 DOM 中的 d，不触碰 Model / 路由结果；X6 重绘后会重新吸附。
 */

const ONLY_LINE_SEGMENTS = /^[ML\d\s.,-]+$/
const NUMBER_PAIR = /(-?[\d.]+)[\s,]+(-?[\d.]+)/g

const cache = new WeakMap<SVGPathElement, { orig: string; snapped: string }>()

export const EDGE_OUTLINE_HIGHLIGHTER = 'link-edge-outline'
type EdgeOutline = {
  line: SVGPathElement
  path: SVGPathElement
  observer: MutationObserver
  ratio?: number
  danglingTail?: boolean
  sourcePath?: string
  drawnRatio?: number
}
const outlines = new WeakMap<EdgeView, EdgeOutline>()
type DanglingBranchPaths = {
  line: SVGPathElement
  connected: SVGPathElement
  dangling: SVGPathElement
  strokeOpacity: string
}
const danglingBranchPaths = new WeakMap<EdgeView, DanglingBranchPaths>()

function snap(value: number, scale: number, offset: number) {
  if (!scale) return value
  return (Math.floor(scale * value + offset) + 0.5 - offset) / scale
}

function round(value: number) {
  return Math.round(value * 1000) / 1000
}

function snapPath(path: SVGPathElement): boolean {
  const current = path.getAttribute('d')
  if (!current || !ONLY_LINE_SEGMENTS.test(current)) return true
  const ctm = path.getCTM()
  if (!ctm) return false
  // 带旋转/倾斜时无法对齐到像素网格
  if (ctm.b || ctm.c) return true

  let entry = cache.get(path)
  if (!entry || entry.snapped !== current) {
    entry = { orig: current, snapped: current }
  }
  const snapped = entry.orig.replace(NUMBER_PAIR, (_, x, y) => {
    const sx = round(snap(Number(x), ctm.a, ctm.e))
    const sy = round(snap(Number(y), ctm.d, ctm.f))
    return `${sx} ${sy}`
  })
  entry.snapped = snapped
  cache.set(path, entry)
  if (snapped !== current) path.setAttribute('d', snapped)
  return true
}

function syncOutlineMarker(
  view: EdgeView,
  path: SVGPathElement,
  attr: 'marker-start' | 'marker-end',
  reference: string | null,
) {
  const sourceId = reference?.match(/^url\(#([^)]+)\)$/)?.[1]
  if (!sourceId) {
    path.removeAttribute(attr)
    return
  }

  const id = `${sourceId}-link-outline`
  const url = `url(#${id})`
  if (path.getAttribute(attr) === url) return

  const svg = view.graph.view.svg
  if (!svg.getElementById(id)) {
    const marker = svg.getElementById(sourceId)
    if (!(marker instanceof SVGMarkerElement)) {
      path.removeAttribute(attr)
      return
    }

    const orient = marker.getAttribute('orient')
    const options: Parameters<Graph['defineMarker']>[0] = {
      id,
      refX: marker.refX.baseVal.value,
      refY: marker.refY.baseVal.value,
      markerUnits: marker.getAttribute('markerUnits') ?? 'userSpaceOnUse',
      markerOrient:
        orient === 'auto' || orient === 'auto-start-reverse'
          ? orient
          : marker.orientAngle.baseVal.value,
    }
    options.children = Array.from(marker.children, (child) => ({
      ...Object.fromEntries(
        Array.from(child.attributes)
          .filter(({ name }) => name !== 'id' && name !== 'style')
          .map(({ name, value }) => [name, value]),
      ),
      tagName: child.localName,
      class: 'link-outline-marker',
      fill: 'none',
      stroke: 'none',
      'stroke-width': 6,
      'stroke-linejoin': 'round',
      'vector-effect': 'non-scaling-stroke',
    }))
    view.graph.defineMarker(options)
  }
  path.setAttribute(attr, url)
}

function syncEdgeOutline(view: EdgeView, outline: EdgeOutline) {
  const { line, path, danglingTail } = outline
  if (!view.container.contains(line)) return true

  const ratio = danglingTail ? getDanglingBranchSplitRatio(view) : outline.ratio
  const isPartial = ratio != null && ratio < 1
  if (!isPartial) {
    const d = line.getAttribute('d') ?? ''
    if (path.getAttribute('d') !== d) path.setAttribute('d', d)
    outline.sourcePath = undefined
  } else {
    const sourcePath = view.getConnectionPathData()
    if (sourcePath !== outline.sourcePath || ratio !== outline.drawnRatio) {
      const segment = view.path?.divideAt(ratio, {
        segmentSubdivisions: view.getConnectionSubdivisions(),
      })?.[danglingTail ? 1 : 0]
      path.setAttribute('d', segment?.serialize() ?? '')
      outline.sourcePath = sourcePath
      outline.drawnRatio = ratio
    }
  }
  syncOutlineMarker(
    view,
    path,
    'marker-start',
    isPartial && danglingTail ? null : line.getAttribute('marker-start'),
  )
  syncOutlineMarker(
    view,
    path,
    'marker-end',
    !isPartial || danglingTail ? line.getAttribute('marker-end') : null,
  )
  return (
    !isPartial ||
    !ONLY_LINE_SEGMENTS.test(outline.sourcePath ?? '') ||
    snapPath(path)
  )
}

export function getDanglingBranchSplitRatio(view: EdgeView) {
  const edge = view.cell
  if (!edge.getSourceCellId() || edge.getTargetCellId()) return

  let ratio = 0
  for (const branch of view.graph.getOutgoingEdges(edge) ?? []) {
    if (!branch.getTargetCellId() || branch.getData()?.edgeInsertionPreview)
      continue
    const position = branch.getPropByPath<number>('source/anchor/args/ratio')
    if (typeof position === 'number' && Number.isFinite(position)) {
      ratio = Math.max(ratio, Math.min(position, 1))
    }
  }
  return ratio || undefined
}

export function getDanglingTailClickRatio(
  view: EdgeView,
  x: number,
  y: number,
) {
  const split = getDanglingBranchSplitRatio(view)
  if (split == null || split >= 1) return
  const position = view.getClosestPointRatio({ x, y })
  if (position != null && position > split) return split
}

function syncDanglingBranchPaths(view: EdgeView) {
  const line = view.findOne('line')
  const ratio = getDanglingBranchSplitRatio(view)
  const parts =
    ratio != null
      ? view.path?.divideAt(ratio, {
          segmentSubdivisions: view.getConnectionSubdivisions(),
        })
      : null
  let paths = danglingBranchPaths.get(view)
  if (paths && (!parts || line !== paths.line)) {
    paths.line.style.strokeOpacity = paths.strokeOpacity
    paths.connected.remove()
    paths.dangling.remove()
    danglingBranchPaths.delete(view)
    paths = undefined
  }
  if (!parts || !(line instanceof SVGPathElement)) return

  if (!paths) {
    paths = {
      line,
      connected: Dom.createSvgElement<SVGPathElement>('path'),
      dangling: Dom.createSvgElement<SVGPathElement>('path'),
      strokeOpacity: line.style.strokeOpacity,
    }
    danglingBranchPaths.set(view, paths)
    line.before(paths.connected, paths.dangling)
  }
  // 保留原线的整条 hit path 和端点箭头，另绘正式段与悬空段。
  line.style.strokeOpacity = '0'
  const connectedLine = getEdgeAppearanceAttrs(
    true,
    true,
    view.cell.getData<EdgeStyleData>()?.lineStyle,
  ).line
  const danglingLine = getEdgeAppearanceAttrs(true, false).line
  const segments = [
    [paths.connected, parts[0], connectedLine],
    [paths.dangling, parts[1], danglingLine],
  ] as const
  for (const [path, segment, style] of segments) {
    Dom.attr(path, {
      d: segment.serialize(),
      fill: 'none',
      stroke: style.stroke,
      'stroke-width': line.getAttribute('stroke-width'),
      'stroke-linejoin': line.getAttribute('stroke-linejoin'),
      'stroke-linecap': line.getAttribute('stroke-linecap'),
      'stroke-dasharray': style.strokeDasharray,
      'vector-effect': line.getAttribute('vector-effect'),
      visibility: line.getAttribute('visibility'),
      'aria-hidden': 'true',
      'pointer-events': 'none',
    })
  }
}

function snapEdgeView(view: EdgeView) {
  syncDanglingBranchPaths(view)
  const outline = outlines.get(view)
  const paths = view.container.querySelectorAll<SVGPathElement>(':scope > path')
  let pending = false
  paths.forEach((path) => {
    if (path === outline?.path) return
    if (!snapPath(path)) pending = true
  })
  if (outline && !syncEdgeOutline(view, outline)) pending = true
  return pending
}

Graph.registerHighlighter(
  EDGE_OUTLINE_HIGHLIGHTER,
  {
    highlight(view, magnet, { ratio, danglingTail }) {
      if (!view.isEdgeView() || !(magnet instanceof SVGPathElement)) return

      const path = Dom.createSvgElement<SVGPathElement>('path')
      Dom.attr(path, {
        class: 'link-outline-edge',
        fill: 'none',
        'aria-hidden': 'true',
        'pointer-events': 'none',
        // 用奇数像素描边与半像素中心对齐。
        'stroke-width': 7,
        'vector-effect': 'non-scaling-stroke',
      })
      const foreground = danglingBranchPaths.get(view)?.connected ?? magnet
      foreground.before(path)
      // 跟随 X6 实时写入的路径与箭头，直到取消高亮。
      const observer = new MutationObserver(() =>
        syncEdgeOutline(view, outline),
      )
      const outline = { line: magnet, path, ratio, danglingTail, observer }
      outlines.set(view, outline)
      observer.observe(magnet, {
        attributes: true,
        attributeFilter: ['d', 'marker-start', 'marker-end'],
      })
      if (!syncEdgeOutline(view, outline)) {
        requestAnimationFrame(() => {
          if (outlines.get(view) === outline) syncEdgeOutline(view, outline)
        })
      }
    },
    unhighlight(view, magnet) {
      if (!view.isEdgeView()) return
      const outline = outlines.get(view)
      if (outline?.line !== magnet) return
      outline.observer.disconnect()
      outline.path.remove()
      outlines.delete(view)
    },
  },
  true,
)

const edgeViewProto = EdgeView.prototype as unknown as Record<string, any>

if (!edgeViewProto._pixelSnapPatched) {
  const originalUpdate = edgeViewProto.update as (
    this: EdgeView,
    ...args: unknown[]
  ) => unknown
  edgeViewProto.update = function (this: EdgeView, ...args: unknown[]) {
    const result = originalUpdate.apply(this, args)
    // 首次渲染时容器可能还未挂到 DOM，getCTM 为空，下一帧再吸附。
    if (snapEdgeView(this)) {
      requestAnimationFrame(() => snapEdgeView(this))
    }
    return result
  }
  edgeViewProto._pixelSnapPatched = true
}

/** 缩放/平移会改变设备像素对齐，需要对现有 Edge 重新吸附。 */
export function registerEdgePixelSnap(graph: Graph) {
  let frame = 0
  const snapAll = () => {
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      graph.getEdges().forEach((edge) => {
        const view = graph.findViewByCell(edge) as EdgeView | null
        if (view) snapEdgeView(view)
      })
    })
  }
  const syncBranchParent = ({
    cell,
    previous,
  }: {
    cell: Cell
    previous?: EdgeProperties['source']
  }) => {
    if (!cell.isEdge()) return
    const former = typeof previous === 'string' ? previous : previous?.cell
    for (const id of new Set([former, cell.getSourceCellId()])) {
      if (!id) continue
      const parent = graph.getCellById(id)
      if (!parent?.isEdge() || parent.getTargetCellId()) continue
      const view = graph.findViewByCell(parent)
      if (view?.isEdgeView()) snapEdgeView(view)
    }
  }
  const syncDanglingStyle = ({ cell }: { cell: Cell }) => {
    if (!cell.isEdge() || cell.getTargetCellId()) return
    const view = graph.findViewByCell(cell)
    if (view?.isEdgeView()) snapEdgeView(view)
  }
  graph.on('cell:added', syncBranchParent)
  graph.on('cell:removed', syncBranchParent)
  graph.on('cell:change:source', syncBranchParent)
  graph.on('cell:change:target', syncBranchParent)
  graph.on('cell:change:data', syncDanglingStyle)
  graph.on('scale', snapAll)
  graph.on('translate', snapAll)
  snapAll()
  return () => {
    graph.off('cell:added', syncBranchParent)
    graph.off('cell:removed', syncBranchParent)
    graph.off('cell:change:source', syncBranchParent)
    graph.off('cell:change:target', syncBranchParent)
    graph.off('cell:change:data', syncDanglingStyle)
    graph.off('scale', snapAll)
    graph.off('translate', snapAll)
    if (frame) cancelAnimationFrame(frame)
  }
}
