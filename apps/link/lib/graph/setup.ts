import {
  Clipboard,
  Export,
  Graph,
  highlighterRegistry,
  Scroller,
  Selection,
  Shape,
  Snapline,
} from '@antv/x6'
import { getRoutingSession } from 'libavoid-js/x6'
import {
  EDGE_TARGET_CP_OFFSET,
  GRAPH_GRID,
  GRAPH_PAGE_HEIGHT,
  GRAPH_PAGE_WIDTH,
  MAX_MODULE_RESIZE_SIZE,
  SNAP_RADIUS,
  WHEEL_ZOOM_LEVELS,
} from '@/assets/constant'
import { getEdgeAppearanceAttrs } from '@/assets/x6Model'
import { registerCanvasFontTheme } from '@/lib/graph/view/canvas-font'
import { isConnectionValid } from '@/lib/graph/edge/connection'
import { GraphHistory } from '@/lib/graph/events/history'
import { renderPortHitArea } from '@/lib/graph/edge/port-hit-area'
import { createSubsystemService } from '@/lib/services/subsystemService'
import { getNodeResizeMinimum } from '@/lib/graph/view/transform'
import { registerKeyboard } from '@/lib/interaction/keyboard'
import { createSettingService } from '@/lib/services/settingService'
import { registerEdgeEditTool } from '@/plugin/EdgeEditTool'
import { registerEdgePixelSnap } from '@/plugin/edgePixelSnap'
import { registerM2PVerticesTool } from '@/plugin/m2pVerticesTool'
import { openAutoPan } from '@/plugin/openAutoPan'
import { openPinDragPaper } from '@/plugin/openPinDragPaper'
import { registerRatioAnchorTool } from '@/plugin/ratioAnchorTool'
import { ShiftResizeTransform } from '@/plugin/shiftResizeTransform'
import {
  _patchScrollerForceUpdate,
  _patchScrollerOnUpdate,
} from '@/plugin/X6patch'
import { rightEdgeDragging } from '@/store/flags'
import { SUBGRAPH_HISTORY_OPTION } from '@/store/subGraphStore'
import type {
  Edge,
  EventArgs,
  Graph as GraphType,
  Node,
  ValidateConnectionArgs,
} from '@antv/x6'

const settingService = createSettingService()
const strokeHighlighter = highlighterRegistry.get('stroke')!

Graph.registerHighlighter(
  'link-available-port',
  {
    highlight(view, magnet, options) {
      if (
        view.cell.isNode() &&
        view.findAttr('port', magnet) &&
        !magnet.classList.contains('link-port-hit-area')
      ) {
        strokeHighlighter.highlight(view, magnet, options)
      }
    },
    unhighlight: strokeHighlighter.unhighlight,
  },
  true,
)

Graph.registerHighlighter(
  'link-no-highlight',
  { highlight: () => undefined, unhighlight: () => undefined },
  true,
)

// ── 主入口 ──────────────────────────────────────────────────────────────────

function createAndSetupGraph(
  container: HTMLElement,
  onScale: (zoom: number) => void,
): GraphType {
  const graph = createGraph(container)
  registerSteppedMouseWheel(graph)
  setupDevTools(graph)
  registerPlugins(graph)
  const removeCanvasFontTheme = registerCanvasFontTheme(graph)
  const routingSession = getRoutingSession(graph)
  // 画布快捷键及其生命周期由 keyboard-service 统一维护。
  registerKeyboard(graph)
  graph.on('scale', ({ sx }: { sx: number }) => {
    // 使用selection 插件选择多个cell 之后滚轮进行缩放，选择框错位 #3452
    graph.resetSelection(graph.getSelectedCells())
    onScale(Math.round(sx * 100))
  })
  const closeAutoPan = openAutoPan(graph)
  const closePinDragPaper = openPinDragPaper(graph)
  const closeEdgePixelSnap = registerEdgePixelSnap(graph)
  const dispose = graph.dispose.bind(graph)
  graph.dispose = (clean?: boolean) => {
    const win = window as Window & { __x6_instances__?: GraphType[] }
    if (Array.isArray(win.__x6_instances__)) {
      const index = win.__x6_instances__.indexOf(graph)
      if (index !== -1) win.__x6_instances__.splice(index, 1)
    }
    removeCanvasFontTheme()
    routingSession.dispose()
    closeAutoPan()
    closePinDragPaper()
    closeEdgePixelSnap()
    dispose(clean)
  }
  return graph
}

// ── Graph 实例创建 ────────────────────────────────────────────────────────────

function createGraph(container: HTMLElement): GraphType {
  const graph = new Graph({
    container,
    autoResize: true,
    onPortRendered: renderPortHitArea,
    connecting: {
      allowNode: false,
      // 只允许从模块输入端反向拖出的 source 吸附到 Edge；target 不能接 Edge。
      allowEdge({ type, sourceCell, targetCell }: ValidateConnectionArgs) {
        if (type === 'target' && targetCell?.isEdge()) return false
        if (type === 'source' && sourceCell?.isEdge()) {
          return !!targetCell?.isNode()
        }
        return true
      },
      // 重连时当前 edge 仍挂在旧端口，排除它后再执行 X6 的重复连接判断。
      allowMulti({
        edge,
        sourceCell,
        targetCell,
        sourcePort,
        targetPort,
        type,
      }: ValidateConnectionArgs): boolean {
        // `type` 表示当前正在修改的是 edge 的哪一个端点：
        // - source：正在拖动 source 端，候选端口是 sourcePort；
        // - target：正在拖动 target 端，候选端口是 targetPort。
        // 它表示 edge terminal 的方向，不是端口组名称（`in`/`out`）。
        if (
          !edge ||
          !sourceCell ||
          !targetCell ||
          sourcePort == null ||
          targetPort == null
        ) {
          return true
        }

        // 只查询当前待修改端所在方向的边：source 看 outgoing，target 看 incoming。
        // 这样既保持单端口限制，也不会把无关方向的边算进来。
        const connectedEdges = graph.getConnectedEdges(
          type === 'source' ? sourceCell : targetCell,
          type === 'source' ? { outgoing: true } : { incoming: true },
        )
        return !connectedEdges.some(
          (connectedEdge: Edge) =>
            // 重连中的 edge 还暂时挂在旧端口上，必须排除它自身；
            // 这里只拦截其他 edge 的重复连接。
            connectedEdge !== edge &&
            connectedEdge.getSourceCell()?.id === sourceCell.id &&
            connectedEdge.getTargetCell()?.id === targetCell.id &&
            connectedEdge.getSourcePortId() === sourcePort &&
            connectedEdge.getTargetPortId() === targetPort,
        )
      },
      allowLoop: true,
      sourceConnectionPoint: 'anchor',
      targetConnectionPoint: {
        name: 'anchor',
        args: {
          offset: EDGE_TARGET_CP_OFFSET,
        },
      },
      snap: {
        radius: SNAP_RADIUS,
        anchor: 'bbox',
      },
      createEdge() {
        return new Shape.Edge({ attrs: getEdgeAppearanceAttrs(true, false) })
      },
      highlight: true,
      validateConnection({
        sourceCell,
        targetCell,
        sourcePort,
        targetPort,
        edge,
        type,
      }): boolean {
        if (targetCell?.isEdge()) return false
        // Edge 作为 source 没有 port，仍要校验固定的 target 输入端口。
        if (type === 'source' && sourceCell?.isEdge()) {
          if (targetPort == null) return false
          return isConnectionValid(
            graph,
            sourceCell,
            null,
            targetCell as Node | null,
            targetPort,
            edge,
          )
        }
        // 缺少关键参数直接拒绝
        const candidatePort = type === 'source' ? sourcePort : targetPort
        if (candidatePort == null) return false
        return isConnectionValid(
          graph,
          sourceCell as Node | Edge | null,
          sourcePort,
          targetCell as Node | null,
          targetPort,
          edge,
        )
      },
    },
    highlighting: {
      // 拖拽开始时高亮所有可连接的端口
      magnetAvailable: {
        name: 'link-available-port',
        args: {
          padding: 10,
          attrs: {
            'stroke-width': 3,
            stroke: 'green',
          },
        },
      },
      nodeAvailable: { name: 'link-no-highlight' },
      magnetAdsorbed: { name: 'link-no-highlight' },
    },
    grid: {
      visible: true,
      size: GRAPH_GRID,
      type: 'mesh',
      // args: { thickness: 0.5 },
    },
    scaling: { min: 0.5, max: 5 },
    panning: false,
    virtual: false,
    interacting: (cellView) => {
      if (cellView.cell.isEdge()) {
        return { edgeMovable: rightEdgeDragging }
      }
      return {}
    },
  })

  return graph
}
/**
 * 定规格监听 mouseWheel
 * @param graph 图实例
 */
function registerSteppedMouseWheel(graph: GraphType) {
  const onWheel = (e: WheelEvent) => {
    if ((!e.ctrlKey && !e.metaKey) || e.deltaY === 0) return

    e.preventDefault()
    e.stopPropagation()

    const currentScale = graph.zoom()
    const zoomIn = e.deltaY < 0
    const targetScale = zoomIn
      ? (WHEEL_ZOOM_LEVELS.find((level) => level > currentScale) ??
        WHEEL_ZOOM_LEVELS[WHEEL_ZOOM_LEVELS.length - 1])
      : (WHEEL_ZOOM_LEVELS.findLast((level) => level < currentScale) ??
        WHEEL_ZOOM_LEVELS[0])
    if (targetScale === currentScale) return

    const center = graph.getPlugin('scroller')
      ? graph.clientToLocal(e.clientX, e.clientY)
      : graph.clientToGraph(e.clientX, e.clientY)

    graph.zoom(targetScale, {
      absolute: true,
      center,
    })
  }

  graph.container.addEventListener('wheel', onWheel, { passive: false })

  const dispose = graph.dispose.bind(graph)
  graph.dispose = (clean?: boolean) => {
    graph.container.removeEventListener('wheel', onWheel)
    dispose(clean)
  }
}

// ── 插件注册 ──────────────────────────────────────────────────────────────────

registerEdgeEditTool()
registerM2PVerticesTool()
registerRatioAnchorTool()
// registerSimulinkSegmentsTool()

function registerPlugins(graph: GraphType) {
  graph.use(new Snapline({ enabled: true, sharp: true }))
  graph.use(new Export())
  const selection = new Selection({
    enabled: true,
    // 关闭内置多选 使用 Ctrl/Command + 鼠标点击 进行模块连接
    multiple: false,
    // 允许在画布空白处拖出矩形框选区域
    rubberband: true,
    // Edge 与框选区域命中时，也将 Edge 加入 Selection
    rubberEdge: true,
    // 为每个选中的 Node 显示独立的 SelectionBox
    showNodeSelectionBox: true,
    // Edge 可以被选中，但不为其显示独立的 SelectionBox
    showEdgeSelectionBox: false,
    // movingRouterFallback: 'orth',
    modifiers: 'shift',
    content(selection, el) {
      if (!selection.cells.some((cell) => cell.isNode())) {
        el.replaceChildren()
        return ''
      }
      el.innerHTML = `
        <button type="button" class="x6-selection-action-button" data-action="create-subsystem">创建子系统</button>
      `
      const btn = el.querySelector<HTMLButtonElement>(
        '[data-action="create-subsystem"]',
      )!
      const stopSelectionGesture = (e: Event) => e.stopPropagation()
      btn.addEventListener('mousedown', stopSelectionGesture)
      btn.addEventListener('pointerdown', stopSelectionGesture)
      // X6 Selection 仍单独监听 touchstart，必须阻止它把按钮点击识别为框选移动。
      btn.addEventListener('touchstart', stopSelectionGesture, {
        passive: true,
      })
      btn.addEventListener('click', async (e) => {
        e.stopPropagation()
        const cells = graph.getSelectedCells()
        await createSubsystemService().mergeToSubsystem(cells, graph)
      })
      return ''
    },
  })
  graph.use(selection)
  settingService.registerSelectionSettings(graph, selection)
  settingService.registerEdgeVertexSettings(graph)
  const scroller = new Scroller({
    enabled: true,
    pannable: true,
    pageWidth: GRAPH_PAGE_WIDTH,
    pageHeight: GRAPH_PAGE_HEIGHT,
    pageBreak: false,
    pageVisible: true,
    autoResizeOptions: {
      useCellGeometry: false,
    },
  })
  graph.use(scroller)
  _patchScrollerOnUpdate(scroller)

  const transformPlugin = new ShiftResizeTransform(graph, {
    resizing: {
      enabled: true,
      minWidth: getNodeResizeMinimum,
      maxWidth: MAX_MODULE_RESIZE_SIZE,
      minHeight: getNodeResizeMinimum,
      maxHeight: MAX_MODULE_RESIZE_SIZE,
      orthogonal: false,
      restrict: false,
    },
  })
  graph.use(transformPlugin)
  transformPlugin.disable()

  graph.use(new Clipboard({ enabled: true, useLocalStorage: true }))
  graph.use(
    new GraphHistory({
      enabled: true,
      revertOptionsList: ['propertyPath', SUBGRAPH_HISTORY_OPTION],
      applyOptionsList: ['propertyPath', SUBGRAPH_HISTORY_OPTION, 'groupCopy'],
      beforeAddCommand(_event, args) {
        if (!args) return
        if ('options' in args && args.options?.undo === false) return false
      },
    }),
  )
}

// ── 开发工具 ──────────────────────────────────────────────────────────────────

function setupDevTools(graph: GraphType) {
  // @ts-expect-error AntV X6 插件
  window.__x6_instances__ = []
  // @ts-expect-error AntV X6 插件
  window.__x6_instances__.push(graph)
}

// ── Scroller 区域同步 ──────────────────────────────────────────────────────
/** 拖拽模块到非画布空白区域时，强制 scroller 同步扩展 graph 尺寸 */
function syncScrollerBounds(
  graph: GraphType,
  { node }: EventArgs['node:added'],
) {
  const scroller = graph.getPlugin<Scroller>('scroller')
  if (!scroller) return

  const pos = node.getPosition()
  const size = node.getSize()
  const graphW = graph.options.width
  const graphH = graph.options.height

  // 节点超出当前 graph 边界，强制用模型几何刷新 scroller
  if (
    pos.x + size.width > graphW ||
    pos.y + size.height > graphH ||
    pos.x < 0 ||
    pos.y < 0
  ) {
    _patchScrollerForceUpdate(scroller)
  }
}

export { createAndSetupGraph, syncScrollerBounds }
