import {
  routeNodeEdges,
  captureNodeRoutes,
  finishNodeRoutes,
  getPortRouteGeometry,
} from 'libavoid-js/x6'
import { BLACK } from '@/assets/constant'
import { AnnotationNode, ImageNode } from '@/assets/TestModel'
import { createSubsystemBackgroundFill } from '@/assets/x6Model'
import { getBlockTemplateBody } from '@/lib/client/blocks'
import { arrangeGraph } from '@/lib/graph/auto-arrange'
import { removeCellsWithSubGraphHistory } from '@/lib/graph/cell-removal'
import { copyCells, cutCells, pasteAndSelect } from '@/lib/graph/clipboard'
import {
  canSetModuleLabelVisibility,
  getModuleLabelVisibility,
  setModuleLabelVisibility,
  type ModuleLabelVisibility,
} from '@/lib/graph/module-label-visibility'
import {
  addSubsystemImage,
  hasSubsystemMask,
  isSubsystemContentPreviewEnabled,
  mergeToSubsystem,
  removeSubsystemImage,
  toggleSubsystemContentPreview,
  unmergeSubsystem,
} from '@/lib/graph/subsystem'
import { resizeAnnotationToLabel } from '@/lib/interaction/annotation'
import {
  canSetNodeBackground,
  getCanvasFontValues,
  getLabelFontTarget,
  readEdgeLinePattern,
  readLabelFontOverrides,
  readLabelFontSize,
  readLineColor,
  readNodeBackground,
  readThemeLabelFont,
  setEdgeLineStyle,
  setLabelFont,
  setLabelFontSize,
  setNodeBackground,
  setNodeLineColor,
} from '@/lib/interaction/cell-format'
import {
  canRemoveNodeIcon,
  canSetNodeIcon,
  removeNodeIcon,
  selectImageForNode,
} from '@/lib/interaction/image-node'
import { createInteractiveService } from '@/lib/interaction/interactive'
import { useConfigStore } from '@/store/configStore'
import { setPasteTarget } from '@/store/flags'
import { useSubGraphStore } from '@/store/subGraphStore'
import { useSubSystemTabStore } from '@/store/subSystemTabStore'
import type { CanvasFonts, LabelFont } from '@/lib/interaction/cell-format'
import type {
  Cell,
  CellAttrs,
  Graph,
  Node,
  PointLike,
  Scroller,
} from '@antv/x6'
import type { GradientOptions } from '@antv/x6/lib/graph/defs'

const interactiveService = createInteractiveService()
type FlipAxis = 'horizontal' | 'vertical'

function selectContextNode(graph: Graph, cell: Cell) {
  if (!cell.isNode()) return
  if (graph.getSelectedCells().some((selected) => selected.id === cell.id))
    return
  graph.resetSelection([cell])
}

function getDefaultNodeBody(node: Node): CellAttrs[string] | undefined {
  const data = node.getData<{ blockType?: string; type?: string }>()
  switch (data?.blockType) {
    case 'Subsystem':
      return { fill: createSubsystemBackgroundFill() }
    case 'Annotation':
      return AnnotationNode.attrs?.body
    case 'ImageNode':
      return ImageNode.attrs?.body
    default:
      return data?.type ? getBlockTemplateBody(data.type) : undefined
  }
}

function getNodeFlipAxis(node?: Node): FlipAxis | undefined {
  if (!node) return

  let axis: FlipAxis | undefined
  for (const port of node.getPorts()) {
    const normal = port.id
      ? getPortRouteGeometry(node, port.id)?.normal
      : undefined
    if (!normal) return

    const portAxis =
      Math.abs(normal.y) < 1e-6
        ? 'horizontal'
        : Math.abs(normal.x) < 1e-6
          ? 'vertical'
          : undefined
    if (!portAxis || (axis && axis !== portAxis)) return
    axis = portAxis
  }
  return axis
}

function rotateNodeWithRouting(
  graph: Graph | null,
  cell: Cell | undefined,
  angle: number,
) {
  if (!graph || !cell?.isNode()) return
  graph.startBatch('rotate-node')
  void (async () => {
    try {
      captureNodeRoutes(graph, [cell])
      cell.rotate(angle)
      await routeNodeEdges(graph, [cell], { reason: 'rotate' })
    } finally {
      finishNodeRoutes(graph, [cell])
      graph.stopBatch('rotate-node')
    }
  })()
}

function createContextMenuService(
  graph: Graph | null,
  cell?: Cell,
  pasteAt?: PointLike,
) {
  const node = cell?.isNode() ? cell : undefined
  const edge = cell?.isEdge() ? cell : undefined
  const subsystemNode =
    node?.getData()?.blockType === 'Subsystem' ? node : undefined
  const moduleNode =
    node && canSetModuleLabelVisibility(node) ? node : undefined

  function readModuleLabelVisibility() {
    return moduleNode && getModuleLabelVisibility(moduleNode)
  }

  function isLabelHidden() {
    const visibility = readModuleLabelVisibility()
    if (visibility === undefined) {
      return (
        cell?.isNode() && cell.attr<string>('label/style/display') === 'none'
      )
    }
    return (
      visibility === 'hide' ||
      (visibility === 'auto' &&
        useSubGraphStore.getState().hideAutomaticModuleNames)
    )
  }

  return {
    canUndo: graph?.canUndo() ?? false,
    canRedo: graph?.canRedo() ?? false,
    canPaste: !(graph?.isClipboardEmpty() ?? true),
    canCreateSubsystem:
      graph?.getSelectedCells().some((cell) => cell.isNode()) ?? false,
    hasSubsystemMask: cell?.isNode() && hasSubsystemMask(cell),
    canRemoveModuleIcon: subsystemNode
      ? subsystemNode.getData()?.imageMode === 'custom'
      : node !== undefined && canRemoveNodeIcon(node),
    canSetModuleIcon: node !== undefined && canSetNodeIcon(node),
    canSetLabelFont: getLabelFontTarget(cell) !== undefined,
    isLabelHidden: isLabelHidden(),
    getModuleLabelVisibility: readModuleLabelVisibility,
    getSubsystemContentPreviewEnabled() {
      return subsystemNode && isSubsystemContentPreviewEnabled(subsystemNode)
    },
    getFlipAxis() {
      return getNodeFlipAxis(node)
    },
    subscribeCellChanges(onChange: () => void) {
      cell?.on('change:*', onChange)
      return () => {
        cell?.off('change:*', onChange)
      }
    },
    labelFontSize: readLabelFontSize(cell),
    getLabelFont() {
      return readLabelFontOverrides(cell)
    },
    getDefaultLabelFont() {
      return readThemeLabelFont(cell)
    },
    getCanvasFonts() {
      return getCanvasFontValues(useConfigStore.getState().canvasFonts)
    },

    undo() {
      graph?.undo()
    },
    redo() {
      graph?.redo()
    },
    paste() {
      if (graph) pasteAndSelect(graph, pasteAt)
    },
    copy() {
      if (!graph || !cell) return
      copyCells(graph, [cell])
    },
    cut() {
      if (!graph || !cell) return
      cutCells(graph, [cell])
    },
    remove() {
      if (!cell || graph?.getCellById(cell.id) !== cell) return
      removeCellsWithSubGraphHistory(graph, [cell])
    },
    rotateClockwise() {
      rotateNodeWithRouting(graph, cell, 90)
    },
    rotateCounterclockwise() {
      rotateNodeWithRouting(graph, cell, -90)
    },
    flipNode(axis: FlipAxis) {
      if (getNodeFlipAxis(node) === axis)
        rotateNodeWithRouting(graph, node, 180)
    },
    autoArrange() {
      if (!graph) return
      const { autoLayoutAlgorithm } = useConfigStore.getState()
      void arrangeGraph(graph, autoLayoutAlgorithm).catch(console.error)
    },
    isCanvasGridVisible() {
      return graph?.options.grid.visible ?? false
    },
    toggleCanvasGrid() {
      if (!graph) return false
      const visible = !graph.options.grid.visible
      if (visible) graph.showGrid()
      else graph.hideGrid()
      return visible
    },
    getCanvasBackgroundColor() {
      const scroller = graph?.getPlugin<Scroller>('scroller')
      const background =
        scroller?.container.querySelector<HTMLElement>(
          '.x6-graph-scroller-background',
        ) ?? graph?.view.background
      return background?.style.backgroundColor || '#ffffff'
    },
    setCanvasBackgroundColor(color: string) {
      graph?.drawBackground({ color })
    },
    resetCanvasBackgroundColor() {
      graph?.clearBackground()
    },
    canSetNodeBackgroundColor: node !== undefined && canSetNodeBackground(node),
    getNodeBackgroundFill() {
      if (!node) return 'transparent'
      const { fill, fillOpacity } = readNodeBackground(node)
      if (fillOpacity === 0) return 'transparent'
      if (typeof fill === 'string')
        return fill === 'none' ? 'transparent' : fill
      const gradient = fill as GradientOptions | undefined
      if (!gradient?.stops?.length) return 'transparent'
      const stops = gradient.stops.map(
        ({ offset, color }) => `${color} ${offset * 100}%`,
      )
      return `linear-gradient(${stops.join(', ')})`
    },
    setNodeBackgroundColor(color: string) {
      if (!node || !canSetNodeBackground(node)) return
      const { fillOpacity } = readNodeBackground(node)
      setNodeBackground(node, {
        fill: color,
        fillOpacity:
          color !== 'transparent' && fillOpacity === 0 ? 1 : fillOpacity,
      })
    },
    resetNodeBackgroundColor() {
      if (!node || !canSetNodeBackground(node)) return
      const defaults = getDefaultNodeBody(node)
      setNodeBackground(node, {
        fill: defaults?.fill,
        fillOpacity: defaults?.fillOpacity,
      })
    },
    getLineColor() {
      return readLineColor(cell)
    },
    setNodeLineColor(color: string) {
      if (node) setNodeLineColor(node, color)
    },
    resetNodeLineColor() {
      if (!node) return
      const stroke = getDefaultNodeBody(node)?.stroke
      setNodeLineColor(node, typeof stroke === 'string' ? stroke : BLACK, BLACK)
    },
    getEdgeLinePattern() {
      return edge ? readEdgeLinePattern(edge) : 'none'
    },
    setEdgeLineColor(color: string) {
      if (edge) setEdgeLineStyle(edge, { color })
    },
    resetEdgeLineColor() {
      if (edge) setEdgeLineStyle(edge, { color: undefined })
    },
    setEdgeLinePattern(dasharray: string) {
      if (edge) setEdgeLineStyle(edge, { dasharray })
    },
    setLabelFontSize(fontSize: number) {
      if (!cell) return
      cell.batchUpdate('update', () => {
        if (setLabelFontSize(cell, fontSize) && node && graph)
          resizeAnnotationToLabel(node, graph)
      })
    },
    setLabelFont(font: Partial<LabelFont>) {
      if (!cell || graph?.getCellById(cell.id) !== cell) return
      cell.batchUpdate('update', () => {
        if (setLabelFont(cell, font) && node)
          resizeAnnotationToLabel(node, graph)
      })
    },
    setCanvasFonts(fonts: CanvasFonts) {
      useConfigStore.getState().setCanvasFonts(fonts)
    },
    setModuleLabelVisibility(visibility: ModuleLabelVisibility) {
      if (moduleNode) setModuleLabelVisibility(moduleNode, visibility)
    },
    toggleLabelVisibility() {
      if (!cell?.isNode()) return
      if (moduleNode) {
        setModuleLabelVisibility(moduleNode, isLabelHidden() ? 'show' : 'hide')
        return
      }
      cell.attr('label/style/display', isLabelHidden() ? '' : 'none', {
        undo: false,
      })
    },
    openNodeParameters() {
      if (!cell?.isNode()) return
      interactiveService.openNodeParamWindow(cell)
    },
    openSubsystem() {
      if (!cell?.isNode()) return
      useSubSystemTabStore.getState().navigateWithin(cell.id)
      setPasteTarget(0, 30)
    },
    openSubsystemInTab() {
      if (!cell?.isNode()) return
      useSubSystemTabStore.getState().openOrSwitch(cell.id)
    },
    createSubsystemMask() {
      if (!cell?.isNode()) return
      useSubGraphStore.getState().addMaskToSubsystem(cell)
    },
    addSubsystemImage() {
      if (!graph || !cell?.isNode()) return
      void addSubsystemImage(cell, graph)
    },
    changeModuleIcon() {
      if (!graph || !node || !canSetNodeIcon(node)) return
      if (subsystemNode) void addSubsystemImage(subsystemNode, graph)
      else void selectImageForNode(node, graph)
    },
    toggleSubsystemContentPreview() {
      if (graph && subsystemNode)
        void toggleSubsystemContentPreview(subsystemNode, graph)
    },
    removeModuleIcon() {
      if (!graph || !node) return
      if (subsystemNode) removeSubsystemImage(subsystemNode, graph)
      else removeNodeIcon(node, graph)
    },
    selectAll() {
      if (!graph) return
      graph.resetSelection(graph.getCells())
    },
    createSubsystem() {
      if (!graph) return
      void mergeToSubsystem(graph.getSelectedCells(), graph)
    },
    unmergeSubsystem() {
      if (!graph || !subsystemNode) return
      void unmergeSubsystem(subsystemNode, graph)
    },
  }
}

export { createContextMenuService, selectContextNode }
export type ContextMenuService = ReturnType<typeof createContextMenuService>
