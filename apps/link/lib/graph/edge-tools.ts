import {
  HOVER_EDGE_TOOL_CLASS,
  RED,
  SOURCE_ARROWHEAD_STROKE_WIDTH,
  TARGET_ARROWHEAD_STROKE_WIDTH,
} from '@/assets/constant'
import {
  getHoverEdgeToolId,
  setHoverEdgeToolsVisible,
} from '@/plugin/edgeToolVisibility'
import {
  PortSourceArrowhead,
  PortTargetArrowhead,
} from '@/plugin/portArrowhead'
import { activeToolEdgeId, setActiveToolEdgeId } from '@/store/flags'
import type { Edge, EdgeView, EventArgs, Graph } from '@antv/x6'
import type { ToolsViewOptions } from '@antv/x6/lib/view/tool/tool-view'

// ── Edge 工具栏 ───────────────────────────────────────────────────────────
function createEdgeToolHandlers(graph: Graph) {
  let hideTimer: number | null = null
  const pendingEdges = new Set<Edge>()

  function mountEdgeTools(view: EdgeView) {
    const edge = view.cell
    // 插入模块时生成的内部预览线会立即销毁，不需要编辑工具。
    if (edge.getData()?.edgeInsertionPreview === true) return

    const isPreview = edge.getAttrs()?.line?.stroke === RED
    const isBranch = graph.getCellById(edge.getSourceCellId())?.isEdge()
    view
      .findOne('wrap')
      ?.classList.toggle(
        'link-attached-edge-wrap',
        !!(edge.getSourcePortId() || edge.getTargetPortId()),
      )
    const name = `link-${isBranch ? 'branch' : 'edge'}-tools${isPreview ? '-preview' : ''}`
    if (view.hasTools(name)) return

    const items: NonNullable<ToolsViewOptions['items']> = [
      { name: 'edge-edit' },
    ]
    if (isBranch) {
      items.push({
        name: 'ratio-anchor',
        args: { className: HOVER_EDGE_TOOL_CLASS },
      })
    } else {
      items.push(
        new PortSourceArrowhead({
          className: HOVER_EDGE_TOOL_CLASS,
          attrs: {
            d: 'M -7.5 -7.5 H 7.5 V 7.5 H -7.5 Z',
            fill: 'transparent',
            stroke: 'transparent',
            cursor: "url('/iconfont/source-anchor-cursor.svg') 16 16, default",
            'stroke-width': SOURCE_ARROWHEAD_STROKE_WIDTH,
          },
        }),
        { name: 'm2p-vertices' },
      )
    }
    items.push(
      new PortTargetArrowhead({
        className: HOVER_EDGE_TOOL_CLASS,
        // ratio: isPreview ? 1 : 1,
        attrs: {
          // 使用 d 反转箭头 防止嵌入 Block 造成预期行为错乱
          ...(isPreview ? {} : { d: 'M 0 -8 -18 0 0 8 Z' }),
          fill: 'transparent',
          stroke: 'transparent',
          'stroke-width': TARGET_ARROWHEAD_STROKE_WIDTH,
          cursor: 'move',
        },
      }),
    )
    view.addTools({ name, items })
    if (activeToolEdgeId === edge.id) {
      setHoverEdgeToolsVisible(graph, edge.id, true)
    }
  }

  function syncEdgeTools(edge: Edge) {
    const view = graph.findViewByCell(edge)
    if (view?.isEdgeView()) mountEdgeTools(view)
  }

  function scheduleEdgeTools(edge: Edge) {
    if (pendingEdges.has(edge)) return
    pendingEdges.add(edge)
    // 等待 X6 完成当前手势，再按最终连接状态更新工具。
    queueMicrotask(() => {
      if (pendingEdges.delete(edge) && graph.getCellById(edge.id) === edge) {
        syncEdgeTools(edge)
      }
    })
  }

  function viewRenderHandler({ view }: EventArgs['view:render']) {
    if (view.isEdgeView()) mountEdgeTools(view)
  }

  function edgeTerminalChangedHandler({
    cell,
  }: EventArgs['cell:change:source']) {
    if (cell.isEdge() && !graph.model.hasActiveBatch('move-arrowhead')) {
      scheduleEdgeTools(cell)
    }
  }

  function showEdgeTools(edge: Edge) {
    if (hideTimer != null) {
      window.clearTimeout(hideTimer)
      hideTimer = null
    }
    if (activeToolEdgeId && activeToolEdgeId !== edge.id) {
      setHoverEdgeToolsVisible(graph, activeToolEdgeId, false)
    }
    setActiveToolEdgeId(edge.id)
    setHoverEdgeToolsVisible(graph, edge.id, true)
  }

  function scheduleHideEdgeTools(edge: Edge) {
    if (hideTimer != null) window.clearTimeout(hideTimer)
    hideTimer = window.setTimeout(() => {
      hideTimer = null
      if (activeToolEdgeId !== edge.id) return
      setHoverEdgeToolsVisible(graph, edge.id, false)
      setActiveToolEdgeId(null)
    })
  }

  function edgeConnectedHandler({ edge }: EventArgs['edge:connected']) {
    scheduleEdgeTools(edge)
  }
  function edgeMouseenterHandler({ edge }: EventArgs['edge:mouseenter']) {
    showEdgeTools(edge)
  }
  function edgeMouseleaveHandler({ edge, e }: EventArgs['edge:mouseleave']) {
    // 鼠标按键按住中（正在拖拽），不隐藏工具
    if (e.buttons !== 0) return
    scheduleHideEdgeTools(edge)
  }

  function hoverToolMouseoverHandler(event: MouseEvent) {
    const edgeId = getHoverEdgeToolId(event.target)
    if (!edgeId) return
    const edge = graph.getCellById(edgeId)
    if (edge?.isEdge()) showEdgeTools(edge)
  }

  function hoverToolMouseoutHandler(event: MouseEvent) {
    if (event.buttons !== 0) return
    const edgeId = getHoverEdgeToolId(event.target)
    if (!edgeId) return
    const edge = graph.getCellById(edgeId)
    if (edge?.isEdge()) scheduleHideEdgeTools(edge)
  }

  return {
    viewRenderHandler,
    edgeTerminalChangedHandler,
    edgeConnectedHandler,
    edgeMouseenterHandler,
    edgeMouseleaveHandler,
    dom: {
      mouseover: hoverToolMouseoverHandler,
      mouseout: hoverToolMouseoutHandler,
    },
    syncAll() {
      graph.getEdges().forEach(syncEdgeTools)
    },
    dispose() {
      pendingEdges.clear()
      if (hideTimer != null) window.clearTimeout(hideTimer)
    },
  }
}

export { createEdgeToolHandlers }
