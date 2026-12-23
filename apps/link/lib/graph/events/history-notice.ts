import { isEqual } from 'lodash-es'
import { UPDATE_BLOCK_PARAMS } from '@/lib/graph/params/block-param'
import {
  createSubsystemService,
  MERGE_SUBSYSTEM_ACTION,
  UNMERGE_SUBSYSTEM_ACTION,
} from '@/lib/services/subsystemService'

const { getSubsystemImageChange } = createSubsystemService()
import { NODE_REMOVAL_DETACH_OPTION } from '@/plugin/X6patch'
import type { HistoryNoticeRow } from '@/store/historyParamNoticeStore'
import type {
  CellAttrs,
  CellProperties,
  EdgeLabel,
  EdgeProperties,
  Graph,
  NodeProperties,
} from '@antv/x6'
import type { HistoryCommand } from '@antv/x6/lib/plugin/history/type'

function nodeName(label: unknown, data: CellProperties['data']) {
  return (
    (typeof label === 'string' && label) ||
    data?.title ||
    data?.blockType ||
    'Node'
  )
}

function labelFormat(label?: CellAttrs[string]) {
  const { text: _text, ...format } = label ?? {}
  return format
}

function nodeFormat(attrs?: CellAttrs) {
  const images = Object.entries(attrs ?? {}).flatMap(([selector, value]) =>
    selector !== 'thumb' &&
    (value?.href !== undefined || value?.xlinkHref !== undefined)
      ? [[selector, value.href, value.xlinkHref]]
      : [],
  )
  return [labelFormat(attrs?.label), attrs?.body, attrs?.rect, images]
}

function portColors(ports: NodeProperties['ports']) {
  return Object.entries(
    Array.isArray(ports) ? {} : (ports?.groups ?? {}),
  ).flatMap(([name, group]) => {
    const fill = group.attrs?.portBody?.fill
    return fill === undefined ? [] : [[name, fill]]
  })
}

function readEdgeLabel(label: EdgeLabel | string | undefined) {
  const text = typeof label === 'string' ? label : label?.attrs?.label?.text
  return typeof text === 'string' ? text : ''
}

function edgeAttachment(terminal: EdgeProperties['source']) {
  if (typeof terminal === 'string') return { cell: terminal, port: undefined }
  if (terminal && 'cell' in terminal)
    return { cell: terminal.cell, port: terminal.port }
  return terminal
}

function getHistoryNoticeRows(
  graph: Graph,
  commands: HistoryCommand[],
  action: 'undo' | 'redo',
) {
  const subsystemActionCmd = commands.find(
    (cmd) =>
      (cmd.options?.historyAction === MERGE_SUBSYSTEM_ACTION ||
        cmd.options?.historyAction === UNMERGE_SUBSYSTEM_ACTION) &&
      'props' in cmd.data &&
      cmd.data.node,
  )
  if (subsystemActionCmd && 'props' in subsystemActionCmd.data) {
    const actionName = subsystemActionCmd.options!.historyAction as string
    const id = subsystemActionCmd.data.id ?? actionName
    const props = subsystemActionCmd.data.props as NodeProperties
    return [
      {
        id: `${id}:${actionName}`,
        name: actionName,
        value: nodeName(props.attrs?.label?.text, props.data),
      },
    ]
  }

  const commandsByCell = new Map<string, HistoryCommand[]>()
  for (const cmd of commands) {
    const id = cmd.data.id
    if (id) commandsByCell.set(id, [...(commandsByCell.get(id) ?? []), cmd])
  }

  const rows = new Map<string, HistoryNoticeRow>()
  for (const [id, cellCommands] of commandsByCell) {
    const addRow = (name: string, value: string, suffix = '') => {
      const rowId = `${id}:${name}:${suffix}`
      rows.set(rowId, { id: rowId, name, value })
    }
    if (cellCommands.some((cmd) => cmd.event === 'cell:removed')) continue
    const cell = graph.getCellById(id)
    if (!cell) continue
    const name = cell.isEdge()
      ? 'Edge'
      : nodeName(cell.attr('label/text'), cell.getData())
    if (cellCommands.some((cmd) => cmd.event === 'cell:added')) {
      if (action === 'redo') addRow('Add', name)
      continue
    }

    const isAnnotation = cell.getData()?.blockType === 'Annotation'
    const hasParameterEdit = cellCommands.some(
      (cmd) => cmd.options?.historyAction === UPDATE_BLOCK_PARAMS,
    )
    const hasTransform = cellCommands.some(
      ({ data }) =>
        'key' in data &&
        ['size', 'angle'].includes(data.key) &&
        !isEqual(data.prev[data.key], data.next[data.key]),
    )

    for (const { data, options } of cellCommands) {
      if (
        !('key' in data) ||
        options?.routingWrite ||
        options?.[NODE_REMOVAL_DETACH_OPTION]
      )
        continue
      const { key, prev, next } = data
      const before = prev[key]
      const after = next[key]
      if (cell.isNode()) {
        if (key === 'attrs') {
          const beforeName = prev.attrs?.label?.text
          const afterName = next.attrs?.label?.text
          const currentName = cell.attr<string>('label/text')
          const displacedName = action === 'undo' ? afterName : beforeName
          if (
            beforeName !== afterName &&
            typeof currentName === 'string' &&
            currentName !== displacedName
          )
            addRow(isAnnotation ? 'Text' : 'Name', currentName)
          if (
            getSubsystemImageChange(options) ||
            !isEqual(nodeFormat(before), nodeFormat(after))
          )
            addRow('Format', name)
        } else if (
          key === 'ports' &&
          !isEqual(portColors(before), portColors(after))
        ) {
          addRow('Format', name)
        } else if (
          key === 'size' &&
          !hasParameterEdit &&
          !isAnnotation &&
          !isEqual(before, after)
        ) {
          addRow('Resize', name)
        } else if (
          key === 'position' &&
          !hasTransform &&
          !isEqual(before, after)
        ) {
          addRow('Move', name)
        } else if (key === 'angle' && before !== after) {
          addRow('Rotate', name)
        }
      } else if (cell.isEdge()) {
        if (key === 'labels') {
          const beforeLabels: (EdgeLabel | string)[] = before ?? []
          const afterLabels: (EdgeLabel | string)[] = after ?? []
          for (
            let index = 0;
            index < Math.max(beforeLabels.length, afterLabels.length);
            index += 1
          ) {
            const beforeLabel = beforeLabels[index]
            const afterLabel = afterLabels[index]
            if (readEdgeLabel(beforeLabel) !== readEdgeLabel(afterLabel))
              addRow(
                'Name',
                readEdgeLabel(cell.getLabelAt(index)),
                String(index),
              )
            if (
              typeof beforeLabel === 'object' &&
              typeof afterLabel === 'object'
            ) {
              if (
                !isEqual(
                  labelFormat(beforeLabel.attrs?.label),
                  labelFormat(afterLabel.attrs?.label),
                )
              )
                addRow('Format', 'Edge')
              if (!isEqual(beforeLabel.position, afterLabel.position))
                addRow('Move', 'Edge')
            }
          }
        } else if (
          (key === 'defaultLabel' &&
            !isEqual(
              labelFormat(before?.attrs?.label),
              labelFormat(after?.attrs?.label),
            )) ||
          (key === 'data' && !isEqual(before?.lineStyle, after?.lineStyle))
        ) {
          addRow('Format', 'Edge')
        } else if (
          (key === 'source' || key === 'target') &&
          !options?.ignore &&
          !isEqual(before, after)
        ) {
          addRow(
            isEqual(edgeAttachment(before), edgeAttachment(after))
              ? 'Route'
              : 'Connect',
            'Edge',
          )
        } else if (key === 'vertices' && !isEqual(before, after)) {
          addRow('Route', 'Edge')
        }
      }
    }
  }
  return [...rows.values()]
}

export { getHistoryNoticeRows }
