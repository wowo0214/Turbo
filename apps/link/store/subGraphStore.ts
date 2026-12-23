import { StringExt } from '@antv/x6'
import { cloneDeep, isEqual } from 'lodash-es'
import { create } from 'zustand'
import { ROOT_GRAPH_ID } from '@/assets/constant'
import {
  buildSubsystemMarkup,
  maskArrowAttrs,
  MASK_SELECTOR,
} from '@/assets/x6Model'
import { captureCommittedGraph } from '@/lib/graph/edge/committed-graph'
import { validateLadderModel, withLadderCapabilities } from '@/lib/ladder/block'
import { useInterpreterStore } from '@/store/interpreterStore'
import type {
  EntryGraphModel,
  GraphJSON,
  SubGraphItem,
  SubGraphMap,
} from '@/lib/schemas/graph-model'
import type { InterpreterConfig } from '@/store/interpreterStore'
import type {
  Cell,
  CellProperties,
  Graph,
  Node,
  NodeProperties,
} from '@antv/x6'

/**
 * @description 子系统全局数据 Store
 */
interface SubGraphStore {
  catalogVersion?: number
  // 模型名称
  modelName: string
  hideAutomaticModuleNames: boolean
  setHideAutomaticModuleNames: (hidden: boolean) => void
  // 当前模型是否与保存快照不同
  isDirty: boolean
  // 最近一次保存的模型快照
  savedSnapshot: EntryGraphModel
  savedConfig: InterpreterConfig
  // 当前所在的Graph ID
  currentGraphId: string
  // 从根Graph到当前Graph的路径ID列表
  currentPathIds: string[]
  // Entry Graph ID
  rootId: typeof ROOT_GRAPH_ID
  // 所有subGraph的信息
  subGraphs: SubGraphMap
  // 导出EntryGraphModel
  exportEntryGraphModel: () => EntryGraphModel
  // 根据保存快照重算修改状态
  recomputeDirty: () => void
  // 将当前模型标记为已保存
  markSaved: (content?: {
    graphModel: EntryGraphModel
    config: InterpreterConfig
  }) => void
  // 同步当前Layer Graph数据
  syncGraph: (graphJson: GraphJSON) => void
  // 同步新增SubGraph数据
  syncSubGraph: (
    subGraphNode: Node,
    action: 'add' | 'delete',
    initialGraphJson?: GraphJSON,
  ) => boolean
  // 同步子系统展示名称
  syncSubGraphName: (subGraphId: string, name: string) => void
  // 添加 mask 工具
  addMaskToSubsystem: (node: Node) => void
}

interface CreateSubGraphItemOptions {
  /** 指定 id，仅 GraphJSON 重载生效；Node 重载始终使用 node.id */
  id?: string
  /** 覆盖默认名称 */
  name?: string
  /** 初始子系统 id 集合，默认空集 */
  childrenIds?: string[]
  /** Node 注册为子系统时使用的初始内部图 */
  graphJson?: GraphJSON
}

interface SubGraphHistoryPayload {
  items: SubGraphMap
  parentChildrenIds: Record<string, string[]>
  ioBySubsystem?: Record<string, NodeProperties[]>
}

const SUBGRAPH_HISTORY_OPTION = 'subGraphHistory'

/**
 * 子系统封装的Block同步函数
 * @arg subGraphNode 子系统节点
 * GraphJson 生成子系统
 * @arg graphJson 需要转化为子系统的Graph JSON数据
 * @param options : CreateSubGraphItemOptions
 * @returns subGraphItem
 */
function createSubGraphItem(
  subGraphNode: Node,
  options?: CreateSubGraphItemOptions,
): SubGraphItem
function createSubGraphItem(
  graphJson: GraphJSON,
  options?: CreateSubGraphItemOptions,
): SubGraphItem
function createSubGraphItem(
  arg: Node | GraphJSON,
  options: CreateSubGraphItemOptions = {},
): SubGraphItem {
  const { currentGraphId, subGraphs } = useSubGraphStore.getState()
  const deep = subGraphs[currentGraphId].deep + 1
  // 默认值
  const {
    id = StringExt.uuid(),
    name = 'New Subsystem',
    childrenIds = [],
    graphJson: initialGraphJson,
  } = options
  // Node
  if ('isNode' in arg && arg.isNode()) {
    const graphJson = cloneSubGraphJson(initialGraphJson)
    const nestedSubGraphs = collectNestedSubGraphs(graphJson, arg.id, deep + 1)
    return {
      id: arg.id,
      name: arg.attr<string>('label/text') || 'Subsystem',
      deep,
      parentId: currentGraphId,
      // Test
      childrenIds: childrenIds.length
        ? childrenIds
        : Object.values(nestedSubGraphs)
            .filter((subGraph) => subGraph.parentId === arg.id)
            .map((subGraph) => subGraph.id),
      graphJson,
    }
  }
  // GraphJSON
  return {
    id: id,
    name: name,
    deep,
    parentId: currentGraphId,
    childrenIds,
    graphJson: arg,
  }
}

function remapSubsystemPortOrigins(
  ports: NodeProperties['ports'],
  ids: ReadonlyMap<string, string>,
): NodeProperties['ports'] {
  const items = Array.isArray(ports) ? ports : ports?.items
  if (!items?.some((port) => ids.has(port.ioNodeId))) return ports
  const remapped = items.map((port) => {
    const ioNodeId = ids.get(port.ioNodeId)
    return ioNodeId ? { ...port, ioNodeId } : port
  })
  return Array.isArray(ports) ? remapped : { ...ports, items: remapped }
}

function remapDetachedSubsystemPort<T>(
  terminal: T,
  ids?: ReadonlyMap<string, string>,
): T {
  if (
    !terminal ||
    typeof terminal !== 'object' ||
    !('detachedSubsystemPort' in terminal)
  )
    return terminal
  const { detachedSubsystemPort, ...point } = terminal as T & {
    detachedSubsystemPort: {
      subsystemId: string
      ioNodeId: string
      portId?: string
    }
  }
  const subsystemId = ids?.get(detachedSubsystemPort.subsystemId)
  const ioNodeId = ids?.get(detachedSubsystemPort.ioNodeId)
  return (
    subsystemId && ioNodeId
      ? {
          ...point,
          detachedSubsystemPort: {
            ...detachedSubsystemPort,
            subsystemId,
            ioNodeId,
          },
        }
      : point
  ) as T
}

/** 复制子系统图层并重写内部图元引用。 */
function cloneSubGraphJson(
  graphJson?: GraphJSON,
  mappedIds?: Map<string, string>,
): GraphJSON {
  const next = JSON.parse(
    JSON.stringify(graphJson ?? ({ cells: [] } as GraphJSON)),
  ) as GraphJSON
  const cells = next.cells ?? []
  const idMap = mappedIds ?? new Map<string, string>()
  cells.forEach((cell) => {
    if (cell.id && !idMap.has(cell.id)) idMap.set(cell.id, StringExt.uuid())
  })

  cells.forEach((cell) => {
    if (cell.id) cell.id = idMap.get(cell.id) ?? cell.id
    if (cell.parent) cell.parent = idMap.get(cell.parent) ?? cell.parent
    if ('children' in cell && Array.isArray(cell.children)) {
      cell.children = cell.children.map((id) => idMap.get(id) ?? id)
    }
    if (cell.data?.graphJson) {
      cell.data.graphJson = cloneSubGraphJson(cell.data.graphJson, idMap)
    }
    if (cell.shape === 'edge') {
      if (typeof cell.source === 'string') {
        cell.source = idMap.get(cell.source) ?? cell.source
      } else if (cell.source?.cell) {
        cell.source = {
          ...cell.source,
          cell: idMap.get(cell.source.cell) ?? cell.source.cell,
        }
      }

      if (typeof cell.target === 'string') {
        cell.target = idMap.get(cell.target) ?? cell.target
      } else if (cell.target?.cell) {
        cell.target = {
          ...cell.target,
          cell: idMap.get(cell.target.cell) ?? cell.target.cell,
        }
      }
      cell.source = remapDetachedSubsystemPort(cell.source, idMap)
      cell.target = remapDetachedSubsystemPort(cell.target, idMap)
    } else if (cell.ports) {
      cell.ports = remapSubsystemPortOrigins(cell.ports, idMap)
    }
  })

  return next
}

/**
 * 收集 graphJson 中直接/嵌套的子系统图层
 * @param graphJson 待扫描的 graphJson
 * @param parentId 当前 graphJson 所属的子系统 id
 * @param deep 子系统深度
 * @returns 子系统 id -> 子系统图层
 * @author codex
 */
function collectNestedSubGraphs(
  graphJson: GraphJSON,
  parentId: string,
  deep: number,
): SubGraphMap {
  const result: SubGraphMap = {}
  const cells = graphJson.cells ?? []

  cells.forEach((cell) => {
    if (
      cell.shape === 'edge' ||
      cell.data?.blockType !== 'Subsystem' ||
      !cell.id
    )
      return

    const childGraphJson = cell.data.graphJson ?? ({ cells: [] } as GraphJSON)
    const nestedSubGraphs = collectNestedSubGraphs(
      childGraphJson,
      cell.id,
      deep + 1,
    )
    const text = cell.attrs?.label?.text
    result[cell.id] = {
      id: cell.id,
      name: typeof text === 'string' && text ? text : 'Subsystem',
      deep,
      parentId,
      childrenIds: Object.values(nestedSubGraphs)
        .filter((subGraph) => subGraph.parentId === cell.id)
        .map((subGraph) => subGraph.id),
      graphJson: childGraphJson,
    }
    Object.assign(result, nestedSubGraphs)
  })

  return result
}
/**
 *
 * @param subGraphs subGraphs Records
 * @param subGraphId 建立的目标subGraph节点Id
 * @returns path: rootId -> subGraphId
 */
function buildPaths(subGraphs: SubGraphMap, subGraphId: string) {
  const pathIds = [subGraphId]
  let parentId = subGraphs[subGraphId].parentId
  while (parentId) {
    pathIds.unshift(parentId)
    parentId = subGraphs[parentId].parentId
  }
  return pathIds
}
const DEFAULT_MODEL_NAME = '实验二-系统稳态误差分析'

// 压缩 JSON
function zipGraphModelJson(obj: EntryGraphModel): EntryGraphModel {
  function zip(val: unknown): unknown {
    if (Array.isArray(val)) return val.map(zip)
    if (val !== null && typeof val === 'object') {
      const record = val as { kind?: string; program?: { kind?: string } }
      if (record.kind === 'ladder' || record.program?.kind === 'ladder') {
        return structuredClone(val)
      }
      return Object.fromEntries(
        Object.entries(val as Record<string, unknown>)
          .filter(([, v]) => v !== null && v !== undefined)
          .map(([k, v]) => [k, zip(v)]),
      )
    }
    return val
  }
  return zip(obj) as EntryGraphModel
}

/** 浏览子图与自动缩略图刷新不属于模型内容修改。 */
function isSameGraphModel(left: EntryGraphModel, right: EntryGraphModel) {
  function forComparison(model: EntryGraphModel) {
    const copy = zipGraphModelJson(model)
    copy.currentGraphId = ROOT_GRAPH_ID
    for (const { graphJson } of Object.values(copy.subGraphs)) {
      for (const cell of graphJson.cells) {
        if (
          cell.data?.blockType !== 'Subsystem' ||
          cell.data.imageMode === 'custom'
        ) {
          continue
        }
        delete cell.data.imageMode
        if (cell.attrs) {
          delete cell.attrs.thumb
          if (Object.keys(cell.attrs).length === 0) delete cell.attrs
        }
      }
    }
    return copy
  }

  return isEqual(forComparison(left), forComparison(right))
}

const initialSubGraphs: SubGraphMap = {
  [ROOT_GRAPH_ID]: {
    id: ROOT_GRAPH_ID,
    name: 'root',
    deep: 0,
    parentId: null,
    childrenIds: [],
    graphJson: { cells: [] },
  },
}

const initialSavedSnapshot = zipGraphModelJson({
  currentGraphId: ROOT_GRAPH_ID,
  rootId: ROOT_GRAPH_ID,
  hideAutomaticModuleNames: true,
  subGraphs: initialSubGraphs,
})
// ─── store ───────────────────────────────────────────────────────────────────
const useSubGraphStore = create<SubGraphStore>((set, get) => ({
  modelName: DEFAULT_MODEL_NAME,
  hideAutomaticModuleNames: initialSavedSnapshot.hideAutomaticModuleNames,
  setHideAutomaticModuleNames: (hideAutomaticModuleNames) => {
    if (get().hideAutomaticModuleNames === hideAutomaticModuleNames) return
    set({ hideAutomaticModuleNames })
    get().recomputeDirty()
  },
  isDirty: false,
  savedSnapshot: initialSavedSnapshot,
  savedConfig: structuredClone(useInterpreterStore.getState().config),
  currentGraphId: ROOT_GRAPH_ID,
  currentPathIds: [ROOT_GRAPH_ID],
  rootId: ROOT_GRAPH_ID,
  subGraphs: structuredClone(initialSubGraphs),

  exportEntryGraphModel: () => {
    const {
      catalogVersion,
      currentGraphId,
      hideAutomaticModuleNames,
      subGraphs,
    } = get()
    return withLadderCapabilities(
      zipGraphModelJson({
        catalogVersion,
        currentGraphId,
        rootId: ROOT_GRAPH_ID,
        hideAutomaticModuleNames,
        subGraphs,
      }),
    )
  },
  recomputeDirty: () => {
    const { exportEntryGraphModel, savedSnapshot, savedConfig } = get()
    set({
      isDirty:
        !isSameGraphModel(exportEntryGraphModel(), savedSnapshot) ||
        !isEqual(useInterpreterStore.getState().config, savedConfig),
    })
  },
  markSaved: (content) => {
    set({
      savedSnapshot: structuredClone(
        content?.graphModel ?? get().exportEntryGraphModel(),
      ),
      savedConfig: structuredClone(
        content?.config ?? useInterpreterStore.getState().config,
      ),
    })
    get().recomputeDirty()
  },
  syncGraph: (graphJson) => {
    const { currentGraphId, subGraphs } = get()
    set({
      subGraphs: {
        ...subGraphs,
        [currentGraphId]: {
          ...subGraphs[currentGraphId],
          graphJson,
        },
      },
    })
  },
  syncSubGraph: (subGraphNode, action, initialGraphJson) => {
    const { currentGraphId, subGraphs } = get()

    if (action === 'add') {
      // 如果已经存在，则不重复添加
      if (subGraphs[subGraphNode.id]) return false

      // subGraph 加入当前Layer
      const currentSubGraphItem = subGraphs[currentGraphId]
      const subGraphItem = createSubGraphItem(subGraphNode, {
        graphJson: initialGraphJson,
      })
      const nestedSubGraphs = collectNestedSubGraphs(
        subGraphItem.graphJson,
        subGraphItem.id,
        subGraphItem.deep + 1,
      )
      set({
        subGraphs: {
          ...subGraphs,
          [currentGraphId]: {
            ...currentSubGraphItem,
            childrenIds: [...currentSubGraphItem.childrenIds, subGraphNode.id],
          },
          [subGraphNode.id]: subGraphItem,
          ...nestedSubGraphs,
        },
      })
      return true
    } else if (action === 'delete') {
      const nextSubGraphs = { ...subGraphs }
      const parentId = subGraphs[subGraphNode.id].parentId!
      function removeSubGraphTree(subGraphId: string) {
        const subGraph = nextSubGraphs[subGraphId]
        if (!subGraph) return
        subGraph.childrenIds.forEach(removeSubGraphTree)
        delete nextSubGraphs[subGraphId]
      }
      removeSubGraphTree(subGraphNode.id)

      set({
        subGraphs: {
          ...nextSubGraphs,
          [parentId]: {
            ...subGraphs[parentId],
            childrenIds: subGraphs[parentId].childrenIds.filter(
              (id) => id !== subGraphNode.id,
            ),
          },
        },
      })
      return true
    }
    return false
  },
  syncSubGraphName: (subGraphId, name) => {
    const trimmed = name.trim()
    if (!trimmed) return

    const { subGraphs } = get()
    const subGraph = subGraphs[subGraphId]
    if (!subGraph || subGraph.name === trimmed) return

    set({
      subGraphs: {
        ...subGraphs,
        [subGraphId]: {
          ...subGraph,
          name: trimmed,
        },
      },
    })
  },
  addMaskToSubsystem: (node) => {
    if (node.getData()?.blockType !== 'Subsystem') return

    const markup = node.getMarkup()
    if (typeof markup === 'string') return

    const markupItems = Array.isArray(markup) ? markup : [markup]
    const alreadyHasMask = markupItems.some(
      (item) => item.selector === MASK_SELECTOR,
    )
    if (alreadyHasMask) return

    node.setMarkup(buildSubsystemMarkup(true))
    node.attr(maskArrowAttrs)
  },
}))

useInterpreterStore.subscribe((state, previous) => {
  if (state.config !== previous.config)
    useSubGraphStore.getState().recomputeDirty()
})

function captureSubGraphHistory(
  cells: Cell[],
): SubGraphHistoryPayload | undefined {
  const { subGraphs } = useSubGraphStore.getState()
  const rootIds = cells
    .map((cell) => cell.id)
    .filter((id) => subGraphs[id] !== undefined)
  if (!rootIds.length) return

  const items: SubGraphMap = {}
  const parentChildrenIds: Record<string, string[]> = {}
  function collectSubGraphTree(subGraphId: string) {
    const subGraph = subGraphs[subGraphId]
    items[subGraphId] = cloneDeep(subGraph)
    subGraph.childrenIds.forEach(collectSubGraphTree)
  }

  rootIds.forEach((rootId) => {
    const parentId = subGraphs[rootId].parentId!
    parentChildrenIds[parentId] = [...subGraphs[parentId].childrenIds]
    collectSubGraphTree(rootId)
  })

  return { items, parentChildrenIds }
}

function getStoredSubsystemCell(subGraphs: SubGraphMap, id: string) {
  const parentId = subGraphs[id]?.parentId
  return parentId
    ? subGraphs[parentId].graphJson.cells.find(
        (cell) => cell.id === id && cell.shape !== 'edge',
      )
    : undefined
}

function withSubsystemPreview(cell: CellProperties, current: CellProperties) {
  const attrs = { ...cell.attrs }
  if (current.attrs?.thumb) attrs.thumb = current.attrs.thumb
  else delete attrs.thumb
  const data = { ...cell.data }
  for (const key of ['imageMode', 'contentPreviewEnabled'] as const) {
    const value = current.data?.[key]
    if (value === undefined) delete data[key]
    else data[key] = value
  }
  return { ...cell, attrs, data }
}

function restoreSubGraphHistory(payload: SubGraphHistoryPayload) {
  const { subGraphs } = useSubGraphStore.getState()
  const savedItems = cloneDeep(payload.items)
  const nextSubGraphs = { ...subGraphs }
  const reparentedIds: string[] = []

  function restoreTree(id: string, parentId: string, deep: number) {
    const item = subGraphs[id] ?? savedItems[id]
    const previousParentId = subGraphs[id]?.parentId
    if (previousParentId && previousParentId !== parentId) {
      reparentedIds.push(id)
      const previousParent = nextSubGraphs[previousParentId]
      if (previousParent) {
        nextSubGraphs[previousParentId] = {
          ...previousParent,
          childrenIds: previousParent.childrenIds.filter(
            (childId) => childId !== id,
          ),
        }
      }
      const current = getStoredSubsystemCell(subGraphs, id)
      if (current) {
        const parent = nextSubGraphs[parentId]
        nextSubGraphs[parentId] = {
          ...parent,
          graphJson: {
            ...parent.graphJson,
            cells: parent.graphJson.cells.map((cell) =>
              cell.id === id ? withSubsystemPreview(cell, current) : cell,
            ),
          },
        }
      }
    }
    nextSubGraphs[id] = { ...item, parentId, deep }
    item.childrenIds.forEach((childId) => restoreTree(childId, id, deep + 1))
  }

  Object.entries(payload.parentChildrenIds).forEach(
    ([parentId, childrenIds]) => {
      const parent = nextSubGraphs[parentId]
      for (const id of childrenIds) {
        if (savedItems[id]) restoreTree(id, parentId, parent.deep + 1)
      }
      nextSubGraphs[parentId] = {
        ...nextSubGraphs[parentId],
        childrenIds: [...childrenIds],
      }
    },
  )
  useSubGraphStore.setState({ subGraphs: nextSubGraphs })
  return reparentedIds
}

function getSubGraphHistory(options: unknown) {
  return (options as Record<string, SubGraphHistoryPayload | undefined>)?.[
    SUBGRAPH_HISTORY_OPTION
  ]
}

function saveEntryGraphModel(graph: Graph) {
  const { syncGraph, exportEntryGraphModel } = useSubGraphStore.getState()
  syncGraph(captureCommittedGraph(graph))
  const model = exportEntryGraphModel()
  validateLadderModel(model)
  return model
}

export type { EntryGraphModel, SubGraphItem, GraphJSON, SubGraphHistoryPayload }
export {
  useSubGraphStore,
  saveEntryGraphModel,
  createSubGraphItem,
  cloneSubGraphJson,
  remapSubsystemPortOrigins,
  remapDetachedSubsystemPort,
  buildPaths,
  isSameGraphModel,
  SUBGRAPH_HISTORY_OPTION,
  captureSubGraphHistory,
  getStoredSubsystemCell,
  withSubsystemPreview,
  restoreSubGraphHistory,
  getSubGraphHistory,
}
