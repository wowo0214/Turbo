import { Node, Point } from '@antv/x6'
import { message } from 'antd'
import { createRoot } from 'react-dom/client'
import {
  BlockParamWindow,
  SubsystemParamWindow,
} from '@/app/exchange/_components/canvas/NodeParamWindow'
import { AddBlockCommand } from '@/app/exchange/_components/stencil/AddBlockCommand'
import {
  STENCIL_BASE_NODE_SIZE,
  SUBSYSTEM_PLACEMENT_WIDTH,
} from '@/assets/constant'
import {
  createSubsystemBackgroundFill,
  DROP_SHADOW_FILTER,
  OUTLINE_COLOR,
} from '@/assets/x6Model'
import { syncBlockParameterView } from '@/lib/graph/params/block-param'
import { blockParameterErrors } from '@/lib/graph/params/block-parameter-rules'
import { createSubsystemService } from './subsystemService'
import { LinkThemeProvider } from '@/lib/interaction/antd-theme'
import { assertLadderBlock, LADDER_BLOCK_TYPE } from '@/lib/ladder/block'
import { useLadderBlockEditorStore } from '@/lib/ladder/blockEditorStore'
import { EDGE_OUTLINE_HIGHLIGHTER } from '@/plugin/edgePixelSnap'
import {
  focusOrRestoreFloatingWindow,
  trackFloatingWindowClose,
} from '@/store/floatingWindowStore'
import { useGraphStore } from '@/store/graphStore'
import { useSimulationStore } from '@/store/simulationStore'
import { useSubGraphStore } from '@/store/subGraphStore'
import type { NodeParamWindowTarget } from '@/app/exchange/_components/canvas/NodeParamWindow'
import type { Block } from '@/lib/schemas/stencil'
import type { Cell, CellView, Edge, Graph, NodeProperties } from '@antv/x6'
import type { ScaleContentToFitOptions } from '@antv/x6'

let activeAddBlockCommandDestroy: (() => void) | null = null

function createInteractiveServiceInternal() {
  /**
   * @description 根据画布缩放比例生成节点的 SVG 描边滤镜
   * @param zoom 画布当前的缩放比例
   * @author codex
   */
  function getOutlineFilter(zoom: number) {
    return {
      name: 'outline',
      args: {
        color: OUTLINE_COLOR,
        width: Math.min(Number((4 / zoom).toFixed(3)), 4),
        margin: 0,
      },
    }
  }

  /**
   * @description 管理临时高亮，通过 SVG 视图上的 CSS 类应用描边，图元样式由模型属性保存
   * @param graph 高亮所属的画布实例
   * @author codex
   */
  function createSelectionOutline(graph: Graph) {
    const style = graph.container.style
    const outlines = new Map<
      Cell,
      { target: Element; danglingTail: boolean; remove: () => void }
    >()
    const branchSegments = new Map<
      Edge,
      { target: Element; ratio: number; remove: () => void }
    >()
    let filterZoom: number | undefined

    function remove(cell: Cell) {
      outlines.get(cell)?.remove()
      outlines.delete(cell)
    }

    function show(view: CellView, danglingTail = false) {
      const { cell } = view
      const isEdge = cell.isEdge()
      if (isEdge && branchSegments.has(cell)) return
      const target = view.findOne(isEdge ? 'line' : 'body')
      const previous = outlines.get(cell)
      if (
        previous?.target === target &&
        previous?.danglingTail === danglingTail
      )
        return
      remove(cell)
      if (!target) return

      const className =
        cell.getData()?.blockType === 'Annotation'
          ? 'link-outline-annotation'
          : 'link-outline-node'
      const options = {
        highlighter: isEdge
          ? { name: EDGE_OUTLINE_HIGHLIGHTER, args: { danglingTail } }
          : { name: 'className', args: { className } },
      }
      view.highlight(target, options)
      outlines.set(cell, {
        target,
        danglingTail,
        remove: () => view.unhighlight(target, options),
      })
    }

    function removeBranchSegment(edge: Edge) {
      branchSegments.get(edge)?.remove()
      branchSegments.delete(edge)
    }

    function showBranchSegment(edge: Edge, ratio: number) {
      const view = graph.findViewByCell(edge)
      const line = view?.findOne('line')
      if (!view?.isEdgeView() || !line) {
        removeBranchSegment(edge)
        return
      }

      const previous = branchSegments.get(edge)
      if (previous?.target === line && previous.ratio === ratio) return
      removeBranchSegment(edge)
      remove(edge)
      const options = {
        highlighter: { name: EDGE_OUTLINE_HIGHLIGHTER, args: { ratio } },
      }
      view.highlight(line, options)
      branchSegments.set(edge, {
        target: line,
        ratio,
        remove: () => view.unhighlight(line, options),
      })
    }

    return {
      prepare() {
        const zoom = graph.zoom()
        if (zoom === filterZoom) return
        filterZoom = zoom
        const nodeFilter = graph.defineFilter(getOutlineFilter(zoom))
        style.setProperty('--link-outline-node-filter', `url(#${nodeFilter})`)
        style.setProperty('--link-outline-color', OUTLINE_COLOR)
      },
      update(cells: ReadonlySet<Cell>, tail?: Edge | null) {
        for (const cell of outlines.keys()) {
          if (!cells.has(cell)) remove(cell)
        }
        for (const cell of cells) {
          const danglingTail = cell === tail
          if (outlines.get(cell)?.danglingTail === danglingTail) continue
          const view = graph.findViewByCell(cell)
          if (view) show(view, danglingTail)
        }
      },
      show,
      remove,
      updateBranchSegments(segments: ReadonlyMap<Edge, number>) {
        for (const edge of branchSegments.keys()) {
          if (!segments.has(edge)) removeBranchSegment(edge)
        }
        for (const [edge, ratio] of segments) showBranchSegment(edge, ratio)
      },
      removeBranchSegment,
      dispose() {
        for (const cell of outlines.keys()) remove(cell)
        for (const edge of branchSegments.keys()) removeBranchSegment(edge)
        style.removeProperty('--link-outline-node-filter')
        style.removeProperty('--link-outline-color')
      },
    }
  }

  /**
   * @description 初始化新节点的模型样式，普通节点使用默认阴影，注解底色透明
   * @param node 由组件库创建的节点
   * @author codex
   */
  function applyDefaultNodeAppearance(node: Node) {
    const options = { undo: false }
    if (node.getData()?.blockType === 'Annotation') {
      node.attr(
        {
          body: {
            fill: '#ffffff',
            fillOpacity: 0,
            filter: null,
          },
        },
        options,
      )
    } else {
      node.attr('body/filter', DROP_SHADOW_FILTER, options)
    }
  }

  /**
   * @param cell 目标元素
   * @description 在节点上添加边界工具，不加入undoStack
   */
  function addBoundaryTool(cell: Cell) {
    cell.addTools(
      {
        name: 'boundary',
        args: {
          padding: 5,
          attrs: {
            fill: '#7c68fc',
            stroke: '#333',
            strokeWidth: 0.5,
            fillOpacity: 0.2,
          },
        },
      },
      { undo: false },
    )
  }

  /**
   * 统一节点参数悬浮窗口入口。
   * - 已封装子系统 → SubsystemParamWindow（读取 maskParam）
   * - 其他 block → BlockParamWindow（读取 paramValues）
   * 注：子系统未封装时由 useGraphListener 直接进入子系统，不经过此方法
   */
  function openScopeWindow(node: Node) {
    if (focusOrRestoreFloatingWindow(`scope:${node.id}`)) return
    useSimulationStore.getState().openScope(node.id)
  }

  function openNodeParamWindow(node: Node) {
    if (node.getData()?.blockType === LADDER_BLOCK_TYPE) {
      const ladder = node.getData().ladder
      assertLadderBlock(ladder)
      useLadderBlockEditorStore.getState().open({
        graphId: useSubGraphStore.getState().currentGraphId,
        nodeId: node.id,
        name: node.attr<string>('label/text') || 'LAD Controller',
        ladder,
      })
      return
    }
    const windowId = `node-param:${node.id}`
    if (focusOrRestoreFloatingWindow(windowId)) return
    let closed = false
    const target: NodeParamWindowTarget = {
      graphId: useSubGraphStore.getState().currentGraphId,
      nodeId: node.id,
      snapshot: node.toJSON() as NodeProperties,
      isOpen: () => !closed,
    }

    const ParamWindow = createSubsystemService().hasSubsystemMask(node)
      ? SubsystemParamWindow
      : BlockParamWindow

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)

    const destroy = () => {
      if (closed) return
      closed = true
      untrackClose()
      queueMicrotask(() => {
        root.unmount()
        container.remove()
      })
    }
    const untrackClose = trackFloatingWindowClose(destroy)

    root.render(
      <LinkThemeProvider>
        <ParamWindow windowId={windowId} target={target} onDestroy={destroy} />
      </LinkThemeProvider>,
    )
  }

  function createCatalogNode(block: Block) {
    const node = Node.create(block)
    if (block.width === 1 && block.height === 1) {
      node.size(STENCIL_BASE_NODE_SIZE, STENCIL_BASE_NODE_SIZE)
    }
    syncBlockParameterView(node)
    return node
  }

  function prepareCatalogNodeForPlacement(node: Node) {
    applyDefaultNodeAppearance(node)
    if (node.getData()?.blockType === 'Subsystem') {
      node.size(SUBSYSTEM_PLACEMENT_WIDTH, node.getSize().height)
      node.attr('body/fill', createSubsystemBackgroundFill())
      return
    }
    const { width, height } = node.getSize()
    if (width === height && width < 60) node.size(60, 60)
  }

  function createPlacedNode(
    graph: Graph,
    block: Block,
    x: number,
    y: number,
    extraIOLabels?: Iterable<string>,
  ) {
    const errors = blockParameterErrors(block.data)
    if (errors.length) throw new Error(errors.join('；'))
    const node = createCatalogNode(block)
    prepareCatalogNodeForPlacement(node)
    createSubsystemService().assignUniqueIOLabel(graph, node, extraIOLabels)
    const { width, height } = node.getSize()
    const position = new Point(x - width / 2, y - height / 2).snapToGrid(
      graph.getGridSize(),
    )
    node.setPosition(position)
    return node
  }

  function addNodeFromBlock(block: Block, x: number, y: number) {
    const graph = useGraphStore.getState().graph
    if (!graph) return
    const node = createPlacedNode(graph, block, x, y)
    graph.startBatch('dnd')
    try {
      return graph.addNode(node, { stencil: true })
    } finally {
      graph.stopBatch('dnd')
    }
  }

  /**
   * 命令式打开"添加模块"浮动面板，双击画布空白处触发
   * @param graphX 画布坐标 X（用于节点放置）
   * @param graphY 画布坐标 Y（用于节点放置）
   * @param screenX 屏幕坐标 X（用于面板定位，clientX）
   * @param screenY 屏幕坐标 Y（用于面板定位，clientY）
   */
  function openAddBlockCommand(
    graphX: number,
    graphY: number,
    screenX: number,
    screenY: number,
    autoFocus = true,
  ) {
    activeAddBlockCommandDestroy?.()
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)

    let destroyed = false
    const destroy = () => {
      if (destroyed) return
      destroyed = true
      untrackClose()
      if (activeAddBlockCommandDestroy === destroy)
        activeAddBlockCommandDestroy = null
      container.remove()
      requestAnimationFrame(() => {
        root.unmount()
      })
    }
    const untrackClose = trackFloatingWindowClose(destroy)
    activeAddBlockCommandDestroy = destroy

    root.render(
      <LinkThemeProvider>
        <AddBlockCommand
          screenX={screenX}
          screenY={screenY}
          autoFocus={autoFocus}
          onDestroy={destroy}
          onSelect={(block) => {
            try {
              addNodeFromBlock(block, graphX, graphY)
            } catch (error) {
              void message.error(
                error instanceof Error ? error.message : String(error),
              )
            }
          }}
        />
      </LinkThemeProvider>,
    )
  }

  /**
   * zoomToFit with virtual render support.
   * Temporarily disables virtual rendering & async to ensure all cell views are
   * in the DOM so useCellGeometry:false can read the full visual bounding box.
   */
  function zoomToFitWithVirtual(
    graph: Graph,
    options?: ScaleContentToFitOptions,
  ) {
    // 兼容非开启 virtual
    if (!graph.options.virtual) {
      graph.zoomToFit({
        useCellGeometry: false,
        ...options,
      })
      return
    }
    graph.options.async = false
    graph.disableVirtualRender()
    ;(graph as any).renderer.schedule.renderViews(graph.getCells())
    graph.zoomToFit({
      useCellGeometry: false,
      ...options,
    })
    graph.options.async = true
    graph.enableVirtualRender()
  }

  return {
    createSelectionOutline,
    createCatalogNode,
    createPlacedNode,
    prepareCatalogNodeForPlacement,
    addBoundaryTool,
    openNodeParamWindow,
    openScopeWindow,
    openAddBlockCommand,
    zoomToFitWithVirtual,
  }
}

let interactiveServiceInstance:
  | ReturnType<typeof createInteractiveServiceInternal>
  | undefined

function createInteractiveService() {
  return (interactiveServiceInstance ??= createInteractiveServiceInternal())
}

export { createInteractiveService }
