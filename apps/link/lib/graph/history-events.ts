import { History } from '@antv/x6'
import { isEqual } from 'lodash-es'
import { syncEdgeAppearance } from '@/assets/x6Model'
import { UPDATE_BLOCK_PARAMS } from '@/lib/graph/block-param'
import { captureCommittedGraph } from '@/lib/graph/committed-graph'
import { getHistoryNoticeRows } from '@/lib/graph/history-notice'
import { updateBranchViews } from '@/lib/graph/orthogonal-branch'
import { flushGraphRendering } from '@/lib/graph/rendering'
import {
  getSubsystemHistoryIO,
  getSubsystemImageChange,
  replaySubsystemImage,
  routeReplayedSubsystemPortEdges,
  syncReplayedSubsystemPorts,
} from '@/lib/graph/subsystem'
import { useConfigStore } from '@/store/configStore'
import {
  type HistoryParamBlock,
  useHistoryParamNoticeStore,
} from '@/store/historyParamNoticeStore'
import { useSimulationStore } from '@/store/simulationStore'
import {
  captureSubGraphHistory,
  getStoredSubsystemCell,
  getSubGraphHistory,
  SUBGRAPH_HISTORY_OPTION,
  useSubGraphStore,
  withSubsystemPreview,
} from '@/store/subGraphStore'
import type {
  Cell,
  CellAttrs,
  Edge,
  EventArgs,
  Graph,
  KeyValue,
  NodeProperties,
} from '@antv/x6'
import type { Metadata as PortsMetadata } from '@antv/x6/lib/model/port'
import type {
  HistoryCommand,
  HistoryCommands,
} from '@antv/x6/lib/plugin/history/type'

class GraphHistory extends History {
  override undo(options?: KeyValue) {
    if (!this.canUndo()) return this
    const { subGraphs } = useSubGraphStore.getState()
    const commands = this.undoStack.at(-1)
    const restored = this.prepareSubsystemReplay(commands, 'cell:added')
    super.undo(options)
    syncReplayedSubsystemPorts(this.graph, subGraphs, restored)
    routeReplayedSubsystemPortEdges(this.graph, commands)
    flushGraphRendering(this.graph)
    return this
  }

  override redo(options?: KeyValue) {
    if (!this.canRedo()) return this
    const { subGraphs } = useSubGraphStore.getState()
    const commands = this.redoStack.at(-1)
    const restored = this.prepareSubsystemReplay(commands, 'cell:removed')
    super.redo(options)
    syncReplayedSubsystemPorts(this.graph, subGraphs, restored)
    routeReplayedSubsystemPortEdges(this.graph, commands)
    flushGraphRendering(this.graph)
    const copiedEdges: Edge[] = []
    for (const command of Array.isArray(commands) ? commands : [commands]) {
      if (
        !command?.options?.groupCopy ||
        command.event !== 'cell:added' ||
        !command.data.id
      )
        continue
      const cell = this.graph.getCellById(command.data.id)
      if (cell?.isEdge()) copiedEdges.push(cell)
    }
    updateBranchViews(this.graph, copiedEdges)
    return this
  }

  protected override executeCommand(
    command: HistoryCommand,
    revert: boolean,
    options: KeyValue,
  ) {
    const data = command.data
    let replay = command
    if (
      'key' in data &&
      data.key === 'ports' &&
      command.options?.propertyPath === 'ports/groups'
    ) {
      const cell = data.id ? this.model.getCell(data.id) : null
      if (cell?.isNode() && cell.getData()?.blockType === 'Subsystem') {
        // 回放端口颜色时保留子图同步后的端口布局。
        const before = data.prev.ports as PortsMetadata | undefined
        const after = data.next.ports as PortsMetadata | undefined
        const groups = structuredClone(
          cell.getPropByPath<PortsMetadata['groups']>('ports/groups') ?? {},
        )
        for (const [name, group] of Object.entries(groups)) {
          const oldFill = before?.groups?.[name]?.attrs?.portBody?.fill
          const newFill = after?.groups?.[name]?.attrs?.portBody?.fill
          if (oldFill === newFill) continue
          const attrs = (group.attrs ??= {})
          const body = (attrs.portBody ??= {})
          const fill = revert ? oldFill : newFill
          if (fill === undefined) delete body.fill
          else body.fill = fill
        }
        cell.setPropByPath('ports/groups', groups, {
          ...options,
          rewrite: true,
        })
        return
      }
    }
    if ('key' in data && (data.key === 'attrs' || data.key === 'data')) {
      const cell = data.id ? this.model.getCell(data.id) : null
      let { prev, next } = data
      if (cell?.isNode() && cell.getData()?.blockType === 'Subsystem') {
        const imageChange = getSubsystemImageChange(command.options)
        if (imageChange) {
          replaySubsystemImage(
            cell,
            this.graph,
            revert ? imageChange.before : imageChange.after,
          )
          return
        }
        const key = data.key
        // X6 回放整个 attrs/data，沿用当前子系统预览。
        const current = { attrs: cell.getAttrs(), data: cell.getData() }
        const preservePreview = (state: KeyValue) => ({
          ...state,
          [key]: withSubsystemPreview({ [key]: state[key] }, current)[key],
        })
        prev = preservePreview(data.prev)
        next = preservePreview(data.next)
        replay = { ...command, data: { ...data, prev, next } }
      }
      if (data.key === 'data' && cell?.isNode()) {
        const moduleLabelVisibility = cell.getData()?.moduleLabelVisibility
        if (moduleLabelVisibility !== undefined) {
          const state = revert ? prev : next
          cell.replaceData({ ...state.data, moduleLabelVisibility }, options)
          return
        }
      }
      if (data.key === 'attrs' && cell) {
        const attrs: CellAttrs = (revert ? prev : next).attrs ?? {}
        if (Object.keys(cell.getAttrs()).some((key) => attrs[key] == null)) {
          // 删除整个选择器时重绘，避免 X6 写入无法序列化的 undefined。
          cell.replaceAttrs(
            Object.fromEntries(
              Object.entries(attrs).filter(([, value]) => value != null),
            ),
            {
              ...options,
              dirty: true,
            },
          )
          return
        }
      }
    }
    super.executeCommand(replay, revert, options)
  }

  private prepareSubsystemReplay(
    commands: HistoryCommands | undefined,
    removedEvent: 'cell:added' | 'cell:removed',
  ) {
    const { subGraphs } = useSubGraphStore.getState()
    const restored: Record<string, NodeProperties[]> = {}
    for (const command of Array.isArray(commands) ? commands : [commands]) {
      if (command?.event !== 'cell:added' && command?.event !== 'cell:removed')
        continue
      if (!('props' in command.data) || !command.data.node) continue
      const recorded = getSubGraphHistory(command.options)
      const id = command.data.id
      if (command.event !== removedEvent) {
        Object.assign(restored, getSubsystemHistoryIO(recorded))
        const current = id && getStoredSubsystemCell(subGraphs, id)
        if (current) {
          command.data.props = withSubsystemPreview(command.data.props, current)
        }
        continue
      }
      const node = id && this.graph.getCellById(id)
      if (!node || !node.isNode()) continue
      const subGraphHistory = captureSubGraphHistory([node])
      if (!subGraphHistory) continue
      // 保留历史连线引用的端口，回放后再同步实际 IO。
      command.data.props = {
        ...structuredClone(node.toJSON()),
        ports: command.data.props.ports,
      }
      command.options = {
        ...command.options,
        [SUBGRAPH_HISTORY_OPTION]: {
          ...subGraphHistory,
          ioBySubsystem: getSubsystemHistoryIO(recorded ?? subGraphHistory),
        },
      }
    }
    return restored
  }
}

// ── 历史 ──────────────────────────────────────────────────────────────────
function createHistoryHandlers(graph: Graph) {
  function getParamValues(
    data: unknown,
    key: 'paramValues' | 'maskParam',
  ): Record<string, string> | null {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null
    const paramValues = (data as Record<string, unknown>)[key]
    if (
      !paramValues ||
      typeof paramValues !== 'object' ||
      Array.isArray(paramValues)
    ) {
      return null
    }
    return paramValues as Record<string, string>
  }

  function getParamNoticeBlocks(cmds: HistoryCommand[]) {
    const blocks: HistoryParamBlock[] = []
    const removedIds = new Set(
      cmds
        .filter((cmd) => cmd.event === 'cell:removed')
        .map((cmd) => cmd.data.id),
    )
    for (const cmd of cmds) {
      if (!('key' in cmd.data) || cmd.data.key !== 'data') continue
      if (removedIds.has(cmd.data.id)) continue

      const key =
        cmd.options?.historyAction === UPDATE_BLOCK_PARAMS
          ? 'paramValues'
          : 'maskParam'
      const previousParams = getParamValues(cmd.data.prev.data, key)
      const nextParams = getParamValues(cmd.data.next.data, key)
      if ((!previousParams && !nextParams) || !cmd.data.id) continue

      const node = graph.getCellById(cmd.data.id)
      if (!node?.isNode()) continue
      const currentParams = getParamValues(node.getData(), key)

      const changedNames = new Set([
        ...Object.keys(previousParams ?? {}),
        ...Object.keys(nextParams ?? {}),
      ])
      const params = [...changedNames]
        .filter((name) => previousParams?.[name] !== nextParams?.[name])
        .map((name) => {
          const value = currentParams?.[name] ?? ''
          if (typeof value !== 'string') {
            throw new Error(`Parameter ${name} must be a string`)
          }
          return { name, value }
        })
      if (params.length === 0) continue

      const label =
        node.attr<string>('label/text') || node.getData()?.title || 'Node'
      blocks.push({ label, params })
    }

    return blocks
  }

  function showHistoryNotice(cmds: HistoryCommand[], action: 'undo' | 'redo') {
    const { notice, showNotice, clearNotice } =
      useHistoryParamNoticeStore.getState()
    if (!useConfigStore.getState().historyNoticeEnabled) return
    const blocks = getParamNoticeBlocks(cmds)
    const rows = getHistoryNoticeRows(graph, cmds, action)
    if (blocks.length || rows.length) {
      showNotice(action, blocks, rows)
    } else if (notice) {
      clearNotice(notice.revision)
    }
  }

  function historyChangeHandler({
    cmds,
    options,
  }: EventArgs['history:change']) {
    if (!cmds?.length) return

    console.log('[undo] history:change', {
      commands: cmds.map((cmd) => ({
        event: cmd.event,
        id: cmd.data.id,
        key: 'key' in cmd.data ? cmd.data.key : undefined,
        batch: cmd.batch,
      })),
      options,
      undoStackSize: graph.getUndoStackSize(),
    })

    const { syncGraph, recomputeDirty } = useSubGraphStore.getState()
    syncGraph(captureCommittedGraph(graph))
    recomputeDirty()
    if (cmds.some((cmd) => 'key' in cmd.data && cmd.data.key === 'data')) {
      useSimulationStore.getState().clearLadderSnapshots()
    }
  }

  function replayHistory(cmds: HistoryCommand[], action: 'undo' | 'redo') {
    const cellsById = new Map<string, Cell>()
    const changedEdges = new Set<Edge>()
    for (const { data } of cmds) {
      const id = data.id
      if (!id) continue
      const cell = graph.getCellById(id)
      if (!cell) continue
      cellsById.set(id, cell)

      if (!cell.isEdge() || !('key' in data)) continue
      const { key, prev, next } = data
      if (
        key === 'source' ||
        key === 'target' ||
        (key === 'data' &&
          !isEqual(prev.data?.lineStyle, next.data?.lineStyle)) ||
        (key === 'attrs' &&
          (!cell.getSourceCellId() || !cell.getTargetCellId()))
      ) {
        changedEdges.add(cell)
      }
    }
    changedEdges.forEach(syncEdgeAppearance)
    const undoCells = [...cellsById.values()]

    if (undoCells.length > 0) graph.resetSelection(undoCells)
    showHistoryNotice(cmds, action)
  }

  return {
    historyChangeHandler,
    historyUndoHandler: ({ cmds }: EventArgs['history:undo']) =>
      replayHistory(cmds, 'undo'),
    historyRedoHandler: ({ cmds }: EventArgs['history:redo']) =>
      replayHistory(cmds, 'redo'),
  }
}

export { createHistoryHandlers, GraphHistory }
