import { beginManualEdgeEdit, finishManualEdgeEdit } from 'libavoid-js/x6'
import { PORT_STUB_SIZE, RED } from '@/assets/constant'
import { createCommonService } from '@/lib/services/commonService'
import {
  isPortStub,
  moveVertexPairSegment,
  simplifyEdgeVertices,
} from '@/plugin/m2pVerticesTool'
import { finishInterruptedEdgeMouseDrag } from '@/plugin/X6patch'
import type { Edge, EdgeView, EventArgs, Graph, Scroller } from '@antv/x6'

const commonService = createCommonService()

// ── 直接拖动 Edge 中段 ────────────────────────────────────────────────────
export function openPinDragPaper(graph: Graph) {
  const scroller = graph.getPlugin<Scroller>('scroller')
  let press:
    | {
        view: EdgeView
        event: EventArgs['edge:mousedown']['e']
        panning: boolean | undefined
      }
    | undefined
  let drag:
    | {
        edge: Edge
        vertices: { x: number; y: number }[]
        firstIndex: number
        axis: 'x' | 'y'
        start: { x: number; y: number }
        sourceStub: boolean
        targetStub: boolean
        moved: boolean
      }
    | undefined

  function edgeMouseDown({ edge, e }: EventArgs['edge:mousedown']) {
    if (e.button !== 0 || e[commonService.getPrimaryModifierKey()]) return
    if (edge.getAttrs()?.line?.stroke === RED) return
    const view = graph.findViewByCell(edge) as EdgeView | undefined
    if (!view) return
    // 即使落在两端保护区或短线段，也不把线身拖动转成画布平移。
    press = { view, event: e, panning: scroller?.isPannable() }
    scroller?.togglePanning(false)
    const vertices = edge.getVertices().map(({ x, y }) => ({ x, y }))
    if (vertices.length < 2) return

    const points = [view.sourcePoint, ...vertices, view.targetPoint]
    const pointer = graph.clientToLocal(e.clientX, e.clientY)
    let length = 0
    let hit:
      | {
          segment: number
          along: number
          distanceSquared: number
          axis: 'x' | 'y'
        }
      | undefined
    for (let segment = 0; segment < points.length - 1; segment += 1) {
      const a = points[segment]
      const b = points[segment + 1]
      const dx = b.x - a.x
      const dy = b.y - a.y
      const segmentLengthSquared = dx * dx + dy * dy
      if (segmentLengthSquared < 0.01) continue
      const segmentLength = Math.sqrt(segmentLengthSquared)
      const ratio = Math.max(
        0,
        Math.min(
          1,
          ((pointer.x - a.x) * dx + (pointer.y - a.y) * dy) /
            segmentLengthSquared,
        ),
      )
      const nearestX = a.x + ratio * dx
      const nearestY = a.y + ratio * dy
      const distanceSquared =
        (pointer.x - nearestX) ** 2 + (pointer.y - nearestY) ** 2
      const axis = Math.abs(dx) < 0.5 ? 'x' : Math.abs(dy) < 0.5 ? 'y' : null
      if (axis && (!hit || distanceSquared < hit.distanceSquared)) {
        hit = {
          segment,
          along: length + ratio * segmentLength,
          distanceSquared,
          axis,
        }
      }
      length += segmentLength
    }

    const scale = graph.zoom()
    const guardedLength = PORT_STUB_SIZE + 5 / scale
    const hitRadius = 12 / scale
    if (
      !hit ||
      length <= guardedLength * 2 ||
      hit.along <= guardedLength ||
      hit.along >= length - guardedLength ||
      hit.distanceSquared > hitRadius * hitRadius ||
      hit.segment < 1 ||
      hit.segment >= points.length - 2
    ) {
      return
    }

    drag = {
      edge,
      vertices,
      firstIndex: hit.segment - 1,
      axis: hit.axis,
      start: graph.snapToGrid(e.clientX, e.clientY),
      sourceStub: isPortStub(edge, 'source', vertices[0]),
      targetStub: isPortStub(edge, 'target', vertices[vertices.length - 1]),
      moved: false,
    }
    graph.startBatch('move-segment', { ui: true })
    beginManualEdgeEdit(edge)
  }

  function edgeMouseMove({ edge, e }: EventArgs['edge:mousemove']) {
    const state = drag
    if (!state || state.edge !== edge) return
    const pointer = graph.snapToGrid(e.clientX, e.clientY)
    const delta = pointer[state.axis] - state.start[state.axis]
    edge.setVertices(
      delta === 0
        ? state.vertices.map((p) => ({ ...p }))
        : moveVertexPairSegment(
            state.vertices,
            state.firstIndex,
            state.firstIndex + 1,
            state.axis,
            delta,
            state.sourceStub,
            state.targetStub,
          ),
      { ui: true },
    )
    state.moved = true
  }

  function releasePanning() {
    if (!press) return
    if (press.panning !== undefined) scroller?.togglePanning(press.panning)
    press = undefined
  }

  async function finishSegmentDrag(edge: Edge) {
    if (press?.view.cell !== edge) return
    releasePanning()
    const state = drag
    drag = undefined
    if (state?.edge === edge) {
      try {
        const current = edge.getVertices()
        const changed =
          current.length !== state.vertices.length ||
          current.some(
            (p, i) =>
              p.x !== state.vertices[i].x || p.y !== state.vertices[i].y,
          )
        if (state.moved && changed) simplifyEdgeVertices(edge)
        await finishManualEdgeEdit(edge, state.vertices)
      } finally {
        if (!graph.disposed) graph.stopBatch('move-segment', { ui: true })
      }
    }
  }

  function edgeMouseUp({ edge }: EventArgs['edge:mouseup']) {
    void finishSegmentDrag(edge).catch(console.error)
  }

  function cancelDrag() {
    if (!press) return
    const { view, event } = press
    if (drag) drag.edge.setVertices(drag.vertices, { ui: true })
    try {
      finishInterruptedEdgeMouseDrag(graph, view, event)
    } finally {
      void finishSegmentDrag(view.cell).catch(console.error)
    }
  }

  function cancelOnLostButton(e: MouseEvent) {
    if (press && !(e.buttons & 1)) cancelDrag()
  }

  function onMouseUp(e: MouseEvent) {
    if (!press) return
    if (e.button !== 0) {
      if (e.buttons & 1) e.stopPropagation()
      else cancelDrag()
    } else if (e.target === window) {
      finishInterruptedEdgeMouseDrag(graph, press.view, press.event)
    }
  }

  function onPointerCancel(e: PointerEvent) {
    if (e.pointerType === 'mouse') cancelDrag()
  }

  graph.on('edge:mousedown', edgeMouseDown)
  graph.on('edge:mousemove', edgeMouseMove)
  graph.on('edge:mouseup', edgeMouseUp)
  document.addEventListener('mousemove', cancelOnLostButton, true)
  window.addEventListener('mouseup', onMouseUp, true)
  window.addEventListener('blur', cancelDrag)
  window.addEventListener('pointercancel', onPointerCancel, true)
  return () => {
    if (drag && !graph.disposed) graph.stopBatch('move-segment', { ui: true })
    drag = undefined
    releasePanning()
    document.removeEventListener('mousemove', cancelOnLostButton, true)
    window.removeEventListener('mouseup', onMouseUp, true)
    window.removeEventListener('blur', cancelDrag)
    window.removeEventListener('pointercancel', onPointerCancel, true)
    graph.off('edge:mousedown', edgeMouseDown)
    graph.off('edge:mousemove', edgeMouseMove)
    graph.off('edge:mouseup', edgeMouseUp)
  }
}
