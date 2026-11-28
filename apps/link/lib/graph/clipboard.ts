import { Model, Point, StringExt } from '@antv/x6'
import { PASTE_OFFSET } from '@/assets/constant'
import { syncEdgeAppearance } from '@/assets/x6Model'
import { removeCellsWithSubGraphHistory } from '@/lib/graph/cell-removal'
import { pasteTarget, setIsSelectionByKey, setPasteTarget } from '@/store/flags'
import { useGraphStore } from '@/store/graphStore'
import {
  captureSubGraphHistory,
  cloneSubGraphJson,
  remapDetachedSubsystemPort,
  remapSubsystemPortOrigins,
  SUBGRAPH_HISTORY_OPTION,
  useSubGraphStore,
} from '@/store/subGraphStore'
import type { SubGraphMap } from '@/lib/schemas/graph-model'
import type {
  Cell,
  EventArgs,
  Graph,
  NodeProperties,
  PointLike,
} from '@antv/x6'

// 剪贴板行为只依赖显式传入的 Graph，供快捷键和右键菜单共同复用。

const CLIPBOARD_SUBSYSTEM = 'clipboardSubsystem'

type CopiedSubsystem = { rootId: string; items: SubGraphMap }

function copySubsystemTrees(graph: Graph, copies: Record<string, Cell>) {
  for (const [rootId, copy] of Object.entries(copies)) {
    const source = graph.getCellById(rootId)
    if (!source) continue
    const history = captureSubGraphHistory([source])
    if (history)
      copy.setProp(CLIPBOARD_SUBSYSTEM, { rootId, items: history.items })
  }
}

function getCellsToCopy(graph: Graph, cells: Cell[]) {
  const nodes = cells.filter((cell) => cell.isNode())
  return [...new Set([...graph.model.getSubGraph(nodes), ...cells])]
}

function cloneSelectedCells(
  graph: Graph,
  cells: Cell[],
  options?: { preserveRoutes: boolean },
) {
  const selection = getCellsToCopy(graph, cells)
  const copies = graph.model.cloneCells(selection)
  for (const original of options?.preserveRoutes ? selection : cells) {
    const copy = copies[original.id]
    if (!original.isEdge() || !copy.isEdge()) continue

    const sourceCopied = Object.hasOwn(copies, original.getSourceCellId())
    const targetCopied = Object.hasOwn(copies, original.getTargetCellId())
    const detached = !sourceCopied || !targetCopied
    if (!detached && !options?.preserveRoutes) continue

    const view = graph.findViewByCell(original)
    const edgeView = view?.isEdgeView() ? view : null
    if (!sourceCopied) {
      const { x, y } = edgeView?.sourcePoint ?? original.getSourcePoint()
      copy.setSource({ x, y })
    }
    if (!targetCopied) {
      const { x, y } = edgeView?.targetPoint ?? original.getTargetPoint()
      copy.setTarget({ x, y })
    }
    if (edgeView?.routePoints) {
      copy.setVertices(edgeView.routePoints)
      copy.setRouter('normal')
    }
    if (detached) syncEdgeAppearance(copy)
  }
  copySubsystemTrees(graph, copies)
  return copies
}

function copyCells(
  graph: Graph,
  cells: Cell[],
  options?: { preservePasteTarget: boolean },
) {
  if (!cells.length) return
  const { subGraphs } = useSubGraphStore.getState()
  if (cells.every((cell) => cell.isNode() && !subGraphs[cell.id])) {
    graph.copy(cells)
    return
  }

  const clipboardModel = new Model()
  clipboardModel.resetCells(Object.values(cloneSelectedCells(graph, cells)))
  graph.copy(clipboardModel.getCells())
  if (!options?.preservePasteTarget && cells.every((cell) => cell.isEdge()))
    setPasteTarget()
}

function cloneSubsystemTree(
  copied: CopiedSubsystem,
  nodeId: string,
  parentId: string,
  parentDepth: number,
) {
  const items = Object.values(copied.items)
  const ids = new Map([[copied.rootId, nodeId]])
  for (const { graphJson } of items) {
    for (const { id } of graphJson.cells) {
      if (id && !ids.has(id)) ids.set(id, StringExt.uuid())
    }
  }

  const depthOffset = parentDepth + 1 - copied.items[copied.rootId].deep
  const cloned: SubGraphMap = Object.fromEntries(
    items.map((item) => {
      const id = ids.get(item.id)!
      return [
        id,
        {
          ...item,
          id,
          deep: item.deep + depthOffset,
          parentId:
            item.id === copied.rootId ? parentId : ids.get(item.parentId!)!,
          childrenIds: item.childrenIds.map((childId) => ids.get(childId)!),
          graphJson: cloneSubGraphJson(item.graphJson, ids),
        },
      ]
    }),
  )
  return { items: cloned, ids }
}

function addCopiedCells(
  graph: Graph,
  cells: Cell[],
  options?: { groupCopy: true },
) {
  const { currentGraphId, subGraphs } = useSubGraphStore.getState()
  const parent = subGraphs[currentGraphId]
  const items: SubGraphMap = {}
  const childrenIds = [...parent.childrenIds]
  for (const cell of cells) {
    if (!cell.isNode()) continue
    const copied = cell.getProp<CopiedSubsystem | undefined>(
      CLIPBOARD_SUBSYSTEM,
    )
    if (!copied) continue
    cell.removeProp(CLIPBOARD_SUBSYSTEM)
    const cloned = cloneSubsystemTree(copied, cell.id, parent.id, parent.deep)
    const ports = cell.getProp<NodeProperties['ports']>('ports')
    const mappedPorts = remapSubsystemPortOrigins(ports, cloned.ids)
    if (ports !== mappedPorts) cell.setProp('ports', mappedPorts)
    Object.assign(items, cloned.items)
    childrenIds.push(cell.id)
  }

  for (const cell of cells) {
    if (!cell.isEdge()) continue
    const source = cell.getSource()
    const target = cell.getTarget()
    const mappedSource = remapDetachedSubsystemPort(source)
    const mappedTarget = remapDetachedSubsystemPort(target)
    if (source !== mappedSource) cell.setSource(mappedSource)
    if (target !== mappedTarget) cell.setTarget(mappedTarget)
  }

  if (childrenIds.length === parent.childrenIds.length) {
    graph.model.addCells(cells, options)
    return
  }

  useSubGraphStore.setState({
    subGraphs: {
      ...subGraphs,
      ...items,
      [parent.id]: { ...parent, childrenIds },
    },
  })
  graph.model.addCells(cells, {
    ...options,
    ignore: true,
    [SUBGRAPH_HISTORY_OPTION]: {
      items,
      parentChildrenIds: { [parent.id]: childrenIds },
    },
  })
}

/** 复制当前 Selection。 */
function copySelection(graph: Graph) {
  copyCells(graph, graph.getSelectedCells())
}

/** 剪切当前 Selection，并清空画布选中状态。 */
function cutSelection(graph: Graph) {
  const cells = graph.getSelectedCells()
  cutCells(graph, cells)
}

function cutCells(graph: Graph, cells: Cell[]) {
  if (!cells.length) return

  copyCells(graph, cells)
  graph.startBatch('cut')
  try {
    removeCellsWithSubGraphHistory(graph, cells)
  } finally {
    graph.stopBatch('cut')
  }
  graph.resetSelection([])
}

/**
 * 粘贴剪贴板内容并选中新建 Cell。
 * 右键菜单提供 pasteTarget 时以目标点对齐；连续粘贴沿固定偏移递增。
 */
function pasteAndSelect(graph: Graph, contextTarget?: PointLike) {
  if (
    !graph.isClipboardEnabled() ||
    graph.isClipboardEmpty({ useLocalStorage: true })
  )
    return false

  const clipboardCells = graph.getCellsInClipboard()
  const target = contextTarget ?? pasteTarget
  let offset = { dx: PASTE_OFFSET, dy: PASTE_OFFSET }
  if (target) {
    const nodes = clipboardCells.filter((cell) => cell.isNode())
    const points = nodes.length
      ? nodes.map((node) => node.getPosition())
      : clipboardCells
          .filter((cell) => cell.isEdge())
          .flatMap((edge) =>
            [edge.getSource(), ...edge.getVertices(), edge.getTarget()].filter(
              Point.isPointLike,
            ),
          )
    if (points.length) {
      const minX = Math.min(...points.map((point) => point.x))
      const minY = Math.min(...points.map((point) => point.y))
      offset = { dx: target.x - minX, dy: target.y - minY }
    }
  }

  let cells
  if (
    clipboardCells.some(
      (cell) =>
        cell.getProp(CLIPBOARD_SUBSYSTEM) ||
        (cell.isEdge() &&
          ('detachedSubsystemPort' in cell.getSource() ||
            'detachedSubsystemPort' in cell.getTarget())),
    )
  ) {
    for (const cell of clipboardCells) {
      cell.removeProp('zIndex')
      cell.translate(offset.dx, offset.dy)
    }
    graph.startBatch('paste')
    try {
      addCopiedCells(graph, clipboardCells)
    } finally {
      graph.stopBatch('paste')
    }
    copyCells(graph, clipboardCells, { preservePasteTarget: true })
    cells = clipboardCells
  } else {
    cells = graph.paste({ offset })
  }

  if (!contextTarget && target)
    setPasteTarget(target.x + PASTE_OFFSET, target.y + PASTE_OFFSET)
  graph.resetSelection(cells)
  return true
}

// ── 粘贴坐标 ───────────────────────────────────────────────────────────
function createPasteTargetHandlers() {
  function blankClickHandler({ x, y }: EventArgs['blank:click']) {
    // 空白处点击，修改粘贴目标位置
    setPasteTarget(x, y)
    setIsSelectionByKey(false)
    useGraphStore
      .getState()
      .graph.getNodes()
      .forEach((n) => n.removeTool('boundary', { undo: false }))
  }
  function cellClickHandler({ cell }: EventArgs['cell:click']) {
    // cell点击，修改粘贴目标位置
    const { x, y } = cell.getBBox().getCenter()
    setPasteTarget(x, y)
    setIsSelectionByKey(false)
    useGraphStore
      .getState()
      .graph.getNodes()
      .forEach((n) => n.removeTool('boundary', { undo: false }))
  }
  return { blankClickHandler, cellClickHandler }
}

export {
  addCopiedCells,
  cloneSelectedCells,
  copyCells,
  copySelection,
  createPasteTargetHandlers,
  cutCells,
  cutSelection,
  getCellsToCopy,
  pasteAndSelect,
}
