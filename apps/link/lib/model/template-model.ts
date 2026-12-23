import { isEqual } from 'lodash-es'
import { z } from 'zod'
import { compactCell, expandCell, isCellObject } from './cell-template'
import type { CellFields, TemplateCell } from './cell-template'
import type { ModelContent } from '@/lib/schemas/graph-model'

export const TEMPLATE_MODEL_TYPE = 'link-model'
const BLOCK_PREFIX = 'block:'
const fieldsSchema = z.record(z.string(), z.unknown())
const packedCellSchema = z.strictObject({
  template: z.string().min(1).optional(),
  values: fieldsSchema,
  omit: z.array(z.array(z.string()).min(1)).optional(),
  portGroups: z.number().int().nonnegative().optional(),
})
export const templateModelHeader = z.object({
  type: z.literal(TEMPLATE_MODEL_TYPE),
  version: z.literal(1),
  catalogVersion: z.number().int().positive(),
})
const modelFileSchema = templateModelHeader.extend({
  edgeTemplate: z
    .strictObject({
      attrs: z.unknown().optional(),
      connector: z.unknown().optional(),
    })
    .optional(),
  portGroups: z.array(fieldsSchema).optional(),
  model: z.object({
    config: fieldsSchema,
    graphModel: z.looseObject({
      subGraphs: z.record(
        z.string(),
        z.looseObject({
          graphJson: z.looseObject({ cells: z.array(packedCellSchema) }),
        }),
      ),
    }),
  }),
})

function mapCells<Input, Output>(
  subGraphs: Record<string, { graphJson: { cells: Input[] } }>,
  convert: (cell: Input) => Output,
) {
  return Object.fromEntries(
    Object.entries(subGraphs).map(([id, graph]) => [
      id,
      {
        ...graph,
        graphJson: {
          ...graph.graphJson,
          cells: graph.graphJson.cells.map(convert),
        },
      },
    ]),
  )
}

type Templates = ReadonlyMap<string, CellFields>

export function compactModel(
  model: ModelContent,
  catalogVersion: number,
  templates: Templates,
) {
  let edgeTemplate: CellFields | undefined
  const portGroups: CellFields[] = []
  function encode(cell: CellFields): TemplateCell & { portGroups?: number } {
    if (cell.shape === 'edge') {
      edgeTemplate ??= Object.fromEntries(
        Object.entries(cell).filter(
          ([key, value]) =>
            (key === 'attrs' || key === 'connector') && value !== undefined,
        ),
      )
      return compactCell(cell, 'edge', edgeTemplate)
    }
    const type = isCellObject(cell.data) ? cell.data.type : undefined
    const block = typeof type === 'string' ? templates.get(type) : undefined
    const name = block ? BLOCK_PREFIX + type : undefined
    if (!isCellObject(cell.ports) || !isCellObject(cell.ports.groups))
      return compactCell(cell, name, block)

    const { groups, ...ports } = cell.ports
    let index = portGroups.findIndex((saved) => isEqual(saved, groups))
    if (index < 0) index = portGroups.push(groups) - 1
    return {
      ...compactCell({ ...cell, ports }, name, block),
      portGroups: index,
    }
  }
  const graphModel: CellFields = {
    ...model.graphModel,
    subGraphs: mapCells(model.graphModel.subGraphs, encode),
  }
  delete graphModel.catalogVersion
  return {
    type: TEMPLATE_MODEL_TYPE,
    version: 1,
    catalogVersion,
    ...(edgeTemplate && { edgeTemplate }),
    ...(portGroups.length > 0 && { portGroups }),
    model: { graphModel, config: model.config },
  }
}

export function expandModel(input: unknown, templates: Templates): unknown {
  const parsed = modelFileSchema.safeParse(input)
  if (!parsed.success) throw new Error('模板模型文件格式或版本无效')
  const { model, catalogVersion, edgeTemplate, portGroups } = parsed.data
  const subGraphs = mapCells(model.graphModel.subGraphs, (packed) => {
    const name = packed.template
    const type = name?.startsWith(BLOCK_PREFIX)
      ? name.slice(BLOCK_PREFIX.length)
      : undefined
    const template =
      type !== undefined
        ? templates.get(type)
        : name === 'edge'
          ? edgeTemplate
          : undefined
    const cell = expandCell(packed, template)
    if (
      (name === 'edge' && cell.shape !== 'edge') ||
      (type !== undefined &&
        (!isCellObject(cell.data) ||
          cell.data.type !== type ||
          cell.shape === 'edge'))
    ) {
      throw new Error('图元类型与引用的模板不一致')
    }
    if (packed.portGroups !== undefined) {
      const groups = portGroups?.[packed.portGroups]
      if (
        !groups ||
        !isCellObject(cell.ports) ||
        Object.hasOwn(cell.ports, 'groups')
      )
        throw new Error('图元的端口组引用无效')
      cell.ports = { ...cell.ports, groups: structuredClone(groups) }
    }
    return cell
  })
  return {
    graphModel: { ...model.graphModel, subGraphs, catalogVersion },
    config: model.config,
  }
}
