import { throttle } from 'lodash-es'
import { useEffect } from 'react'
import {
  registerDomListener,
  registerEdgeToolHover,
} from '@/hooks/useDomListener'
import { createBlockParameterHandlers } from '@/lib/graph/params/block-param'
import { createPasteTargetHandlers } from '@/lib/graph/view/clipboard'
import { createEdgeConnectionHandlers } from '@/lib/graph/events/connection'
import { createNodeDragHandlers } from '@/lib/graph/edge/edge-insertion'
import { createEdgeToolHandlers } from '@/lib/graph/edge/edge-tools'
import { createHistoryHandlers } from '@/lib/graph/events/history'
import { createModuleLabelHandlers } from '@/lib/graph/events/module-label'
import { createSelectionHandlers } from '@/lib/graph/events/selection'
import { syncScrollerBounds } from '@/lib/graph/setup'
import { createSubsystemHandlers } from '@/lib/graph/events/subsystem'
import { createTransformHandlers } from '@/lib/graph/view/transform'
import {
  handleBlankDoubleClick,
  handleNodeDoubleClick,
} from '@/lib/interaction/canvas-open'
import { useGraphStore } from '@/store/graphStore'
import type { EventArgs, Graph } from '@antv/x6'

/**
 * 图形编辑器事件监听 hook
 * graph 直接从 store 订阅，无需外部传参
 */
function useGraphListener() {
  const graph = useGraphStore((s) => s.graph)

  // ── 副作用：注册事件 ──────────────────────────────────────────────────────
  useEffect(() => {
    if (!graph) return
    const transform = createTransformHandlers(graph)
    const onGraphMouseMove = throttle(transform.dom.mousemove, 200)
    const dom = registerDomListener(graph, onGraphMouseMove)
    const stopGraphEvents = registerGraphEvents(
      graph,
      transform,
      dom.handleEdgeBranchMouseDown,
    )
    return () => {
      onGraphMouseMove.cancel()
      dom.dispose()
      transform.dispose()
      stopGraphEvents()
    }
  }, [graph])
}

/**
 * @description: 事件监听注册函数，返回注销函数
 */
function registerGraphEvents(
  graph: Graph,
  transform: ReturnType<typeof createTransformHandlers>,
  handleEdgeBranchMouseDown: (args: EventArgs['edge:mousedown']) => void,
) {
  const { selection, outline } = createSelectionHandlers(graph)
  const subsystem = createSubsystemHandlers(graph)
  const paste = createPasteTargetHandlers(graph)
  const edgeConnection = createEdgeConnectionHandlers(graph)
  const edgeTools = createEdgeToolHandlers(graph)
  const stopEdgeToolHover = registerEdgeToolHover(graph, edgeTools.dom)
  const { insertion, routes } = createNodeDragHandlers(graph)
  const parameters = createBlockParameterHandlers(graph)
  const history = createHistoryHandlers(graph)
  const moduleLabels = createModuleLabelHandlers(graph)
  const labelVisibility = moduleLabels.visibility

  // 同一个 X6 事件的业务处理顺序在这里定义。
  const stopGraphEvents = registerListeners(
    graph,
    {
      'node:dblclick': (args) =>
        handleNodeDoubleClick(graph, subsystem.onDoubleClick, args),
      'node:added': (args) => {
        parameters.onAdd(args)
        // 启动插线后继续同步子系统和标签。
        void insertion.nodeAddedHandler(args)
        subsystem.onAdd(args)
        syncScrollerBounds(graph, args)
        moduleLabels.nodeAddedHandler(args)
        subsystem.schedulePortSync(args)
      },
      'node:removed': (args) => {
        subsystem.onRemove(args)
        subsystem.schedulePortSync(args)
      },
      'node:click': subsystem.onClick,
      'node:change:attrs': (args) => {
        subsystem.onAttrsChanged(args)
        moduleLabels.IONodeChangeAttrsHandler(args)
        subsystem.schedulePortSync(args)
      },
      'node:change:data': (args) => {
        parameters.onChange(args)
        labelVisibility.graph['node:change:data'](args)
      },
      'node:move': routes.nodeMoveHandler,
      'node:moving': insertion.nodeMovingHandler,
      'node:mousemove': routes.nodeMouseMoveHandler,
      'node:moved': (args) => {
        void insertion.nodeMovedHandler(args)
        routes.nodeMovedHandler(args)
      },
      'node:resize': transform.graph['node:resize'],
      'node:resizing': transform.graph['node:resizing'],
      'node:resized': transform.graph['node:resized'],
      'node:rotate': transform.graph['node:rotate'],
      'node:rotated': transform.graph['node:rotated'],
      'node:mouseenter': (args) => {
        transform.graph['node:mouseenter'](args)
        moduleLabels.setupEditableModuleLabel(args)
      },
      'node:mousedown': labelVisibility.graph['node:mousedown'],
      'node:mouseup': labelVisibility.graph['node:mouseup'],
      'edge:mousedown': (args) => {
        edgeConnection.captureRoute(args)
        handleEdgeBranchMouseDown(args)
      },
      'edge:mousemove': ({ edge, e, view }) => {
        if (view.getEventData(e).action !== 'drag-arrowhead') return
        if (edge.getSourceCell()?.isEdge()) outline.updateBranchPreview(edge)
        else outline.clearBranchPreview(edge)
      },
      'edge:mouseup': ({ edge }) => outline.clearBranchPreview(edge),
      'edge:added': outline.edgeTopologyChangedHandler,
      'edge:removed': (args) => {
        outline.clearBranchPreview(args.edge)
        outline.edgeTopologyChangedHandler(args)
      },
      'edge:change:source': outline.edgeSourceChangedHandler,
      'edge:connected': (args) => {
        edgeConnection.edgeConnectedHandler(args)
        edgeTools.edgeConnectedHandler(args)
      },
      'edge:mouseenter': edgeTools.edgeMouseenterHandler,
      'edge:mouseleave': edgeTools.edgeMouseleaveHandler,
      'cell:mousedown': selection.cellMouseDownHandler,
      'cell:click': paste.cellClickHandler,
      'cell:change:source': (args) => {
        edgeConnection.edgeSourceChangedHandler(args)
        edgeTools.edgeTerminalChangedHandler(args)
      },
      'cell:change:target': (args) => {
        edgeConnection.edgeTargetChangedHandler(args)
        edgeTools.edgeTerminalChangedHandler(args)
      },
      'box:mousedown': (args) => {
        selection.boxMouseDownHandler(args)
        outline.boxMouseDownHandler(args)
        labelVisibility.graph['box:mousedown'](args)
      },
      'box:mousemove': (args) => {
        selection.boxMouseMoveHandler(args)
        outline.boxMouseMoveHandler(args)
      },
      'box:mouseup': (args) => {
        selection.boxMouseUpHandler(args)
        outline.boxMouseUpHandler()
        labelVisibility.graph['box:mouseup']()
      },
      'blank:dblclick': handleBlankDoubleClick,
      'blank:click': paste.blankClickHandler,
      'selection:changed': outline.selectionChangedHandler,
      'view:render': (args) => {
        edgeTools.viewRenderHandler(args)
        outline.viewRenderHandler(args)
        labelVisibility.graph['view:render'](args)
      },
      'view:unmounted': outline.viewUnmountHandler,
      scale: outline.syncOutline,
      'history:change': history.historyChangeHandler,
      'history:undo': history.historyUndoHandler,
      'history:redo': history.historyRedoHandler,
    },
    {
      // 标签可见性直接同步视图，也处理带 ignore 的事件。
      ...labelVisibility.graph,
      'edge:added': outline.edgeTopologyChangedHandler,
      'edge:removed': outline.edgeTopologyChangedHandler,
      'edge:change:source': outline.edgeSourceChangedHandler,
      'cell:change:source': edgeTools.edgeTerminalChangedHandler,
      'cell:change:target': edgeTools.edgeTerminalChangedHandler,
    },
  )
  edgeTools.syncAll()
  outline.syncOutline()
  labelVisibility.syncAll()

  return () => {
    insertion.dispose()
    stopEdgeToolHover()
    edgeTools.dispose()
    outline.dispose()
    stopGraphEvents()
    labelVisibility.dispose()
    subsystem.dispose()
  }
}

// ── 事件注册工具 ──────────────────────────────────────────────────────────
type GraphEventHandlers = {
  [K in keyof EventArgs]?: (args: EventArgs[K]) => void
}

/**
 * @description: 批量注册事件监听器
 * @param graph X6 Graph 需要暴露 离屏渲染等会有多个Graph实例
 * @param handlers 事件和处理函数
 * @param ignoredEventHandlers 带 ignore 的事件仍需执行的处理函数
 * @returns 清理函数
 */
function registerListeners(
  graph: Graph,
  handlers: GraphEventHandlers,
  ignoredEventHandlers: GraphEventHandlers,
): () => void {
  // Object.entries 会丢失事件名和参数类型的关联。
  const entries = Object.entries(handlers) as [
    keyof EventArgs,
    (args: object) => void,
  ][]
  const list = entries.map(([event, handler]) => {
    const onIgnored = ignoredEventHandlers[event] as typeof handler | undefined
    const newHandler = (args: object) => {
      // ignore 为代码触发事件，跳过所有用户交互监听
      if (args && 'ignore' in args && args.ignore) {
        onIgnored?.(args)
        return
      }
      handler(args)
    }
    return [event, newHandler] as const
  })
  for (const [event, handler] of list) {
    graph.on(event, handler)
  }
  return () => {
    for (const [event, handler] of list) {
      graph.off(event, handler)
    }
  }
}
export { useGraphListener }
