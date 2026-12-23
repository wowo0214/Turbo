import { IMAGE_FILE_MAX_MIB, IMAGE_FILE_MAX_SIZE } from '@/assets/constant'
import { resolveSubGraphMaskParams } from '@/lib/graph/params/mask-param'
import {
  assertLadderBlock,
  assertLadderSolver,
  LADDER_BLOCK_TYPE,
  type LadderBlockData,
  ladderPortNumber,
} from '@/lib/ladder/block'
import { graphModelDtoSchema } from '@/lib/schemas/solver-model'
import { useInterpreterStore } from '@/store/interpreterStore'
import {
  captureSubGraphHistory,
  SUBGRAPH_HISTORY_OPTION,
  useSubGraphStore,
} from '@/store/subGraphStore'
import type { SubGraphMap } from '@/lib/schemas/graph-model'
import type {
  BlockDTO,
  GraphModelDTO,
  LineDTO,
} from '@/lib/schemas/solver-model'
import type {
  Cell,
  CellProperties,
  Edge,
  Graph,
  Node,
  NodeProperties,
} from '@antv/x6'
import type { PortMetadata } from '@antv/x6/lib/model/port'
import type { MarkupJSONMarkup } from '@antv/x6/lib/view/markup'

export interface TextMatchOptions {
  // 正则匹配
  regex?: boolean
  // 区分大小写
  caseSensitive?: boolean
  // 全字匹配
  wholeWord?: boolean
}

export interface BuildGraphModelDTOOptions {
  purpose?: 'simulation' | 'compilation'
  userId: number
  modelId?: number
}

type PortGroup = 'in' | 'out'
type IOPortSide = 'in' | 'out'

interface DTOResult {
  blocks: BlockDTO[]
  lines: LineDTO[]
}

type UnconnectedPortInfo = {
  nodeId: string
  portId: string
}

/** 每个 port 占用的最小高度（px） */
const PORT_MIN_SPACING = 20
/** 节点上下内边距（px） */
const PORT_PADDING = 10

function createCommonServiceInternal() {
  function getPrimaryModifierKey(): 'ctrlKey' | 'metaKey' {
    if (typeof navigator === 'undefined') return 'ctrlKey'

    const client = navigator as Navigator & {
      userAgentData?: { platform?: string }
    }
    const platform = client.userAgentData?.platform || client.platform
    return /^(mac|ipad|iphone|ipod)/i.test(platform) ? 'metaKey' : 'ctrlKey'
  }

  function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }

  /**
   * 文本匹配逻辑：
   * - keyword 为空时，直接视为匹配
   * - regex=true 时，把 keyword 当作正则表达式原文使用
   * - wholeWord=true 时，会加上单词边界 \b，要求完整词命中
   * - caseSensitive 控制是否区分大小写
   * - 都不启用时，按普通包含关系匹配
   */
  function isTextMatched(
    text: string,
    keyword: string,
    options: TextMatchOptions,
  ): boolean {
    if (!keyword) return true

    if (options.regex || options.wholeWord) {
      // caseSensitive=true 时只加 u；否则同时加 i + u
      // i: 忽略大小写
      // u: 启用 Unicode 语义，避免部分字符处理异常
      const flags = options.caseSensitive ? 'u' : 'iu'
      const source = options.regex
        ? options.wholeWord
          ? // regex + wholeWord：保留原正则内容，但在外层加单词边界
            `\\b(?:${keyword})\\b`
          : keyword
        : // 非 regex：先转义，再加单词边界，避免用户输入把正则语法打乱
          `\\b${escapeRegExp(keyword)}\\b`

      try {
        return new RegExp(source, flags).test(text)
      } catch {
        return false
      }
    }

    // 普通字符串匹配：按包含关系判断，支持大小写敏感/不敏感
    return options.caseSensitive
      ? text.includes(keyword)
      : text.toLowerCase().includes(keyword.toLowerCase())
  }

  /**
   * @description 根据节点端口数量调整节点高度，确保端口之间有足够的间距
   */
  function resize(node: Node) {
    const ports = node.getPorts()
    const inCount = ports.filter((p) => getPortGroup(p) === 'in').length
    const outCount = ports.filter((p) => getPortGroup(p) === 'out').length
    const maxCount = Math.max(inCount, outCount, 1)
    const requiredHeight = maxCount * PORT_MIN_SPACING + PORT_PADDING * 2
    const currentHeight = node.getSize().height
    if (currentHeight < requiredHeight) {
      node.setSize({ width: node.getSize().width, height: requiredHeight })
    }
  }

  /**
   * 统计节点列表中未连接的 in/out port
   * @param nodes 节点数组
   * @param internalEdges 边数组，过滤已连接的端口
   */
  function getUnconnectedPorts(
    nodes: Node[],
    internalEdges: Edge[],
  ): {
    unconnectedInPorts: Map<string, UnconnectedPortInfo>
    unconnectedOutPorts: Map<string, UnconnectedPortInfo>
  } {
    const unconnectedInPorts = new Map<string, UnconnectedPortInfo>()
    const unconnectedOutPorts = new Map<string, UnconnectedPortInfo>()

    nodes.forEach((node) => {
      node.getPorts().forEach((port) => {
        if (!port.id) return
        const group = getPortGroup(port)
        const key = `${node.id}:${port.id}`
        const portInfo: UnconnectedPortInfo = {
          nodeId: node.id,
          portId: port.id,
        }
        if (group === 'in') {
          unconnectedInPorts.set(key, portInfo)
        } else if (group === 'out') {
          unconnectedOutPorts.set(key, portInfo)
        } else {
          // fallback: 未标识的 port group
          console.error('存在未标识的 port group', {
            nodeId: node.id,
            portId: port.id,
          })
        }
      })
    })
    // 过滤已连接的端口
    for (const edge of internalEdges) {
      const srcCell = edge.getSourceCellId()
      const src = edge.getSourcePortId()
      const tgtCell = edge.getTargetCellId()
      const tgt = edge.getTargetPortId()
      if (srcCell && src) unconnectedOutPorts.delete(`${srcCell}:${src}`)
      if (tgtCell && tgt) unconnectedInPorts.delete(`${tgtCell}:${tgt}`)
    }

    return { unconnectedInPorts, unconnectedOutPorts }
  }

  /**
   * @description 判断鼠标在节点外的距离是否超过阈值
   * @param e 事件对象
   * @param threshold 阈值
   * @returns 是否在节点外
   */
  function isMouseOutCell(
    graph: Graph,
    e: MouseEvent,
    cell: Node,
    threshold: number,
  ): boolean {
    const p = graph.pageToLocal(e.pageX, e.pageY)
    const b = cell.getBBox()
    return (
      p.x < b.x - threshold ||
      p.x > b.x + b.width + threshold ||
      p.y < b.y - threshold ||
      p.y > b.y + b.height + threshold
    )
  }
  /**
   * 获取指定坐标点下的节点
   * @returns 节点对象 Node | null
   */
  function getNodeAtPoint(graph: Graph, e: MouseEvent): Node | null {
    const p = graph.pageToLocal(e.pageX, e.pageY)
    return (
      graph.getNodes().find((n) => {
        const b = n.getBBox()
        return (
          p.x >= b.x &&
          p.x <= b.x + b.width &&
          p.y >= b.y &&
          p.y <= b.y + b.height
        )
      }) ?? null
    )
  }
  /**
   * 获取 port group 分组
   * @param port
   * @returns group 分组 'in' | 'out' | null
   */
  function getPortGroup(
    port: { group?: string } | undefined | null,
  ): 'in' | 'out' | null {
    if (!port?.group) return null
    const lower = port.group.toLowerCase()
    if (lower.startsWith('in')) return 'in'
    if (lower.startsWith('out')) return 'out'
    return null
  }
  /**
   * 根据已有标签生成唯一标签
   * @param rawLabel 原始 label
   * @param labels 已存在的 labels
   * @param allowOneSelf 是否允许当前 label 已存在一次
   */
  function getUniqueLabel(
    rawLabel: string,
    labels: string[],
    allowOneSelf = false,
  ): string {
    const usedCount = labels.filter((label) => label === rawLabel).length
    if (allowOneSelf ? usedCount <= 1 : usedCount === 0) return rawLabel

    const existingLabels = new Set(labels)
    const baseLabel = rawLabel.replace(/\d+$/, '')
    let counter = 1
    while (existingLabels.has(`${baseLabel}${counter}`)) counter++
    return `${baseLabel}${counter}`
  }

  /**
   * 确保标签在指定子图内唯一，重复时自动递增
   * @param rawLabel 原始 label
   * @param subGraphId 子图 ID
   */
  function ensureLabelUnique(rawLabel: string, subGraphId: string): string {
    const labels =
      useSubGraphStore
        .getState()
        .subGraphs[subGraphId]?.graphJson.cells.filter(
          (cell) => cell.shape !== 'edge',
        )
        .map((cell) => cell.attrs?.label?.text)
        .filter((label): label is string => typeof label === 'string') ?? []

    return getUniqueLabel(rawLabel, labels, true)
  }

  /** 合并 port item 与其所属 group 的元数据。 */
  function mergePortMetadata(
    item: PortMetadata,
    groups?: Record<string, PortMetadata>,
  ): PortMetadata {
    const groupName = item.group
    if (!groupName) return item
    const groupDef = groups?.[groupName]
    if (!groupDef) return item
    return {
      ...groupDef,
      ...item,
      attrs: { ...groupDef.attrs, ...item.attrs },
      label: {
        ...groupDef.label,
        ...item.label,
      },
    }
  }

  /** 从分支 Edge 回溯到真正的上游输出端口。 */
  function resolveSourceFromUpstreamEdge(
    startEdge: Edge,
    forbiddenEdgeId?: string,
  ): { cell: Node; portId: string } | null {
    const visited = new Set<string>()
    let current: Edge | null = startEdge

    while (current) {
      if (current.id === forbiddenEdgeId || visited.has(current.id)) return null
      visited.add(current.id)
      const sourceCell = current.getSourceCell() as Node | Edge | null
      const sourcePortId = current.getSourcePortId()
      if (!sourceCell) return null
      if (sourceCell.isNode()) {
        if (!sourcePortId || !sourceCell.getPort(sourcePortId)) return null
        return { cell: sourceCell, portId: sourcePortId }
      }
      current = sourceCell
    }

    return null
  }

  /** 删除图元时一并记录关联子图快照，保证撤销可还原。 */
  function removeCellsWithSubGraphHistory(graph: Graph, cells: Cell[]) {
    const subGraphHistory = captureSubGraphHistory(cells)
    const options = subGraphHistory
      ? { [SUBGRAPH_HISTORY_OPTION]: subGraphHistory }
      : {}
    graph.removeCells(cells, options)
  }

  /** 获取子系统 port Label。 */
  function getSubPortLabel(port: PortMetadata): string {
    const markup = port?.label?.markup as MarkupJSONMarkup
    if (!markup?.textContent) {
      throw new Error('Inport/Outport 不合法')
    }
    return markup.textContent
  }

  /** 获取节点的 label。 */
  function getBlockLabel(node: NodeProperties): string {
    const text = node.attrs?.label?.text
    if (typeof text === 'string') return text
    if (node.data?.blockType === LADDER_BLOCK_TYPE) {
      return typeof node.data.title === 'string' && node.data.title
        ? node.data.title
        : 'LAD Controller'
    }
    throw new Error('[getBlockLabel]unexpected')
  }

  /** 读取节点类型：目录模块取 data.type，内置节点取 data.blockType。 */
  function getNodeType(node: NodeProperties): string {
    const type = node.data?.type ?? node.data?.blockType
    if (typeof type !== 'string' || !type) {
      throw new Error(`Node ${node.id ?? '<unknown>'} missing type/blockType`)
    }
    return type
  }

  /** 获取模块指定 group 的端口。 */
  function getPortsByGroup(
    node: NodeProperties,
    group?: PortGroup,
  ): PortMetadata[] | undefined {
    const ports = node.ports
    const items = Array.isArray(ports)
      ? ports
      : ports?.items?.map((item) => mergePortMetadata(item, ports.groups))
    if (!group) return items
    return items?.filter((port) => {
      const portGroup = getPortGroup(port)
      if (!portGroup) throw new Error('Port group is missing')
      return portGroup === group
    })
  }

  function isSubsystemBlock(node: NodeProperties): boolean {
    return node.data?.blockType === 'Subsystem'
  }

  function isIOBlockType(blockType: unknown, side?: IOPortSide): boolean {
    if (blockType !== 'In' && blockType !== 'Out') return false
    if (side === 'in') return blockType === 'In'
    if (side === 'out') return blockType === 'Out'
    return true
  }

  function isIONode(node: Node, side?: IOPortSide): boolean {
    return isIOBlockType(node.getData()?.blockType, side)
  }

  function isIOCell(cell: NodeProperties, side?: IOPortSide): boolean {
    return isIOBlockType(cell.data?.blockType, side)
  }

  /** 获取 IO 节点。 */
  function getIONodes(
    cells: CellProperties[],
    side?: IOPortSide,
  ): NodeProperties[] {
    return cells.filter(
      (cell): cell is NodeProperties =>
        cell.shape !== 'edge' && isIOCell(cell, side),
    )
  }

  /** 获取子系统内部所有 cells。 */
  function getInnerCells(
    subsystemId: string,
    subGraphs: SubGraphMap,
  ): CellProperties[] {
    return subGraphs[subsystemId]?.graphJson.cells ?? []
  }

  /** 在所有子系统图中查找节点定义。 */
  function getCellFromSubGraphs(
    nodeId: string,
    subGraphs: SubGraphMap,
  ): NodeProperties | undefined {
    for (const subGraph of Object.values(subGraphs)) {
      const node = subGraph.graphJson.cells.find(
        (cell) => cell.shape !== 'edge' && cell.id === nodeId,
      )
      if (node) return node as NodeProperties
    }
    return undefined
  }

  function hasPort(
    nodeId: string,
    dir: 'in' | 'out',
    subGraphs: SubGraphMap,
  ): boolean {
    const node = getCellFromSubGraphs(nodeId, subGraphs)
    if (!node) {
      throw new Error('搜索不存在的目标节点cell')
    }
    return dir === 'in'
      ? !!getPortsByGroup(node, 'in')?.length
      : !!getPortsByGroup(node, 'out')?.length
  }

  /** 根据端口标签查找 IO 节点。 */
  function findIOByLabel(
    label: string,
    subId: string,
    subGraphs: SubGraphMap,
  ): NodeProperties | undefined {
    const cells = getInnerCells(subId, subGraphs)
    return getIONodes(cells).find((cell) => getBlockLabel(cell) === label)
  }

  /** 子系统端口 → 内部 IO 节点。 */
  function portToIONode(
    port: PortMetadata,
    subsystem: NodeProperties,
    subGraphs: SubGraphMap,
  ): NodeProperties | undefined {
    if (!subsystem.id) throw new Error('Subsystem id is required')
    const label = getSubPortLabel(port)
    return findIOByLabel(label, subsystem.id, subGraphs)
  }

  /** 内部 IO 节点 → 子系统端口。 */
  function ioNodeToPort(
    ioNode: NodeProperties,
    subsystem: NodeProperties,
  ): PortMetadata | undefined {
    const label = getBlockLabel(ioNode)
    return getPortsByGroup(subsystem)?.find(
      (port) => getSubPortLabel(port) === label,
    )
  }

  function isComputedBlock(node: NodeProperties): boolean {
    return !isIOCell(node) && !isSubsystemBlock(node)
  }

  function indexNodesById(subGraphs: SubGraphMap): Map<string, NodeProperties> {
    const nodesById = new Map<string, NodeProperties>()
    for (const layer of Object.values(subGraphs)) {
      for (const cell of layer.graphJson.cells) {
        if (cell.shape !== 'edge' && cell.id) {
          nodesById.set(cell.id, cell as NodeProperties)
        }
      }
    }
    return nodesById
  }

  function hasNodePort(
    nodeId: string,
    dir: 'in' | 'out',
    nodesById: Map<string, NodeProperties>,
  ): boolean {
    const node = nodesById.get(nodeId)
    if (!node) {
      throw new Error('搜索不存在的目标节点cell')
    }
    return dir === 'in'
      ? !!getPortsByGroup(node, 'in')?.length
      : !!getPortsByGroup(node, 'out')?.length
  }

  function isSolverEdge(cell: CellProperties) {
    return (
      cell.shape === 'edge' &&
      cell.data?.edgeInsertionPreview !== true &&
      !!cell.source?.cell &&
      !!cell.target?.cell
    )
  }

  function buildReachabilityData(
    lines: LineDTO[],
    nodesById: Map<string, NodeProperties>,
  ): {
    outBySource: Map<string, LineDTO[]>
    inByTarget: Map<string, LineDTO[]>
    sources: string[]
    sinks: string[]
    validLines: LineDTO[]
  } {
    const outBySource = new Map<string, LineDTO[]>()
    const inByTarget = new Map<string, LineDTO[]>()
    const nodes = new Set<string>()
    const validLines: LineDTO[] = []

    for (const line of lines) {
      const from = line.fromBlockUUID
      const to = line.toBlockUUID
      if (!line.linePath || !from || !to) continue
      validLines.push(line)
      nodes.add(from)
      nodes.add(to)

      const outList = outBySource.get(from)
      if (outList) outList.push(line)
      else outBySource.set(from, [line])
      const inList = inByTarget.get(to)
      if (inList) inList.push(line)
      else inByTarget.set(to, [line])
    }

    const sources = Array.from(nodes).filter(
      (nodeId) =>
        !hasNodePort(nodeId, 'in', nodesById) &&
        hasNodePort(nodeId, 'out', nodesById),
    )
    const sinks = Array.from(nodes).filter(
      (nodeId) =>
        hasNodePort(nodeId, 'in', nodesById) &&
        !hasNodePort(nodeId, 'out', nodesById),
    )

    return { outBySource, inByTarget, sources, sinks, validLines }
  }

  /** 将嵌套子系统图展平为计算模块之间的 LineDTO 列表。 */
  function flatGraph(subGraphs: SubGraphMap): LineDTO[] {
    const cellsById = new Map<
      string,
      { cell: CellProperties; graphId: string }
    >()
    const incomingByNode = new Map<string, Map<string, CellProperties>>()
    const edges: { edge: CellProperties; graphId: string }[] = []
    for (const layer of Object.values(subGraphs)) {
      for (const cell of layer.graphJson.cells) {
        if (cell.id) cellsById.set(cell.id, { cell, graphId: layer.id })
        if (!isSolverEdge(cell)) continue
        if (!cell.id) throw new Error('Edge id is required')
        edges.push({ edge: cell, graphId: layer.id })
        const { cell: targetId, port } = cell.target
        if (!port) continue
        const incoming =
          incomingByNode.get(targetId) ?? new Map<string, CellProperties>()
        if (!incoming.has(port)) incoming.set(port, cell)
        incomingByNode.set(targetId, incoming)
      }
    }

    function traceSource(edge: CellProperties, graphId: string) {
      let current: CellProperties | undefined = edge
      const visited = new Set<CellProperties>()
      while (current && !visited.has(current)) {
        visited.add(current)
        const { cell: sourceId, port: sourcePortId } = current.source ?? {}
        const source = cellsById.get(sourceId)
        if (source?.graphId !== graphId) return
        const { cell } = source
        if (cell.shape === 'edge') {
          if (cell.data?.edgeInsertionPreview === true) return
          current = cell
          continue
        }

        const port = getPortsByGroup(cell)?.find(
          (item) => item.id === sourcePortId,
        )
        if (!port?.id) return
        if (isComputedBlock(cell)) return { block: cell, portId: port.id }

        if (isSubsystemBlock(cell)) {
          const out = portToIONode(port, cell, subGraphs)
          if (!cell.id || !out?.id || !isIOCell(out, 'out')) return
          const inputPort = getPortsByGroup(out, 'in')?.[0]?.id
          if (!inputPort) return
          graphId = cell.id
          current = incomingByNode.get(out.id)?.get(inputPort)
        } else if (isIOCell(cell, 'in')) {
          const parentId = subGraphs[graphId]?.parentId
          const subsystem = cellsById.get(graphId)
          if (!parentId || subsystem?.graphId !== parentId) return
          const inputPort = ioNodeToPort(cell, subsystem.cell)?.id
          if (!inputPort) return
          current = incomingByNode.get(graphId)?.get(inputPort)
          graphId = parentId
        } else {
          return
        }
      }
    }

    // 每条接入计算模块的线独立回溯，共用主干的分支各自保留。
    const result: LineDTO[] = []
    for (const { edge, graphId } of edges) {
      const target = cellsById.get(edge.target.cell)
      if (target?.graphId !== graphId || target.cell.shape === 'edge') continue
      if (!isComputedBlock(target.cell)) continue
      const targetPort = getPortsByGroup(target.cell)?.find(
        (port) => port.id === edge.target.port,
      )
      if (!targetPort?.id) continue
      const source = traceSource(edge, graphId)
      if (!source) continue

      result.push({
        fromBlockName: getBlockLabel(source.block),
        fromPortNo: ladderPortNumber(source.block.data ?? {}, source.portId),
        toBlockName: getBlockLabel(target.cell),
        toPortNo: ladderPortNumber(target.cell.data ?? {}, targetPort.id),
        linePath: edge.id!,
        fromBlockUUID: source.block.id!,
        toBlockUUID: target.cell.id!,
      })
    }
    return result
  }

  /** 正向从 source、反向从 sink 遍历，保留连接两侧的有效边（含反馈环）。 */
  function filterValidLines(
    lines: LineDTO[],
    nodesById: Map<string, NodeProperties>,
  ): LineDTO[] {
    const { outBySource, inByTarget, sources, sinks, validLines } =
      buildReachabilityData(lines, nodesById)
    if (sinks.length === 0 || sources.length === 0) return []

    const collectReachable = (
      startIds: string[],
      adjacency: Map<string, LineDTO[]>,
      nextEndpoint: 'fromBlockUUID' | 'toBlockUUID',
    ): Set<string> => {
      const visited = new Set<string>(startIds)
      const pending = [...startIds]
      while (pending.length > 0) {
        const nodeId = pending.pop()!
        for (const edge of adjacency.get(nodeId) ?? []) {
          const nextId = edge[nextEndpoint]
          if (visited.has(nextId)) continue
          visited.add(nextId)
          pending.push(nextId)
        }
      }
      return visited
    }

    const sourceReachable = collectReachable(sources, outBySource, 'toBlockUUID')
    const canReachSink = collectReachable(sinks, inByTarget, 'fromBlockUUID')

    return validLines.filter(
      (edge) =>
        sourceReachable.has(edge.fromBlockUUID) &&
        canReachSink.has(edge.toBlockUUID),
    )
  }

  function linesToDTO(
    lines: LineDTO[],
    nodesById: Map<string, NodeProperties>,
  ): DTOResult {
    const blockSet = new Map<string, BlockDTO>()
    const lineSet = new Map<string, LineDTO>()
    for (const edge of lines) {
      if (edge.linePath) lineSet.set(edge.linePath, edge)
      const endpoints = [
        nodesById.get(edge.fromBlockUUID)!,
        nodesById.get(edge.toBlockUUID)!,
      ]
      for (const b of endpoints) {
        const blockType = b.data?.blockType
        const srcBlock = b.data?.srcBlock
        if (
          typeof blockType !== 'string' ||
          !blockType ||
          typeof srcBlock !== 'string' ||
          !srcBlock
        ) {
          throw new Error(
            `Block ${getBlockLabel(b)} (${b.id}) missing blockType or srcBlock`,
          )
        }
        const paramValues = b.data?.paramValues
        blockSet.set(b.id!, {
          blockType,
          srcBlock,
          blockName: getBlockLabel(b),
          paramValues:
            paramValues && Object.keys(paramValues).length > 0
              ? paramValues
              : {},
          blockPath: edge.linePath,
          blockUUID: b.id!,
          ...(blockType === LADDER_BLOCK_TYPE
            ? { ladder: structuredClone(b.data?.ladder) }
            : {}),
        })
      }
    }
    return {
      lines: Array.from(lineSet.values()),
      blocks: Array.from(blockSet.values()),
    }
  }

  /** 解析 Mask 参数、展平子系统、校验连通性并导出 blocks/lines DTO。 */
  function solve(subGraphs: SubGraphMap) {
    const resolvedSubGraphs = resolveSubGraphMaskParams(subGraphs)
    const nodesById = indexNodesById(resolvedSubGraphs)
    const ladderNodes: { cell: NodeProperties; ladder: LadderBlockData }[] = []
    for (const cell of nodesById.values()) {
      if (cell.data?.blockType === LADDER_BLOCK_TYPE) {
        assertLadderBlock(cell.data.ladder)
        ladderNodes.push({ cell, ladder: cell.data.ladder })
      }
    }
    const linesDTO = flatGraph(resolvedSubGraphs)
    const validLines = filterValidLines(linesDTO, nodesById)
    const { lines, blocks } = linesToDTO(validLines, nodesById)
    for (const { cell, ladder } of ladderNodes) {
      if (!blocks.some((block) => block.blockUUID === cell.id)) {
        throw new Error(
          `LAD ${getBlockLabel(cell)} 未连接到完整的源→输出通路，请连接输入和输出后运行`,
        )
      }
      const connectedInputs = new Set(
        lines
          .filter((line) => line.toBlockUUID === cell.id)
          .map((line) => Number(line.toPortNo)),
      )
      for (const port of ladder.interfacePorts) {
        if (port.direction === 'input' && !connectedInputs.has(port.order)) {
          throw new Error(
            `LAD ${getBlockLabel(cell)} 输入 ${port.variable} 尚未连接`,
          )
        }
      }
    }
    return {
      lines,
      blocks,
    }
  }

  /** 构建仿真或编译所需的 GraphModelDTO。 */
  function buildGraphModelDTO(
    options: BuildGraphModelDTOOptions,
  ): GraphModelDTO {
    const { purpose = 'simulation', userId, modelId = 0 } = options
    const { subGraphs, modelName } = useSubGraphStore.getState()
    const { config } = useInterpreterStore.getState()
    const { blocks, lines } = solve(subGraphs)
    assertLadderSolver(
      blocks.flatMap((block) =>
        block.ladder ? [(block.ladder as LadderBlockData).program] : [],
      ),
      config,
      purpose,
    )
    const solver =
      config.SimSolver === 'auto'
        ? config.Step === 'VariableStep'
          ? 'VariableStepAuto'
          : 'FixedStepAuto'
        : config.SimSolver

    return graphModelDtoSchema.parse({
      userId,
      testRig: 105, // TODO
      copyNum: 0, // TODO
      modelId,
      modelName: 'name', // TODO
      uuid: 0, // TODO
      modelRealName: modelName,
      templateName: config.SystemTargetFile, // TODO
      config:
        purpose === 'compilation'
          ? {
              FixedStep: config.ComFixedStep,
              Solver: config.ComSolver,
              SystemTargetFile: `${config.SystemTargetFile}.tlc`,
              TemplateMakefile: `${config.SystemTargetFile}.tmf`,
              PacketSize: config.PacketSize,
            }
          : {
              Step: config.Step,
              FixedStep: config.SimFixedStep,
              Solver: solver, // 解释器配置 求解器类型
              StartTime: config.StartTime,
              StopTime: config.StopTime,
              MaxDataPoints: config.MaxDataPoints,
              MaxStep: config.SimMaxStep,
              MinStep: config.SimMinStep,
              InitialStep: config.SimInitialStep,
              RelTol: config.SimRelTol,
              AbsTol: config.SimAbsTol,
            },
      blocks,
      lines,
      option: {},
      saveInfo: {
        uuid: 0,
        userId,
        modelId,
        modelRealName: modelName,
        stepTime: Number(config.ComFixedStep),
        packetSize: Number(config.PacketSize),
        targetPlatform: 1, // 编译目标平台，当前固定为1
        publicFlag: 0, // 模型/算法公共标志，当前固定为0
        testRig: 105,
        copyNum: 0,
        description: '',
      },
    })
  }

  /** 弹出文件选择器选取本地图片。 */
  function selectImageFile(): Promise<File | null> {
    return new Promise((resolve) => {
      const input = document.createElement('input')
      input.type = 'file'
      input.accept = 'image/*'
      input.hidden = true
      document.body.appendChild(input)

      const finish = (file: File | null) => {
        input.remove()
        resolve(file)
      }

      input.addEventListener('change', () => finish(input.files?.[0] ?? null), {
        once: true,
      })
      input.addEventListener('cancel', () => finish(null), { once: true })
      input.click()
    })
  }

  /** 将图片文件读取为 Data URL。 */
  function readImageFileAsDataURL(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.addEventListener('load', () => {
        if (typeof reader.result !== 'string') {
          reject(new Error('图片读取结果不是 data URL'))
          return
        }
        resolve(reader.result)
      })
      reader.addEventListener('error', () => {
        reject(reader.error ?? new Error('图片读取失败'))
      })
      reader.readAsDataURL(file)
    })
  }

  /** 选取并校验图片文件（类型与 2 MiB 上限），返回 Data URL。 */
  async function selectImageDataUrl(onInvalid: (text: string) => void) {
    const file = await selectImageFile()
    if (!file) return null
    if (!file.type.startsWith('image/')) {
      onInvalid('请选择图片文件')
      return null
    }
    if (file.size > IMAGE_FILE_MAX_SIZE) {
      onInvalid(`图片不能超过 ${IMAGE_FILE_MAX_MIB} MiB`)
      return null
    }
    return readImageFileAsDataURL(file)
  }

  return {
    getPrimaryModifierKey,
    resize,
    isTextMatched,
    getUnconnectedPorts,
    isMouseOutCell,
    getNodeAtPoint,
    getPortGroup,
    getUniqueLabel,
    ensureLabelUnique,
    mergePortMetadata,
    resolveSourceFromUpstreamEdge,
    removeCellsWithSubGraphHistory,
    selectImageDataUrl,
    getSubPortLabel,
    getBlockLabel,
    getNodeType,
    getPortsByGroup,
    getIONodes,
    getInnerCells,
    isSubsystemBlock,
    isIONode,
    isIOCell,
    getCellFromSubGraphs,
    hasPort,
    findIOByLabel,
    portToIONode,
    ioNodeToPort,
    flatGraph,
    solve,
    buildGraphModelDTO,
  }
}

let commonServiceInstance: ReturnType<typeof createCommonServiceInternal> | undefined

function createCommonService() {
  return (commonServiceInstance ??= createCommonServiceInternal())
}

export { createCommonService }
