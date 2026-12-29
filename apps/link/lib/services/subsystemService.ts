import { Model, ObjectExt, StringExt } from '@antv/x6'
import { message } from 'antd'
import {
  captureEdgeRoutes,
  ensureRoutingReady,
  getPortRouteGeometry,
  getRoutingSession,
  invalidateRouting,
  routeEdgesImmediately,
} from 'libavoid-js/x6'
import { isEqual } from 'lodash-es'
import { GRAPH_GRID, ROOT_GRAPH_ID } from '@/assets/constant'
import {
  createSubsystemBackgroundFill,
  formalLinkAttrs,
  getEdgeAppearanceAttrs,
  Inport,
  MASK_SELECTOR,
  Outport,
  subsystemPortGroups,
  syncEdgeAppearance,
} from '@/assets/x6Model'
import { getCatalogBlock } from '@/lib/client/blocks'
import { captureCommittedGraph } from '@/lib/graph/edge/committed-graph'
import {
  resolveOrthogonalBranches,
  withResolvedBranchSources,
} from '@/lib/graph/routing/orthogonal-branch'
import { flushGraphRendering } from '@/lib/graph/view/rendering'
import { snapshotToDataURL } from '@/lib/graph/view/snapshot'
import { finishKeyboardMove } from '@/lib/interaction/keyboard-move'
import { validateLadderModel } from '@/lib/ladder/block'
import { useLadderBlockEditorStore } from '@/lib/ladder/blockEditorStore'
import {
  _patchScrollerForceUpdate,
  getRubberbandSelectionRect,
} from '@/plugin/X6patch'
import { useSimulationStore } from '@/store/simulationStore'
import {
  buildPaths,
  captureSubGraphHistory,
  createSubGraphItem,
  getStoredSubsystemCell,
  SUBGRAPH_HISTORY_OPTION,
  useSubGraphStore,
} from '@/store/subGraphStore'
import { useSubSystemTabStore } from '@/store/subSystemTabStore'
import { createCommonService } from './commonService'
import type {
  EntryGraphModel,
  GraphJSON,
  SubGraphMap,
} from '@/lib/schemas/graph-model'
import type { SubGraphHistoryPayload } from '@/store/subGraphStore'
import type {
  Cell,
  CellProperties,
  Edge,
  EdgeProperties,
  EventArgs,
  Graph,
  History,
  KeyValue,
  Node,
  NodeProperties,
  Scroller,
} from '@antv/x6'
import type { PortMetadata } from '@antv/x6/lib/model/port'
import type {
  HistoryCommand,
  HistoryCommands,
} from '@antv/x6/lib/plugin/history/type'
import type { MarkupJSONMarkup } from '@antv/x6/lib/view/markup'
import type { PortRouteGeometry } from 'libavoid-js/x6'
import '@/lib/ladder/blockNode'

const MERGE_SUBSYSTEM_ACTION = 'merge-system'
const UNMERGE_SUBSYSTEM_ACTION = 'unmerge-system'

const commonService = createCommonService()
const {
  getSubPortLabel,
  getBlockLabel,
  getPortsByGroup,
  getIONodes,
  isIONode,
  isIOCell,
} = commonService
const subsystemIOGroups = {
  in: subsystemPortGroups.inSYS,
  out: subsystemPortGroups.outSYS,
}
const SUBSYSTEM_IO_OFFSET = 160
const SUBSYSTEM_IMAGE_HISTORY_OPTION = 'subsystemImageChange'
const portSyncTimers = new WeakMap<Graph, number>()

function cancelParentSubsystemPortSync(graph: Graph) {
  const timer = portSyncTimers.get(graph)
  if (timer != null) {
    window.clearTimeout(timer)
    portSyncTimers.delete(graph)
  }
}

function flushParentSubsystemPortSync(graph: Graph) {
  if (!portSyncTimers.has(graph)) return
  cancelParentSubsystemPortSync(graph)
  syncParentSubsystemPorts(graph)
}

function scheduleParentSubsystemPortSync(graph: Graph) {
  cancelParentSubsystemPortSync(graph)
  const timer = window.setTimeout(() => {
    portSyncTimers.delete(graph)
    syncParentSubsystemPorts(graph)
  }, 0)
  portSyncTimers.set(graph, timer)
}
const snapshotVersions = new Map<string, number>()
const emptySubsystemThumb = { href: null, xlinkHref: null }

type SubsystemImageChange = { before: string | null; after: string | null }

type IOPortSide = 'in' | 'out'
type IOPortLabel = { id: string; label: string }
type IOLabels = Record<IOPortSide, IOPortLabel[]>
type DetachedSubsystemPort = {
  subsystemId: string
  ioNodeId: string
  portId: string
}
type StoredTerminal = EdgeProperties['source']
const subsystemEntryIO = new WeakMap<
  Graph,
  { id: string; nodes: NodeProperties[] }
>()
const pendingSubsystemPortRoutes = new WeakMap<
  Graph,
  Map<string, Set<string>>
>()
const movedPortsByHistoryCommand = new WeakMap<
  HistoryCommand,
  Map<string, ReadonlySet<string>>
>()

function invalidateSubsystemSnapshot(subGraphId: string) {
  snapshotVersions.set(subGraphId, (snapshotVersions.get(subGraphId) ?? 0) + 1)
}

function getSubsystemImageChange(
  options?: KeyValue,
): SubsystemImageChange | undefined {
  return options?.[SUBSYSTEM_IMAGE_HISTORY_OPTION]
}

function applySubsystemImage(
  subsystem: Node,
  imageMode: 'snapshot' | 'custom',
  dataUrl: string | null,
  historyChange?: SubsystemImageChange,
) {
  subsystem.attr(
    {
      thumb: {
        href: null,
        xlinkHref: dataUrl,
        preserveAspectRatio: imageMode === 'custom' ? 'none' : 'xMidYMid meet',
      },
    },
    historyChange
      ? { ignore: true, [SUBSYSTEM_IMAGE_HISTORY_OPTION]: historyChange }
      : { ignore: true, undo: false },
  )
  subsystem.setData(
    {
      ...subsystem.getData(),
      imageMode,
    },
    { ignore: true, undo: false },
  )
}

async function prepareSubsystemThumbnail(node: Node, graphJson: GraphJSON) {
  if (
    !isSubsystemContentPreviewEnabled(node) ||
    node.getData()?.imageMode === 'custom'
  )
    return
  try {
    const dataUrl = await snapshotToDataURL(graphJson)
    const image = new Image()
    image.src = dataUrl
    await image.decode()
    applySubsystemImage(node, 'snapshot', dataUrl)
  } catch (error) {
    console.error(error)
    void message.error('子系统缩略图生成失败')
  }
}

/**
 * 将指定子系统及其所有后代的层级整体平移指定层数。
 * 这里只更新 deep，保留子系统树原有的 parentId 和 childrenIds 关系。
 */
function shiftSubsystemTreeDepth(
  subsystemId: string,
  delta: number,
  subGraphs: SubGraphMap,
  nextSubGraphs: SubGraphMap,
) {
  const subsystem = subGraphs[subsystemId]
  if (!subsystem) return
  nextSubGraphs[subsystemId] = {
    ...subsystem,
    deep: subsystem.deep + delta,
  }
  subsystem.childrenIds.forEach((childId) =>
    shiftSubsystemTreeDepth(childId, delta, subGraphs, nextSubGraphs),
  )
}

function validateIOLabels(cells: CellProperties[]): IOLabels | null {
  const used = new Set<string>()
  const labels: IOLabels = { in: [], out: [] }

  for (const node of getIONodes(cells)) {
    const label = getBlockLabel(node)
    if (!label.trim()) {
      void message.error('In/Out 节点 label 不能为空')
      return null
    }
    if (used.has(label)) {
      void message.error(`In/Out 节点 label 不允许重名：${label}`)
      return null
    }
    used.add(label)
    const port = { id: node.id!, label }
    if (isIOCell(node, 'in')) labels.in.push(port)
    if (isIOCell(node, 'out')) labels.out.push(port)
  }
  return labels
}

function getSubsystemHistoryIO(payload?: SubGraphHistoryPayload) {
  return (
    payload?.ioBySubsystem ??
    Object.fromEntries(
      Object.entries(payload?.items ?? {}).map(([id, item]) => [
        id,
        getIONodes(item.graphJson.cells),
      ]),
    )
  )
}

/**
 * @description 创建图层历史栈
 * @param graph Graph
 * @returns void
 */
// ─── 各图层独立 Undo/Redo 历史栈───
type LayerHistory = {
  undoStack: HistoryCommands[]
  redoStack: HistoryCommands[]
}
const layerHistoryStacks = new Map<string, LayerHistory>()

/**
 * @description 加载入口图模型
 * @param model EntryGraphModel
 * @param graph Graph
 * @returns void
 */
// ─── 加载模型 ─────────────────────────────────────────────────────────────

function loadEntryGraphModel(model: EntryGraphModel, graph: Graph) {
  validateLadderModel(model)
  useLadderBlockEditorStore.getState().close()
  useSimulationStore.getState().clearLadderSnapshots()
  finishKeyboardMove(graph)
  pendingSubsystemPortRoutes.delete(graph)
  // 清除所有图层的历史栈快照（旧 Cell 引用已失效）
  layerHistoryStacks.clear()
  graph.cleanHistory()
  graph.resetCells([])
  rememberEntryIO(graph, model.subGraphs[model.currentGraphId])

  useSubGraphStore.setState({
    catalogVersion: model.catalogVersion,
    currentGraphId: model.currentGraphId,
    currentPathIds: buildPaths(model.subGraphs, model.currentGraphId),
    rootId: ROOT_GRAPH_ID,
    hideAutomaticModuleNames: model.hideAutomaticModuleNames,
    subGraphs: model.subGraphs,
  })
}

// ─── 切换视图 ─────────────────────────────────────────────────────────────
async function syncParentSubsystemSnapshot(
  subGraphId: string,
  graphJson: GraphJSON,
  graph: Graph,
) {
  const version = (snapshotVersions.get(subGraphId) ?? 0) + 1
  snapshotVersions.set(subGraphId, version)
  const initialSubGraphs = useSubGraphStore.getState().subGraphs
  const initialParentId = initialSubGraphs[subGraphId]?.parentId
  if (!initialParentId) return

  const subsystemCell = initialSubGraphs[initialParentId].graphJson.cells.find(
    (cell) => cell.shape !== 'edge' && cell.id === subGraphId,
  )
  if (!subsystemCell?.size) {
    throw new Error(`Subsystem ${subGraphId} size is required`)
  }

  if (
    subsystemCell.data?.contentPreviewEnabled === false ||
    subsystemCell.data?.imageMode === 'custom'
  ) {
    return
  }

  const dataUrl = await snapshotToDataURL(graphJson)
  if (graph.disposed || snapshotVersions.get(subGraphId) !== version) return

  const { currentGraphId, subGraphs } = useSubGraphStore.getState()
  const parentId = subGraphs[subGraphId]?.parentId
  if (!parentId) return
  const current = getStoredSubsystemCell(subGraphs, subGraphId)
  if (
    !current ||
    current.data?.imageMode === 'custom' ||
    current.data?.contentPreviewEnabled === false
  )
    return

  const parent = subGraphs[parentId]
  const cells = parent.graphJson.cells.map((cell) => {
    if (cell.shape === 'edge' || cell.id !== subGraphId) return cell
    return {
      ...cell,
      attrs: {
        ...cell.attrs,
        thumb: {
          ...cell.attrs?.thumb,
          href: null,
          xlinkHref: dataUrl,
          preserveAspectRatio: 'xMidYMid meet',
        },
      },
      data: {
        ...cell.data,
        imageMode: 'snapshot',
      },
    }
  })

  useSubGraphStore.setState({
    subGraphs: {
      ...subGraphs,
      [parentId]: {
        ...parent,
        graphJson: { ...parent.graphJson, cells },
      },
    },
  })

  if (currentGraphId === parentId) {
    const subsystem = graph.getCellById(subGraphId)
    if (subsystem?.isNode()) applySubsystemImage(subsystem, 'snapshot', dataUrl)
  }
}

function isSubsystemContentPreviewEnabled(node: Node) {
  const data = node.getData()
  return data?.blockType === 'Subsystem' && data.contentPreviewEnabled !== false
}

async function refreshSubsystemSnapshot(id: string, graph: Graph) {
  const { subGraphs } = useSubGraphStore.getState()
  const child = subGraphs[id]
  if (!child) return
  try {
    await syncParentSubsystemSnapshot(id, child.graphJson, graph)
    useSubGraphStore.getState().recomputeDirty()
  } catch (error) {
    console.error(error)
    void message.error('恢复子系统缩略图失败')
  }
}

function replaySubsystemImage(
  node: Node,
  graph: Graph,
  dataUrl: string | null,
) {
  invalidateSubsystemSnapshot(node.id)
  applySubsystemImage(node, dataUrl === null ? 'snapshot' : 'custom', dataUrl)
  if (dataUrl === null) {
    // 等历史回放同步父图后，再从当前子图生成缩略图。
    queueMicrotask(() => void refreshSubsystemSnapshot(node.id, graph))
  }
}

function setCustomSubsystemImage(
  node: Node,
  graph: Graph,
  after: string | null,
) {
  if (graph.getCellById(node.id) !== node) return
  const before =
    node.getData()?.imageMode === 'custom'
      ? (node.attr<string>('thumb/xlinkHref') ??
        node.attr<string>('thumb/href') ??
        null)
      : null
  if (before === after) return
  invalidateSubsystemSnapshot(node.id)
  node.batchUpdate('update', () => {
    applySubsystemImage(node, after === null ? 'snapshot' : 'custom', after, {
      before,
      after,
    })
  })
  if (after === null) void refreshSubsystemSnapshot(node.id, graph)
}

async function toggleSubsystemContentPreview(node: Node, graph: Graph) {
  const data = node.getData()
  if (data?.blockType !== 'Subsystem' || graph.getCellById(node.id) !== node)
    return

  const enabled = !isSubsystemContentPreviewEnabled(node)
  invalidateSubsystemSnapshot(node.id)
  node.setData(
    { contentPreviewEnabled: enabled },
    { ignore: true, undo: false },
  )
  if (!enabled && data.imageMode !== 'custom') {
    node.attr({ thumb: emptySubsystemThumb }, { ignore: true, undo: false })
  }

  const store = useSubGraphStore.getState()
  store.syncGraph(captureCommittedGraph(graph))
  store.recomputeDirty()
  if (!enabled || data.imageMode === 'custom') return

  const graphJson = store.subGraphs[node.id]?.graphJson
  if (!graphJson) return
  try {
    await syncParentSubsystemSnapshot(node.id, graphJson, graph)
  } catch (error) {
    console.error(error)
    void message.error('子系统缩略图生成失败')
  }
}

async function addSubsystemImage(node: Node, graph: Graph) {
  if (node.getData()?.blockType !== 'Subsystem') return

  try {
    const dataUrl = await commonService.selectImageDataUrl(
      (text) => void message.error(text),
    )
    if (dataUrl !== null) setCustomSubsystemImage(node, graph, dataUrl)
  } catch (error) {
    console.error(error)
    void message.error('添加图像失败')
  }
}

function removeSubsystemImage(node: Node, graph: Graph) {
  if (
    node.getData()?.blockType !== 'Subsystem' ||
    node.getData()?.imageMode !== 'custom'
  )
    return

  setCustomSubsystemImage(node, graph, null)
}

/**
 * @description 切换图层视图
 * @param subGraphId string
 * @param graph Graph
 * @returns void
 */
interface ChangeGraphViewOptions {
  fitContent?: boolean
}

function changeGraphView(
  subGraphId: string,
  graph: Graph,
  options: ChangeGraphViewOptions = {},
) {
  finishKeyboardMove(graph)
  const { currentGraphId, subGraphs, syncGraph } = useSubGraphStore.getState()

  /**
   * @description History 的 undoStack/redoStack 为protected属性
   */
  const history = graph.getPlugin<History>('history')
  if (history) {
    layerHistoryStacks.set(currentGraphId, {
      undoStack: [...history['undoStack']],
      redoStack: [...history['redoStack']],
    })
  }
  graph.cleanSelection()
  const currentGraphJson = captureCommittedGraph(graph)
  syncGraph(currentGraphJson)
  flushParentSubsystemPortSync(graph)
  const latestSubGraphs = useSubGraphStore.getState().subGraphs
  if (latestSubGraphs[currentGraphId].parentId) {
    void syncParentSubsystemSnapshot(
      currentGraphId,
      currentGraphJson,
      graph,
    ).catch((error: unknown) => {
      console.error(error)
      void message.error('子系统缩略图生成失败')
    })
  }

  // 切换期间禁用 history，过滤 fromJSON 进入历史栈
  graph.disableHistory()
  invalidateRouting(graph)
  // X6 默认分帧异步渲染：fromJSON 清空旧视图后，新图层的 Node/Edge 会跨多帧
  // 逐步出现（空白帧、只有连线没有模块）。切层时临时改为同步渲染，一帧内完成。
  // 不能用 fromJSON 的 { async: false }：它会让依赖其他 Edge 的分支线不渲染。
  const graphOptions = graph.options as { async: boolean }
  const asyncRender = graphOptions.async
  graphOptions.async = false
  let resolved: ReturnType<typeof resolveOrthogonalBranches>
  try {
    graph.fromJSON(latestSubGraphs[subGraphId].graphJson)
    resolved = resolveOrthogonalBranches(graph)
  } finally {
    graphOptions.async = asyncRender
    graph.enableHistory()
  }

  // 恢复目标图层的历史栈
  if (history) {
    const saved = layerHistoryStacks.get(subGraphId) ?? {
      undoStack: [],
      redoStack: [],
    }
    history['undoStack'] = saved.undoStack
    history['redoStack'] = saved.redoStack
    // 通知X6 更新撤销/重做按钮状态
    void graph.trigger('history:change', { cmds: null, options: {} })
  }
  // 强制刷新视图，确保后续居中或模块定位拿到正确的滚动范围。
  const scrollerPlugin = graph.getPlugin<Scroller>('scroller')
  if (scrollerPlugin) _patchScrollerForceUpdate(scrollerPlugin)

  if (options.fitContent !== false) {
    if (graph.getCellCount() > 0) {
      graph.zoomToFit({ padding: 16, useCellGeometry: true, maxScale: 1.2 })
    } else {
      graph.zoomTo(1)
      if (scrollerPlugin) _patchScrollerForceUpdate(scrollerPlugin)
      graph.centerPoint(
        (scrollerPlugin?.options.pageWidth ?? graph.options.width) / 2,
        (scrollerPlugin?.options.pageHeight ?? graph.options.height) / 2,
      )
    }
  }
  useSubGraphStore.setState((state) => ({
    currentGraphId: subGraphId,
    currentPathIds: buildPaths(latestSubGraphs, subGraphId),
    ...(resolved.size && {
      subGraphs: withResolvedBranchSources(
        state.subGraphs,
        subGraphId,
        resolved,
      ),
      savedSnapshot: {
        ...state.savedSnapshot,
        subGraphs: withResolvedBranchSources(
          state.savedSnapshot.subGraphs,
          subGraphId,
          resolved,
        ),
      },
    }),
  }))
  rememberEntryIO(graph, latestSubGraphs[subGraphId])
  routePendingSubsystemPortEdges(graph, subGraphId)
  useSubGraphStore.getState().recomputeDirty()
}

// ─── 合并为子系统 ─────────────────────────────────────────────────────────
/**
 * @param node 节点
 * @param portId 端口 ID
 * @returns 端口的绝对坐标点 {x, y}
 */
function getPortPoint(node: Node, portId: string) {
  const port = node.getPort(portId)
  if (!port?.group) return { x: 0, y: 0 }
  const layout = node.getPortsPosition(port.group)[portId]
  const pos = node.getPosition()
  return {
    x: pos.x + layout.position.x,
    y: pos.y + layout.position.y,
  }
}

/**
 * @param graph 工作 graph 示例
 * @param dir Inport / outport
 * @param nodeId 节点 ID
 * @param portId 端口 ID
 * @param usedLabels 已使用的标签
 * @returns 对齐的输入/输出节点和连接线
 */
function createIOCells(
  graph: Graph,
  dir: IOPortSide,
  nodeId: string,
  portId: string,
  usedLabels: Set<string>,
): { cells: [NodeProperties, EdgeProperties & { id: string }]; label: string } {
  const node = graph.getCellById(nodeId) as Node
  const isIn = dir === 'in'
  const ioNode = structuredClone(isIn ? Inport : Outport) as NodeProperties
  const label = commonService.getUniqueLabel(isIn ? 'In' : 'Out', [
    ...usedLabels,
  ])
  usedLabels.add(label)

  // 创建和原端口水平对齐的内部 In/Out 节点
  const portPoint = getPortPoint(node, portId)
  ioNode.id = StringExt.uuid()
  ioNode.position = {
    x: portPoint.x + (isIn ? -SUBSYSTEM_IO_OFFSET : SUBSYSTEM_IO_OFFSET),
    y: portPoint.y - (ioNode.size?.height ?? 0) / 2,
  }
  ioNode.attrs = {
    ...ioNode.attrs,
    label: {
      ...ioNode.attrs?.label,
      text: label,
    },
  }

  // 用一条内部边把新 IO 节点和原端口接起来
  return {
    label,
    cells: [
      ioNode,
      {
        id: StringExt.uuid(),
        shape: 'edge',
        source: isIn
          ? { cell: ioNode.id, port: 'o1' }
          : { cell: nodeId, port: portId },
        target: isIn
          ? { cell: nodeId, port: portId }
          : { cell: ioNode.id, port: 'i1' },
        router: {
          name: 'manhattan',
          args: { step: GRAPH_GRID },
        },
        ...formalLinkAttrs,
      },
    ],
  }
}

/**
 * 选中的元素合并为子系统
 * @param cells 合并的 cells
 * @param graph 图示例
 * @returns SubSystem Node
 */
async function mergeToSubsystem(cells: Cell[], graph: Graph) {
  const nodes = cells.filter((cell) => cell.isNode())
  if (nodes.length === 0) return

  const template = getCatalogBlock('SubsystemBlock')
  if (!template) {
    void message.error('模块目录缺少 Subsystem 定义')
    return
  }
  const subsystemBlock = structuredClone(template)
  subsystemBlock.attrs.body = {
    ...subsystemBlock.attrs.body,
    fill: createSubsystemBackgroundFill(),
  }
  const { currentGraphId } = useSubGraphStore.getState()
  // 1. 获取包围盒位置，作为新子系统节点的位置
  const bbox = getRubberbandSelectionRect(graph) ?? graph.getCellsBBox(cells)
  const { x, y, width, height } = bbox
  const routing = getRoutingSession(graph)
  const revision = routing.revision
  const cellCount = graph.getCellCount()
  const isCurrentGraph = () =>
    !routing.disposed &&
    routing.revision === revision &&
    graph.getCellCount() === cellCount &&
    useSubGraphStore.getState().currentGraphId === currentGraphId

  try {
    await routing.promise
  } catch (error) {
    console.error(error)
    void message.error('子系统布线准备失败')
    return
  }
  if (routing.promise || !isCurrentGraph()) return

  const nodeIds = nodes.map((c) => c.id)
  const edges = graph.getEdges()
  const actualSources = new Map(
    edges.map((edge) => [
      edge.id,
      commonService.resolveSourceFromUpstreamEdge(edge),
    ]),
  )
  const sourceIsInside = (edge: Edge) => {
    const source = actualSources.get(edge.id)
    return !!source && nodeIds.includes(source.cell.id)
  }
  const internalEdges = edges.filter(
    (edge) => sourceIsInside(edge) && nodeIds.includes(edge.getTargetCellId()),
  )
  const crossingEdges = edges.filter(
    (edge) => sourceIsInside(edge) !== nodeIds.includes(edge.getTargetCellId()),
  )

  // 统计未连接 port
  const nodesNeedIO = nodes.filter((node) => !isIONode(node))
  const { unconnectedInPorts, unconnectedOutPorts } =
    commonService.getUnconnectedPorts(nodesNeedIO, internalEdges)

  // 跨边连接的内部端口必须转换为子系统 IO，即使同一端口还连接着内部 Edge
  crossingEdges.forEach((edge) => {
    const actualSource = actualSources.get(edge.id)
    if (actualSource && sourceIsInside(edge)) {
      unconnectedOutPorts.set(
        `${actualSource.cell.id}:${actualSource.portId}`,
        {
          nodeId: actualSource.cell.id,
          portId: actualSource.portId,
        },
      )
    } else {
      const targetNode = edge.getTargetCell() as Node
      const targetPortId = edge.getTargetPortId()!
      unconnectedInPorts.set(`${targetNode.id}:${targetPortId}`, {
        nodeId: targetNode.id,
        portId: targetPortId,
      })
    }
  })

  const allCells = [...nodes, ...internalEdges]

  const graphJson = Model.toJSON(nodes)
  const internalEdgeIds = new Set(internalEdges.map((edge) => edge.id))
  const usedIOLabels = new Set<string>()
  const ioPortLabels: Record<IOPortSide, Map<string, string>> = {
    in: new Map(),
    out: new Map(),
  }
  const outputEdges = new Map<string, EdgeProperties & { id: string }>()
  // 选中的节点中 已有 IO 节点
  nodes.forEach((node) => {
    if (!isIONode(node)) return
    const label = node.attr<string>('label/text')
    if (label) usedIOLabels.add(label)
  })

  for (const { nodeId, portId } of unconnectedInPorts.values()) {
    const io = createIOCells(graph, 'in', nodeId, portId, usedIOLabels)
    graphJson.cells.push(...io.cells)
    ioPortLabels.in.set(`${nodeId}:${portId}`, io.label)
  }
  for (const { nodeId, portId } of unconnectedOutPorts.values()) {
    const io = createIOCells(graph, 'out', nodeId, portId, usedIOLabels)
    graphJson.cells.push(...io.cells)
    ioPortLabels.out.set(`${nodeId}:${portId}`, io.label)
    outputEdges.set(`${nodeId}:${portId}`, io.cells[1])
  }

  for (const edge of internalEdges) {
    const childEdge = edge.toJSON()
    const parent = edge.getSourceCell()
    if (parent?.isEdge() && !internalEdgeIds.has(parent.id)) {
      const source = actualSources.get(edge.id)!
      const trunk = outputEdges.get(`${source.cell.id}:${source.portId}`)!
      childEdge.source = { ...edge.getSource(), cell: trunk.id }
      // 主干先渲染，分支才能读取它的锚点坐标。
      const zIndex = (childEdge.zIndex ?? 0) - 1
      trunk.zIndex = Math.min(trunk.zIndex ?? zIndex, zIndex)
      childEdge.vertices = []
      childEdge.router = { name: 'manhattan', args: { step: GRAPH_GRID } }
    }
    graphJson.cells.push(childEdge)
  }

  graphJson.cells.forEach((cell) => {
    if (cell.shape !== 'edge') return
    const attrs = getEdgeAppearanceAttrs(true, true, cell.data?.lineStyle)
    cell.attrs = {
      ...cell.attrs,
      wrap: { ...cell.attrs?.wrap, ...attrs.wrap },
      line: {
        ...cell.attrs?.line,
        ...attrs.line,
      },
    }
  })

  const ioLabels = validateIOLabels(graphJson.cells)
  if (!ioLabels) return

  // 2. 找出被合并 nodes 中属于子系统的节点
  const existingSubGraphs = useSubGraphStore.getState().subGraphs
  const mergedSubsystemIds = nodes
    .map((node) => node.id)
    .filter((id) => existingSubGraphs[id] !== undefined)

  // 3. 生成当前 subGraphItem
  const subsystemName = commonService.ensureLabelUnique(
    'Subsystem',
    currentGraphId,
  )
  const subGraphItem = createSubGraphItem(graphJson, {
    name: subsystemName,
    childrenIds: mergedSubsystemIds,
  })
  const subsystemNode = graph.createNode({
    ...subsystemBlock,
    id: subGraphItem.id,
    x,
    y,
    width,
    height,
    attrs: {
      ...subsystemBlock.attrs,
      label: {
        ...subsystemBlock.attrs?.label,
        text: subsystemName,
      },
    },
  })
  applySubsystemPortsByLabels(subsystemNode, ioLabels)
  const subsystemPorts = new Map(
    subsystemNode.getPorts().map((port) => [getSubPortLabel(port), port.id!]),
  )

  // 准备期间的选区改动会使已生成的子图失效。
  const mergedCells = new Set<Cell>(allCells)
  let selectedCellsChanged = false
  const onCellChange = ({ cell }: EventArgs['cell:change:*']) => {
    if (mergedCells.has(cell)) selectedCellsChanged = true
  }
  graph.on('cell:change:*', onCellChange)
  try {
    await Promise.all([
      prepareSubsystemThumbnail(subsystemNode, graphJson),
      crossingEdges.length ? ensureRoutingReady() : undefined,
    ])
    await getRoutingSession(graph).promise
  } catch (error) {
    console.error(error)
    void message.error('子系统布线准备失败')
    return
  } finally {
    graph.off('cell:change:*', onCellChange)
  }
  if (selectedCellsChanged || routing.promise || !isCurrentGraph()) return

  const { subGraphs } = useSubGraphStore.getState()
  const removedSubGraphHistory = captureSubGraphHistory(nodes)
  const nextSubGraphs = { ...subGraphs }
  // 5a. 被合并的子系统树整体下移一层，直接子系统改挂到新节点
  for (const subsystemId of mergedSubsystemIds) {
    shiftSubsystemTreeDepth(subsystemId, 1, subGraphs, nextSubGraphs)
    nextSubGraphs[subsystemId] = {
      ...nextSubGraphs[subsystemId],
      parentId: subGraphItem.id,
    }
  }

  // 5b. 当前层：从 childrenIds 移除被合并的子系统，加入新子系统
  const currentItem = subGraphs[currentGraphId]
  nextSubGraphs[currentGraphId] = {
    ...currentItem,
    childrenIds: [
      ...currentItem.childrenIds.filter(
        (id) => !mergedSubsystemIds.includes(id),
      ),
      subGraphItem.id,
    ],
  }

  // 5c. 注册新子系统
  nextSubGraphs[subGraphItem.id] = subGraphItem

  // 7. Batch 更新
  graph.startBatch('merge-to-subsystem')
  try {
    graph.cleanSelection()
    captureEdgeRoutes(graph, crossingEdges)
    useSubGraphStore.setState({ subGraphs: nextSubGraphs })
    graph.addNode(subsystemNode, {
      ignore: true,
      historyAction: MERGE_SUBSYSTEM_ACTION,
      [SUBGRAPH_HISTORY_OPTION]: captureSubGraphHistory([subsystemNode]),
    })
    const trunkByPort = new Map<string, Edge>()
    const outgoingCrossingEdges: { edge: Edge; port: string }[] = []
    crossingEdges.forEach((edge) => {
      const actualSource = actualSources.get(edge.id)
      if (actualSource && sourceIsInside(edge)) {
        const parent = edge.getSourceCell()
        if (parent?.isEdge() && !internalEdgeIds.has(parent.id)) return
        const label = ioPortLabels.out.get(
          `${actualSource.cell.id}:${actualSource.portId}`,
        )!
        outgoingCrossingEdges.push({
          edge,
          port: subsystemPorts.get(label)!,
        })
      } else {
        const targetCellId = edge.getTargetCellId()
        const targetPortId = edge.getTargetPortId()!
        const label = ioPortLabels.in.get(`${targetCellId}:${targetPortId}`)!
        edge.setTarget(
          {
            cell: subsystemNode.id,
            port: subsystemPorts.get(label)!,
          },
          { ignore: true },
        )
      }
    })
    // Prefer direct node-sourced outgoing edges as the trunk so existing branches
    // off them keep their parent edge.
    outgoingCrossingEdges.sort(
      (a, b) =>
        Number(Boolean(a.edge.getSourceCell()?.isEdge())) -
        Number(Boolean(b.edge.getSourceCell()?.isEdge())),
    )
    for (const { edge, port } of outgoingCrossingEdges) {
      const trunk = trunkByPort.get(port)
      if (trunk) {
        const trunkZ = trunk.getZIndex()
        const edgeZ = edge.getZIndex()
        if (trunkZ !== undefined && edgeZ !== undefined && trunkZ >= edgeZ) {
          trunk.setZIndex(edgeZ - 1, { ignore: true })
        }
        edge.setSource(
          {
            cell: trunk.id,
            anchor: { name: 'ratio', args: { ratio: 0.5 } },
          },
          { ignore: true },
        )
        edge.setVertices([], { ignore: true })
        syncEdgeAppearance(edge)
      } else {
        edge.setSource(
          {
            cell: subsystemNode.id,
            port,
          },
          { ignore: true },
        )
        syncEdgeAppearance(edge)
        trunkByPort.set(port, edge)
      }
    }
    graph.removeCells(allCells, {
      ignore: true,
      [SUBGRAPH_HISTORY_OPTION]: removedSubGraphHistory,
    })
    flushGraphRendering(graph)
    if (crossingEdges.length) {
      routeEdgesImmediately(graph, crossingEdges, { reason: 'subsystem' })
      flushGraphRendering(graph)
    }
    useSubGraphStore.getState().syncGraph(captureCommittedGraph(graph))
    if (currentItem.parentId && nodes.some((node) => isIONode(node))) {
      syncParentSubsystemPorts(graph)
    }
  } finally {
    graph.stopBatch('merge-to-subsystem')
  }
}
// ─── 识别 ──────────────────────────────────────────────────────────────

function assignUniqueIOLabel(
  graph: Graph,
  node: Node,
  extraLabels: Iterable<string> = [],
) {
  if (!isIONode(node)) return
  const current = node.attr<string>('label/text') ?? ''
  const label = current.trim() ? current : node.getData().blockType
  const labels = [
    ...graph
      .getNodes()
      .filter((other) => other !== node && isIONode(other))
      .map((other) => other.attr<string>('label/text'))
      .filter((text): text is string => typeof text === 'string'),
    ...extraLabels,
  ]
  const unique = commonService.getUniqueLabel(label, labels)
  if (unique !== current) node.attr('label/text', unique)
}

/** 判断子系统节点是否已添加封装（markup 中存在 MASK_SELECTOR） */
function hasSubsystemMask(node: Node): boolean {
  const raw = node.getMarkup()
  if (typeof raw === 'string') return false
  const markup = Array.isArray(raw) ? raw : [raw]
  return markup.some((m) => m.selector === MASK_SELECTOR)
}

// ─── 变更 ────────────────────────────────────────────────────────────────

function getEdgeEndpointId(terminal: unknown): string | undefined {
  if (typeof terminal === 'string') return terminal
  if (terminal && typeof terminal === 'object' && 'cell' in terminal) {
    return typeof terminal.cell === 'string' ? terminal.cell : undefined
  }
  return undefined
}

function getEdgeEndpointPortId(terminal: unknown): string | undefined {
  if (terminal && typeof terminal === 'object' && 'port' in terminal) {
    return typeof terminal.port === 'string' ? terminal.port : undefined
  }
  return undefined
}

function shiftEdgeVertices(
  edge: EdgeProperties,
  dx: number,
  dy: number,
): EdgeProperties {
  if (!Array.isArray(edge.vertices) || edge.vertices.length === 0) return edge
  return {
    ...edge,
    vertices: edge.vertices.map((vertex) => ({
      ...vertex,
      x: vertex.x + dx,
      y: vertex.y + dy,
    })),
  }
}

/**
 * 解构子系统：将内部模块与连线释放回当前父层并删除子系统节点。
 */
async function unmergeSubsystem(subsystemNode: Node, graph: Graph) {
  if (
    subsystemNode.getData()?.blockType !== 'Subsystem' ||
    graph.getCellById(subsystemNode.id) !== subsystemNode
  ) {
    return
  }

  const initialStore = useSubGraphStore.getState()
  const currentGraphId = initialStore.currentGraphId
  const initialSubGraph = initialStore.subGraphs[subsystemNode.id]
  if (!initialSubGraph) return

  const outerEdges = graph.getConnectedEdges(subsystemNode)
  const routing = getRoutingSession(graph)
  const revision = routing.revision
  const cellCount = graph.getCellCount()
  const isCurrentGraph = () =>
    !routing.disposed &&
    routing.revision === revision &&
    graph.getCellCount() === cellCount &&
    graph.getCellById(subsystemNode.id) === subsystemNode &&
    useSubGraphStore.getState().currentGraphId === currentGraphId &&
    useSubGraphStore.getState().subGraphs[subsystemNode.id] !== undefined

  try {
    await routing.promise
    if (outerEdges.length > 0) {
      await ensureRoutingReady()
      await getRoutingSession(graph).promise
    }
  } catch (error) {
    console.error(error)
    void message.error('子系统布线准备失败')
    return
  }
  if (routing.promise || !isCurrentGraph()) return

  const { subGraphs } = useSubGraphStore.getState()
  const subGraph = subGraphs[subsystemNode.id]
  const currentItem = subGraphs[currentGraphId]
  const clonedCells = structuredClone(
    subGraph.graphJson.cells,
  ) as CellProperties[]
  const ioNodes = clonedCells.filter(
    (cell): cell is NodeProperties =>
      cell.shape !== 'edge' && isIOCell(cell) && Boolean(cell.id),
  )
  const innerNodes = clonedCells.filter(
    (cell): cell is NodeProperties =>
      cell.shape !== 'edge' && !isIOCell(cell) && Boolean(cell.id),
  )
  const innerEdges = clonedCells.filter(
    (cell): cell is EdgeProperties => cell.shape === 'edge',
  )

  const ioNodeById = new Map(ioNodes.map((node) => [node.id!, node]))
  const innerNodeById = new Map(innerNodes.map((node) => [node.id!, node]))
  const innerEdgeById = new Map(
    innerEdges
      .filter((edge): edge is EdgeProperties & { id: string } =>
        Boolean(edge.id),
      )
      .map((edge) => [edge.id, edge]),
  )

  const traceInternalSource = (edge: EdgeProperties) => {
    const visited = new Set<string>()
    let current: EdgeProperties | undefined = edge
    while (current) {
      if (current.id) {
        if (visited.has(current.id)) return undefined
        visited.add(current.id)
      }
      const sourceId = getEdgeEndpointId(current.source)
      if (!sourceId) return undefined
      const upstreamEdge = innerEdgeById.get(sourceId)
      if (upstreamEdge) {
        current = upstreamEdge
        continue
      }
      const portId = getEdgeEndpointPortId(current.source)
      return portId ? { nodeId: sourceId, portId } : undefined
    }
    return undefined
  }

  const ioNodeByPortId = new Map<string, NodeProperties>()
  for (const port of subsystemNode.getPorts()) {
    const side = commonService.getPortGroup(port)
    if (!port.id || !side) continue
    const ioNodeId =
      typeof port.ioNodeId === 'string' ? port.ioNodeId : undefined
    let matched = ioNodeId ? ioNodeById.get(ioNodeId) : undefined
    if (!matched) {
      const markup = port.label?.markup as MarkupJSONMarkup | undefined
      const label = markup?.textContent
      if (label) {
        matched = ioNodes.find(
          (node) => isIOCell(node, side) && node.attrs?.label?.text === label,
        )
      }
    }
    if (matched) ioNodeByPortId.set(port.id, matched)
  }

  // 将内部节点居中对齐到原 SubSystem 节点并吸附网格。
  let dx = 0
  let dy = 0
  if (innerNodes.length > 0) {
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const node of innerNodes) {
      const nx = node.position?.x ?? 0
      const ny = node.position?.y ?? 0
      const nw = node.size?.width ?? 60
      const nh = node.size?.height ?? 40
      minX = Math.min(minX, nx)
      minY = Math.min(minY, ny)
      maxX = Math.max(maxX, nx + nw)
      maxY = Math.max(maxY, ny + nh)
    }
    const subPos = subsystemNode.getPosition()
    const subSize = subsystemNode.getSize()
    const innerCenterX = (minX + maxX) / 2
    const innerCenterY = (minY + maxY) / 2
    const subCenterX = subPos.x + subSize.width / 2
    const subCenterY = subPos.y + subSize.height / 2
    dx = Math.round((subCenterX - innerCenterX) / GRAPH_GRID) * GRAPH_GRID
    dy = Math.round((subCenterY - innerCenterY) / GRAPH_GRID) * GRAPH_GRID
    for (const node of innerNodes) {
      node.position = {
        x: (node.position?.x ?? 0) + dx,
        y: (node.position?.y ?? 0) + dy,
      }
    }
  }

  // 避免释放到父层后节点名称重复。
  const usedLabels = new Set(
    graph
      .getNodes()
      .filter((node) => node.id !== subsystemNode.id)
      .map((node) => node.attr<string>('label/text'))
      .filter(
        (text): text is string => typeof text === 'string' && text !== '',
      ),
  )
  const renamedSubsystems = new Map<string, string>()
  for (const node of innerNodes) {
    const label = node.attrs?.label?.text
    if (typeof label !== 'string' || !label.trim()) continue
    let nextLabel = label
    if (usedLabels.has(label)) {
      nextLabel = commonService.getUniqueLabel(label, [...usedLabels])
      node.attrs = {
        ...node.attrs,
        label: {
          ...node.attrs?.label,
          text: nextLabel,
        },
      }
    }
    usedLabels.add(nextLabel)
    if (node.data?.blockType === 'Subsystem' && node.id) {
      renamedSubsystems.set(node.id, nextLabel)
    }
  }

  // 仅保留两端均落在内部普通模块/子系统上的内部连线（含基于内部线的分支）。
  const keptInnerEdges: EdgeProperties[] = []
  for (const edge of innerEdges) {
    const targetId = getEdgeEndpointId(edge.target)
    if (!targetId || !innerNodeById.has(targetId)) continue
    const actualSource = traceInternalSource(edge)
    if (!actualSource || !innerNodeById.has(actualSource.nodeId)) continue
    keptInnerEdges.push(shiftEdgeVertices(edge, dx, dy))
  }
  const keptInnerEdgeIds = new Set(
    keptInnerEdges
      .map((edge) => edge.id)
      .filter((id): id is string => Boolean(id)),
  )
  const trunkByOutputPort = new Map<string, string>()
  for (const edge of keptInnerEdges) {
    const directSourceId = getEdgeEndpointId(edge.source)
    const directSourcePort = getEdgeEndpointPortId(edge.source)
    if (
      directSourceId &&
      directSourcePort &&
      innerNodeById.has(directSourceId) &&
      edge.id &&
      !trunkByOutputPort.has(`${directSourceId}:${directSourcePort}`)
    ) {
      trunkByOutputPort.set(`${directSourceId}:${directSourcePort}`, edge.id)
    }
  }
  const rewrittenInnerEdgeIds = new Set<string>()
  const normalizedInnerEdges = keptInnerEdges.map((edge) => {
    const directSourceId = getEdgeEndpointId(edge.source)
    if (
      directSourceId &&
      innerEdgeById.has(directSourceId) &&
      !keptInnerEdgeIds.has(directSourceId)
    ) {
      const actualSource = traceInternalSource(edge)!
      const edgeId = edge.id ?? StringExt.uuid()
      rewrittenInnerEdgeIds.add(edgeId)
      const portKey = `${actualSource.nodeId}:${actualSource.portId}`
      const trunkId = trunkByOutputPort.get(portKey)
      if (!trunkId) {
        trunkByOutputPort.set(portKey, edgeId)
        return {
          ...edge,
          id: edgeId,
          source: { cell: actualSource.nodeId, port: actualSource.portId },
          vertices: [],
          router: { name: 'manhattan', args: { step: GRAPH_GRID } },
        }
      }
      return {
        ...edge,
        id: edgeId,
        source: {
          cell: trunkId,
          anchor: { name: 'ratio', args: { ratio: 0.5 } },
        },
        vertices: [],
        router: { name: 'manhattan', args: { step: GRAPH_GRID } },
        attrs: {
          ...edge.attrs,
          line: {
            ...edge.attrs?.line,
            sourceMarker: null,
          },
        },
      }
    }
    return edge
  })

  // 规划外层接入与接出边的重连方案。
  const outerIncoming = outerEdges.filter(
    (edge) => edge.getTargetCellId() === subsystemNode.id,
  )
  const outerOutgoing = outerEdges.filter(
    (edge) => edge.getSourceCellId() === subsystemNode.id,
  )
  const outerIncomingByInNodeId = new Map<string, Edge>()
  for (const edge of outerIncoming) {
    const targetPortId = edge.getTargetPortId()
    const inNode = targetPortId ? ioNodeByPortId.get(targetPortId) : undefined
    if (inNode?.id) outerIncomingByInNodeId.set(inNode.id, edge)
  }

  const targetUpdates: {
    edge: Edge
    target: { cell: string; port: string }
  }[] = []
  const sourceUpdates: {
    edge: Edge
    source: EdgeProperties['source']
  }[] = []
  const extraFanoutEdgeSpecs: EdgeProperties[] = []
  const danglingOuterEdges: Edge[] = []

  for (const edge of outerIncoming) {
    const targetPortId = edge.getTargetPortId()
    const inNode = targetPortId ? ioNodeByPortId.get(targetPortId) : undefined
    const targets: { cell: string; port: string }[] = []
    if (inNode?.id) {
      for (const innerEdge of innerEdges) {
        const targetId = getEdgeEndpointId(innerEdge.target)
        const innerTargetPort = getEdgeEndpointPortId(innerEdge.target)
        if (!targetId || !innerTargetPort || !innerNodeById.has(targetId))
          continue
        if (traceInternalSource(innerEdge)?.nodeId === inNode.id) {
          targets.push({ cell: targetId, port: innerTargetPort })
        }
      }
    }

    if (targets.length === 0) {
      danglingOuterEdges.push(edge)
      continue
    }

    targetUpdates.push({ edge, target: targets[0] })
    const baseSource = edge.getSource()
    const sourceCell = edge.getSourceCell()
    const sourcePortId = edge.getSourcePortId()
    let trunkId: string | undefined
    if (sourceCell?.isNode() && sourcePortId) {
      const portKey = `${sourceCell.id}:${sourcePortId}`
      trunkId = trunkByOutputPort.get(portKey)
      if (!trunkId) {
        trunkId = edge.id
        trunkByOutputPort.set(portKey, edge.id)
      }
    }
    const edgeAttrs = edge.getAttrs()
    for (let index = 1; index < targets.length; index += 1) {
      const branchSource: EdgeProperties['source'] = trunkId
        ? {
            cell: trunkId,
            anchor: { name: 'ratio', args: { ratio: 0.5 } },
          }
        : baseSource
      extraFanoutEdgeSpecs.push({
        id: StringExt.uuid(),
        shape: 'edge',
        source: branchSource,
        target: targets[index],
        router: { name: 'manhattan', args: { step: GRAPH_GRID } },
        ...formalLinkAttrs,
        attrs: {
          ...formalLinkAttrs.attrs,
          line: {
            ...formalLinkAttrs.attrs.line,
            ...(edgeAttrs?.line ? structuredClone(edgeAttrs.line) : undefined),
            ...(trunkId ? { sourceMarker: null } : undefined),
          },
          ...(edgeAttrs?.wrap && { wrap: structuredClone(edgeAttrs.wrap) }),
        },
        ...(edge.getData() !== undefined && {
          data: structuredClone(edge.getData()),
        }),
      })
    }
  }

  for (const edge of outerOutgoing) {
    const sourcePortId = edge.getSourcePortId()
    const outNode = sourcePortId ? ioNodeByPortId.get(sourcePortId) : undefined
    const feeder = outNode?.id
      ? innerEdges.find(
          (innerEdge) => getEdgeEndpointId(innerEdge.target) === outNode.id,
        )
      : undefined
    const src = feeder ? traceInternalSource(feeder) : undefined
    if (src && innerNodeById.has(src.nodeId)) {
      const portKey = `${src.nodeId}:${src.portId}`
      const trunkId = trunkByOutputPort.get(portKey)
      if (trunkId) {
        sourceUpdates.push({
          edge,
          source: {
            cell: trunkId,
            anchor: { name: 'ratio', args: { ratio: 0.5 } },
          },
        })
      } else {
        trunkByOutputPort.set(portKey, edge.id)
        sourceUpdates.push({
          edge,
          source: { cell: src.nodeId, port: src.portId },
        })
      }
    } else if (src && ioNodeById.has(src.nodeId)) {
      const inEdge = outerIncomingByInNodeId.get(src.nodeId)
      if (inEdge) {
        const inSourceCell = inEdge.getSourceCell()
        const inSourcePortId = inEdge.getSourcePortId()
        if (inSourceCell?.isNode() && inSourcePortId) {
          const portKey = `${inSourceCell.id}:${inSourcePortId}`
          const trunkId = trunkByOutputPort.get(portKey)
          if (trunkId) {
            sourceUpdates.push({
              edge,
              source: {
                cell: trunkId,
                anchor: { name: 'ratio', args: { ratio: 0.5 } },
              },
            })
          } else {
            trunkByOutputPort.set(portKey, edge.id)
            sourceUpdates.push({
              edge,
              source: { cell: inSourceCell.id, port: inSourcePortId },
            })
          }
        } else {
          sourceUpdates.push({ edge, source: inEdge.getSource() })
        }
      } else {
        danglingOuterEdges.push(edge)
      }
    } else {
      danglingOuterEdges.push(edge)
    }
  }

  const promotedIds = subGraph.childrenIds
  const removedSubsystemHistory = captureSubGraphHistory([subsystemNode])
  const nextSubGraphs = { ...subGraphs }
  for (const childId of promotedIds) {
    shiftSubsystemTreeDepth(childId, -1, subGraphs, nextSubGraphs)
    if (nextSubGraphs[childId]) {
      nextSubGraphs[childId] = {
        ...nextSubGraphs[childId],
        parentId: currentGraphId,
        ...(renamedSubsystems.has(childId)
          ? { name: renamedSubsystems.get(childId)! }
          : {}),
      }
    }
  }
  nextSubGraphs[currentGraphId] = {
    ...currentItem,
    childrenIds: [
      ...currentItem.childrenIds.filter((id) => id !== subsystemNode.id),
      ...promotedIds,
    ],
  }
  delete nextSubGraphs[subsystemNode.id]

  const createdNodes = innerNodes.map((node) => graph.createNode(node))
  const createdInnerEdges = normalizedInnerEdges.map((edge) =>
    graph.createEdge(edge),
  )
  const createdExtraEdges = extraFanoutEdgeSpecs.map((edge) =>
    graph.createEdge(edge),
  )
  const reconnectedEdges = Array.from(
    new Set([
      ...targetUpdates.map((item) => item.edge),
      ...sourceUpdates.map((item) => item.edge),
    ]),
  )

  graph.startBatch('unmerge-subsystem')
  try {
    graph.cleanSelection()
    captureEdgeRoutes(graph, reconnectedEdges)
    useSubGraphStore.setState({ subGraphs: nextSubGraphs })
    const promotedSubGraphHistory = promotedIds.length
      ? captureSubGraphHistory(
          createdNodes.filter((node) => promotedIds.includes(node.id)),
        )
      : undefined
    graph.model.addCells(
      [...createdNodes, ...createdInnerEdges, ...createdExtraEdges],
      {
        ignore: true,
        ...(promotedSubGraphHistory
          ? { [SUBGRAPH_HISTORY_OPTION]: promotedSubGraphHistory }
          : {}),
      },
    )
    for (const { edge, target } of targetUpdates) {
      edge.setTarget(target, { ignore: true })
    }
    for (const { edge, source } of sourceUpdates) {
      edge.setSource(source, { ignore: true })
      const sourceCell = edge.getSourceCell()
      if (sourceCell?.isEdge()) {
        const trunkZ = sourceCell.getZIndex()
        const edgeZ = edge.getZIndex()
        if (trunkZ !== undefined && edgeZ !== undefined && trunkZ >= edgeZ) {
          sourceCell.setZIndex(edgeZ - 1, { ignore: true })
        }
        edge.setVertices([], { ignore: true })
      }
      syncEdgeAppearance(edge)
    }
    graph.removeCells([subsystemNode, ...danglingOuterEdges], {
      ignore: true,
      historyAction: UNMERGE_SUBSYSTEM_ACTION,
      [SUBGRAPH_HISTORY_OPTION]: removedSubsystemHistory,
    })
    invalidateSubsystemSnapshot(subsystemNode.id)
    useSubSystemTabStore.getState().removeHistory([subsystemNode.id])
    flushGraphRendering(graph)
    const edgesToRoute = [
      ...reconnectedEdges,
      ...createdExtraEdges,
      ...createdInnerEdges.filter((edge) => rewrittenInnerEdgeIds.has(edge.id)),
    ]
    if (edgesToRoute.length) {
      routeEdgesImmediately(graph, edgesToRoute, { reason: 'subsystem' })
      flushGraphRendering(graph)
    }
    if (createdNodes.length > 0) {
      graph.resetSelection(createdNodes)
    }
    useSubGraphStore.getState().syncGraph(captureCommittedGraph(graph))
    useSubGraphStore.getState().recomputeDirty()
  } finally {
    graph.stopBatch('unmerge-subsystem')
  }
}

/**
 * 同步子系统外层端口与内部 IO 节点
 * 内部 InPort/OutPort 数量决定外层端口数量，端口 label 与内部 IO label 保持一致。
 */
function createPortsByLabels(
  side: IOPortSide,
  labels: IOPortLabel[],
  previousPorts: PortMetadata[],
  detachedPortIds: ReadonlyMap<string, string>,
): PortMetadata[] {
  const prefix = side === 'in' ? 'i' : 'o'
  const previous = previousPorts.filter(
    (port) => commonService.getPortGroup(port) === side,
  )
  const previousIds = new Set(previous.map((port) => port.id))
  const usedIds = new Set([...previousIds, ...detachedPortIds.values()])
  let index = 1
  const ports = labels.map(({ id, label }) => {
    const oldPort =
      previous.find((port) => port.ioNodeId === id) ??
      previous.find((port) => {
        const markup = port.label?.markup as MarkupJSONMarkup | undefined
        return !port.ioNodeId && markup?.textContent === label
      })
    const detachedId = detachedPortIds.get(id)
    let portId =
      oldPort?.id ?? (previousIds.has(detachedId) ? undefined : detachedId)
    if (!portId) {
      while (usedIds.has(`${prefix}${index}`)) index += 1
      portId = `${prefix}${index++}`
    }
    return {
      ...oldPort,
      id: portId,
      group: side,
      ioNodeId: id,
      label: {
        markup: {
          tagName: 'text',
          selector: 'text',
          textContent: label,
        },
      },
    }
  })
  return ports.sort((a, b) =>
    a.id.localeCompare(b.id, undefined, { numeric: true }),
  )
}

//返回一个 ports 已按 IO labels 同步后的 NodeProperties
function withSyncedSubsystemPorts(
  subsystem: NodeProperties,
  labels: IOLabels,
  previousPorts = getPortsByGroup(subsystem) ?? [],
  detachedPortIds: ReadonlyMap<string, string> = new Map(),
): NodeProperties {
  const inPorts = createPortsByLabels(
    'in',
    labels.in,
    previousPorts,
    detachedPortIds,
  )
  const outPorts = createPortsByLabels(
    'out',
    labels.out,
    previousPorts,
    detachedPortIds,
  )
  const currentGroups = Array.isArray(subsystem.ports)
    ? undefined
    : subsystem.ports?.groups
  const portColors = Object.fromEntries(
    Object.entries(currentGroups ?? {}).flatMap(([name, group]) => {
      const side = commonService.getPortGroup({ group: name })
      const fill = group.attrs?.portBody?.fill
      return !side || fill === undefined
        ? []
        : [[side, { attrs: { portBody: { fill } } }]]
    }),
  )

  const maxPortCount = Math.max(inPorts.length, outPorts.length, 1)
  const requiredHeight = maxPortCount * 20 + 20
  const currentHeight = subsystem.size?.height ?? 0
  const size =
    currentHeight < requiredHeight
      ? { width: subsystem.size?.width ?? 100, height: requiredHeight }
      : subsystem.size

  return {
    ...subsystem,
    ...(size !== undefined && { size }),
    ports: {
      groups: ObjectExt.merge({}, subsystemIOGroups, portColors),
      items: [...inPorts, ...outPorts],
    },
  }
}

function rememberEntryIO(graph: Graph, item: SubGraphMap[string]) {
  if (!item.parentId) {
    subsystemEntryIO.delete(graph)
    return
  }
  subsystemEntryIO.set(graph, {
    id: item.id,
    nodes: getIONodes(item.graphJson.cells),
  })
}

function getDetachedSubsystemPort(terminal: StoredTerminal) {
  return terminal && typeof terminal === 'object'
    ? (terminal as { detachedSubsystemPort?: DetachedSubsystemPort })
        .detachedSubsystemPort
    : undefined
}

// 子系统端口处理入口
function applySubsystemPortsByLabels(subsystemNode: Node, labels: IOLabels) {
  const subsystem = withSyncedSubsystemPorts(
    subsystemNode.toJSON() as NodeProperties,
    labels,
  )
  subsystemNode.prop('ports', subsystem.ports)
  commonService.resize(subsystemNode)
}

function queueSubsystemPortRoutes(
  graph: Graph,
  layerId: string,
  ids: string[],
) {
  if (!ids.length) return
  const layers = pendingSubsystemPortRoutes.get(graph) ?? new Map()
  const edges = layers.get(layerId) ?? new Set<string>()
  ids.forEach((id) => edges.add(id))
  layers.set(layerId, edges)
  pendingSubsystemPortRoutes.set(graph, layers)
}

function routePendingSubsystemPortEdges(
  graph: Graph,
  layerId: string,
  preserveVertices = false,
) {
  const layers = pendingSubsystemPortRoutes.get(graph)
  if (!layers?.has(layerId)) return
  const routing = getRoutingSession(graph)
  void (async () => {
    await ensureRoutingReady()
    await routing.promise
    const store = useSubGraphStore.getState()
    if (
      routing.disposed ||
      store.currentGraphId !== layerId ||
      pendingSubsystemPortRoutes.get(graph) !== layers
    )
      return
    const ids = layers.get(layerId)
    if (!ids) return
    const edges = [...ids]
      .map((id) => graph.getCellById(id))
      .filter((cell): cell is Edge => cell?.isEdge() === true)
    if (!edges.length) {
      layers.delete(layerId)
      return
    }
    const historyEnabled = graph.isHistoryEnabled()
    graph.disableHistory()
    try {
      flushGraphRendering(graph)
      routeEdgesImmediately(graph, edges, { reason: 'ports', preserveVertices })
      flushGraphRendering(graph)
    } finally {
      if (historyEnabled) graph.enableHistory()
    }
    layers.delete(layerId)
    store.syncGraph(captureCommittedGraph(graph))
    store.recomputeDirty()
  })().catch((error: unknown) => console.error(error))
}

function usesMovedPort(
  edge: Edge,
  movedPorts: ReadonlyMap<string, ReadonlySet<string>>,
) {
  const dependencies = new Set([edge])
  for (const current of dependencies) {
    const source = current.getSourceCell()
    const target = current.getTargetCell()
    if (
      (source && movedPorts.get(source.id)?.has(current.getSourcePortId())) ||
      (target && movedPorts.get(target.id)?.has(current.getTargetPortId()))
    )
      return true
    if (source?.isEdge()) dependencies.add(source)
    if (target?.isEdge()) dependencies.add(target)
  }
  return false
}

function routeReplayedSubsystemPortEdges(
  graph: Graph,
  commands: HistoryCommands | undefined,
) {
  if (!commands) return
  const ids = new Set<string>()
  for (const command of Array.isArray(commands) ? commands : [commands]) {
    const movedPorts = movedPortsByHistoryCommand.get(command)
    if (!movedPorts || !command.data.id) continue
    const edge = graph.getCellById(command.data.id)
    if (edge?.isEdge() && usesMovedPort(edge, movedPorts)) ids.add(edge.id)
  }
  if (!ids.size) return
  const { currentGraphId } = useSubGraphStore.getState()
  queueSubsystemPortRoutes(graph, currentGraphId, [...ids])
  routePendingSubsystemPortEdges(graph, currentGraphId, true)
}

function syncSubsystemPortCells(
  graph: Graph,
  parentCells: CellProperties[],
  subsystemId: string,
  childCells: CellProperties[],
  previousIO: NodeProperties[] = [],
  parentHistory?: LayerHistory,
) {
  const labels = validateIOLabels(childCells)
  if (!labels) return
  const previous = parentCells.find(
    (cell) => cell.shape !== 'edge' && cell.id === subsystemId,
  ) as NodeProperties | undefined
  if (!previous) return
  const previousPorts = (getPortsByGroup(previous) ?? []).map((port) => {
    if (port.ioNodeId) return port
    const side = commonService.getPortGroup(port)
    if (!side) return port
    const markup = port.label?.markup as MarkupJSONMarkup | undefined
    const origin = previousIO.find(
      (node) =>
        isIOCell(node, side) && node.attrs?.label?.text === markup?.textContent,
    )
    return origin?.id ? { ...port, ioNodeId: origin.id } : port
  })
  const detachedPortIds = new Map<string, string>()
  for (const cell of parentCells) {
    if (cell.shape !== 'edge') continue
    const { source, target } = cell as EdgeProperties
    for (const terminal of [source, target]) {
      const detached = getDetachedSubsystemPort(terminal)
      if (detached?.subsystemId === subsystemId && detached.portId) {
        detachedPortIds.set(detached.ioNodeId, detached.portId)
      }
    }
  }
  const subsystem = withSyncedSubsystemPorts(
    previous,
    labels,
    previousPorts,
    detachedPortIds,
  )
  const previousNode = graph.createNode(previous)
  const nextNode = graph.createNode(subsystem)
  const ports = getPortsByGroup(subsystem) ?? []
  const portsById = new Map(ports.map((port) => [port.id, port]))
  const portGeometry = new Map<string, PortRouteGeometry>()
  const movedPortIds = new Set<string>()
  for (const { id } of ports) {
    if (!id) continue
    const next = getPortRouteGeometry(nextNode, id)
    if (!next) continue
    portGeometry.set(id, next)
    const before = getPortRouteGeometry(previousNode, id)
    if (before && !isEqual(before.point, next.point)) movedPortIds.add(id)
  }
  const routeIds: string[] = []
  const detachedTerminals = new Map<string, StoredTerminal>()
  for (const { id, ioNodeId } of previousPorts) {
    if (!id) continue
    const next = portsById.get(id)
    if (next && (!ioNodeId || next.ioNodeId === ioNodeId)) continue
    const geometry = getPortRouteGeometry(previousNode, id)
    if (!geometry) continue
    const terminal = {
      ...geometry.point,
      ...(typeof ioNodeId === 'string' && {
        detachedSubsystemPort: { subsystemId, ioNodeId, portId: id },
      }),
    }
    detachedTerminals.set(id, terminal)
  }

  function syncTerminal(terminal: StoredTerminal): StoredTerminal {
    if (!terminal || typeof terminal !== 'object') return terminal
    const detached = getDetachedSubsystemPort(terminal)
    if (detached?.subsystemId === subsystemId) {
      const port = ports.find((port) => port.ioNodeId === detached.ioNodeId)
      return port ? { cell: subsystemId, port: port.id } : terminal
    }
    if ('cell' in terminal && terminal.cell === subsystemId && terminal.port) {
      return detachedTerminals.get(terminal.port) ?? terminal
    }
    return terminal
  }

  const isConnected = (terminal: StoredTerminal) =>
    typeof terminal === 'string' ||
    !!(terminal && 'cell' in terminal && terminal.cell)

  function syncEdgeTerminals(edge: EdgeProperties): EdgeProperties {
    const source = syncTerminal(edge.source)
    const target = syncTerminal(edge.target)
    if (source === edge.source && target === edge.target) return edge
    const attrs = getEdgeAppearanceAttrs(
      isConnected(source),
      isConnected(target),
      edge.data?.lineStyle,
    )
    return {
      ...edge,
      source,
      target,
      attrs: {
        ...edge.attrs,
        wrap: { ...edge.attrs?.wrap, ...attrs.wrap },
        line: { ...edge.attrs?.line, ...attrs.line },
      },
    }
  }

  function updatedPortDirection(
    terminal: StoredTerminal,
    before: StoredTerminal,
  ) {
    if (
      terminal &&
      typeof terminal === 'object' &&
      'cell' in terminal &&
      terminal.cell === subsystemId &&
      terminal.port &&
      (terminal !== before || movedPortIds.has(terminal.port))
    ) {
      return portGeometry.get(terminal.port)?.direction
    }
  }

  // 同步父图历史中尚未回放的端点，保留断开时位置和子图 IO 身份。
  if (parentHistory) {
    for (const command of [
      ...parentHistory.undoStack,
      ...parentHistory.redoStack,
    ].flat()) {
      const { data } = command
      if (
        movedPortIds.size &&
        (('props' in data && data.edge) ||
          ('key' in data &&
            ['source', 'target', 'vertices', 'router'].includes(data.key)))
      ) {
        // 保留受端口移动影响的历史路由，回放时按当前端口布局校正。
        const movedPorts = movedPortsByHistoryCommand.get(command) ?? new Map()
        const previousIds = movedPorts.get(subsystemId)
        movedPorts.set(
          subsystemId,
          previousIds
            ? new Set([...previousIds, ...movedPortIds])
            : movedPortIds,
        )
        movedPortsByHistoryCommand.set(command, movedPorts)
      }
      if ('props' in data && data.edge) {
        data.props = syncEdgeTerminals(data.props)
      } else if (
        'key' in data &&
        (data.key === 'source' || data.key === 'target')
      ) {
        const { key } = data
        data.prev[key] = syncTerminal(data.prev[key])
        data.next[key] = syncTerminal(data.next[key])
      }
    }
  }

  const cells = parentCells.map((cell) => {
    if (cell === previous)
      return isEqual(subsystem.ports, previous.ports) &&
        isEqual(subsystem.size, previous.size)
        ? previous
        : subsystem
    if (cell.shape !== 'edge') return cell
    const edge = cell as EdgeProperties
    const next = syncEdgeTerminals(edge)
    const startDirection = updatedPortDirection(next.source, edge.source)
    const endDirection = updatedPortDirection(next.target, edge.target)
    const needsRoute = Boolean(startDirection || endDirection)
    if (!needsRoute) return next
    if (edge.id && isConnected(next.source) && isConnected(next.target)) {
      routeIds.push(edge.id)
    }
    return {
      ...next,
      // 父图加载时先保证端口引线正交，随后由 libavoid 完成重排。
      data: {
        ...edge.data,
        routingMode:
          edge.data?.routingMode ??
          (edge.vertices?.length && !edge.router ? 'manual' : 'auto'),
      },
      router: {
        name: 'manhattan',
        args: {
          step: GRAPH_GRID,
          ...(typeof edge.router === 'object' &&
            edge.router?.name === 'manhattan' &&
            edge.router.args),
          ...(startDirection && { startDirections: [startDirection] }),
          ...(endDirection && { endDirections: [endDirection] }),
        },
      },
    }
  })
  return { cells, routeIds }
}

// 子系统内部 IO 节点与外层端口同步
function syncParentSubsystemPorts(graph: Graph): boolean {
  const { currentGraphId, subGraphs, syncGraph } = useSubGraphStore.getState()
  const parentId = subGraphs[currentGraphId]?.parentId
  if (!parentId) return true

  syncGraph(captureCommittedGraph(graph))
  const latestSubGraphs = useSubGraphStore.getState().subGraphs
  const parentItem = latestSubGraphs[parentId]
  const entry = subsystemEntryIO.get(graph)
  const updated = syncSubsystemPortCells(
    graph,
    parentItem.graphJson.cells,
    currentGraphId,
    latestSubGraphs[currentGraphId].graphJson.cells,
    entry?.id === currentGraphId ? entry.nodes : [],
    layerHistoryStacks.get(parentId),
  )
  if (!updated) return false

  useSubGraphStore.setState({
    subGraphs: {
      ...latestSubGraphs,
      [parentId]: {
        ...parentItem,
        graphJson: {
          ...parentItem.graphJson,
          cells: updated.cells,
        },
      },
    },
  })
  queueSubsystemPortRoutes(graph, parentId, updated.routeIds)
  return true
}

function syncReplayedSubsystemPorts(
  graph: Graph,
  previousSubGraphs: SubGraphMap,
  restoredIO: Record<string, NodeProperties[]>,
) {
  if (Object.keys(restoredIO).length === 0) return
  const { currentGraphId, subGraphs, recomputeDirty } =
    useSubGraphStore.getState()
  const liveGraphJson = captureCommittedGraph(graph)
  const nextSubGraphs = {
    ...subGraphs,
    [currentGraphId]: {
      ...subGraphs[currentGraphId],
      graphJson: liveGraphJson,
    },
  }
  const changedParents = new Set<string>()
  for (const [subsystemId, previousIO] of Object.entries(restoredIO)) {
    const child = subGraphs[subsystemId]
    const parentId = child?.parentId
    if (!parentId || previousSubGraphs[subsystemId]?.parentId === parentId)
      continue
    const parent = nextSubGraphs[parentId]
    const previousCells = parent.graphJson.cells
    const currentIO = getIONodes(child.graphJson.cells)
    const ioKey = (node: NodeProperties) => [
      node.id,
      node.data?.blockType,
      node.attrs?.label?.text,
    ]
    const previousShell = previousCells.find(
      (cell) => cell.id === subsystemId && cell.shape !== 'edge',
    ) as NodeProperties | undefined
    if (!previousShell) continue
    const previousPorts = getPortsByGroup(previousShell) ?? []
    if (
      isEqual(previousIO.map(ioKey), currentIO.map(ioKey)) &&
      previousPorts.length === currentIO.length &&
      currentIO.every((node) =>
        previousPorts.some((port) => {
          const label = port.label?.markup as MarkupJSONMarkup | undefined
          return (
            commonService.getPortGroup(port) ===
              (isIOCell(node, 'in') ? 'in' : 'out') &&
            label?.textContent === node.attrs?.label?.text &&
            (!port.ioNodeId || port.ioNodeId === node.id)
          )
        }),
      )
    ) {
      continue
    }
    const updated = syncSubsystemPortCells(
      graph,
      previousCells,
      subsystemId,
      child.graphJson.cells,
      previousIO,
    )
    if (
      !updated ||
      updated.cells.every((cell, index) => cell === previousCells[index])
    )
      continue
    nextSubGraphs[parentId] = {
      ...parent,
      graphJson: { ...parent.graphJson, cells: updated.cells },
    }
    queueSubsystemPortRoutes(graph, parentId, updated.routeIds)
    changedParents.add(parentId)
  }
  if (changedParents.size === 0) return

  if (changedParents.has(currentGraphId)) {
    const next = nextSubGraphs[currentGraphId]
    const options = {
      ignore: true,
      undo: false,
      routingWrite: true,
      rewrite: true,
    }
    next.graphJson.cells.forEach((cell, index) => {
      if (cell === liveGraphJson.cells[index] || !cell.id) return
      const live = graph.getCellById(cell.id)
      if (live?.isEdge()) {
        const edge = cell as EdgeProperties
        const previous = liveGraphJson.cells[index] as EdgeProperties
        if (edge.source !== previous.source)
          live.setProp('source', edge.source, options)
        if (edge.target !== previous.target)
          live.setProp('target', edge.target, options)
        if (edge.router !== previous.router)
          live.setProp('router', edge.router, options)
        if (edge.data !== previous.data)
          live.setProp('data', edge.data, options)
        if (edge.attrs !== previous.attrs) {
          live.attr('line', edge.attrs?.line, options)
          live.attr('wrap', edge.attrs?.wrap, options)
        }
      } else if (live?.isNode()) {
        live.setProp('ports', (cell as NodeProperties).ports, options)
      }
    })
    nextSubGraphs[currentGraphId] = {
      ...next,
      graphJson: captureCommittedGraph(graph),
    }
  }
  useSubGraphStore.setState({ subGraphs: nextSubGraphs })
  recomputeDirty()
  routePendingSubsystemPortEdges(graph, currentGraphId)
  for (const id of changedParents) {
    const { graphJson, parentId } = nextSubGraphs[id]
    if (!parentId) continue
    void syncParentSubsystemSnapshot(id, graphJson, graph).catch(
      (error: unknown) => {
        console.error(error)
        void message.error('子系统缩略图生成失败')
      },
    )
  }
}

function createSubsystemServiceInternal() {
  return {
    changeGraphView,
    loadEntryGraphModel,
    mergeToSubsystem,
    unmergeSubsystem,
    hasSubsystemMask,
    scheduleParentSubsystemPortSync,
    cancelParentSubsystemPortSync,
    routeReplayedSubsystemPortEdges,
    syncReplayedSubsystemPorts,
    getSubsystemHistoryIO,
    syncParentSubsystemSnapshot,
    invalidateSubsystemSnapshot,
    isSubsystemContentPreviewEnabled,
    toggleSubsystemContentPreview,
    getSubsystemImageChange,
    replaySubsystemImage,
    addSubsystemImage,
    removeSubsystemImage,
    withSyncedSubsystemPorts,
    assignUniqueIOLabel,
  }
}

let subsystemServiceInstance:
  | ReturnType<typeof createSubsystemServiceInternal>
  | undefined

function createSubsystemService() {
  return (subsystemServiceInstance ??= createSubsystemServiceInternal())
}

export {
  MERGE_SUBSYSTEM_ACTION,
  UNMERGE_SUBSYSTEM_ACTION,
  createSubsystemService,
}
export type { ChangeGraphViewOptions }
