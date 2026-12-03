import { z } from 'zod'
import { ROOT_GRAPH_ID } from '@/assets/constant'
import { IMAGE_FILE_MAX_SIZE } from '@/lib/image-file'
import {
  blockParameterOptionsSchema,
  blockParameterValuesSchema,
} from './stencil'
import type { CellAttrs, EdgeLabel, Graph } from '@antv/x6'

export const MODEL_REVISION_HEADER = 'x-link-model-revision'

type X6GraphJSON = ReturnType<Graph['toJSON']>
type X6Cell = X6GraphJSON['cells'][number]
export const LABEL_FONT_FIELDS = [
  'fontFamily',
  'fontSize',
  'fontWeight',
  'fontStyle',
] as const
export type LabelFontField = (typeof LABEL_FONT_FIELDS)[number]

export function omitLabelFontFields(
  label: CellAttrs[string],
  fields: readonly LabelFontField[],
) {
  const next = { ...label }
  for (const field of fields) delete next[field]
  if (next.style && typeof next.style === 'object') {
    const style = { ...next.style }
    for (const field of fields) delete style[field]
    if (Object.keys(style).length) next.style = style
    else delete next.style
  }
  return next
}

function keepAuthoredLabelFont(cell: X6Cell): X6Cell {
  if (cell.data?.blockType === 'ImageNode') return cell
  const overrides: LabelFontField[] = cell.data?.labelFontOverrides ?? []
  const inherited = LABEL_FONT_FIELDS.filter(
    (field) => !overrides.includes(field),
  )
  function cleanAttrs(attrs?: CellAttrs) {
    if (!attrs?.label) return attrs
    const label = omitLabelFontFields(attrs.label, inherited)
    const next = { ...attrs }
    if (Object.keys(label).length) next.label = label
    else delete next.label
    return Object.keys(next).length ? next : undefined
  }
  if (cell.shape === 'edge') {
    const sanitizeLabel = (label: EdgeLabel) => {
      const attrs = cleanAttrs(label.attrs)
      const next = { ...label }
      if (attrs) next.attrs = attrs
      else delete next.attrs
      return next
    }
    return {
      ...cell,
      ...(cell.defaultLabel && {
        defaultLabel: sanitizeLabel(cell.defaultLabel),
      }),
      ...(cell.labels && {
        labels: cell.labels.map((label: string | EdgeLabel) =>
          typeof label === 'string' ? label : sanitizeLabel(label),
        ),
      }),
    }
  }
  if (!cell.attrs?.label) return cell
  const attrs = cleanAttrs(cell.attrs)
  const next = { ...cell }
  if (attrs) next.attrs = attrs
  else delete next.attrs
  return next
}

export function normalizeGraphLabelFonts(graphJson: X6GraphJSON): X6GraphJSON {
  return { ...graphJson, cells: graphJson.cells.map(keepAuthoredLabelFont) }
}

const attrsSchema = z.looseObject({ label: z.looseObject({}).nullish() })
const edgeLabelSchema = z.looseObject({ attrs: attrsSchema.nullish() })

const cellSchema = z.looseObject({
  id: z.string().optional(),
  shape: z.string().optional(),
  parent: z.string().optional(),
  children: z.array(z.string()).optional(),
  attrs: attrsSchema.nullish(),
  defaultLabel: edgeLabelSchema.nullish(),
  labels: z.array(z.union([z.string(), edgeLabelSchema])).nullish(),
  data: z
    .looseObject({
      paramValues: blockParameterValuesSchema.optional(),
      paramOptions: blockParameterOptionsSchema.optional(),
      maskParam: blockParameterValuesSchema.optional(),
      labelFontOverrides: z.array(z.enum(LABEL_FONT_FIELDS)).optional(),
    })
    .nullish(),
})
const graphJsonSchema: z.ZodType<X6GraphJSON> = z
  .looseObject({
    cells: z.array(cellSchema.transform((cell) => cell as X6Cell)),
  })
  .transform(normalizeGraphLabelFonts)

const subGraphSchema = z.looseObject({
  id: z.string(),
  name: z.string(),
  deep: z.number(),
  parentId: z.string().nullable().default(null),
  childrenIds: z.array(z.string()),
  graphJson: graphJsonSchema,
})

const subGraphMapSchema = z.record(z.string(), subGraphSchema)
const storedGraphModelSchema = z.object({
  catalogVersion: z.number().int().positive().optional(),
  currentGraphId: z.string(),
  rootId: z.string(),
  hideAutomaticModuleNames: z.boolean().default(true),
  subGraphs: subGraphMapSchema,
  requiredCapabilities: z.array(z.string()).optional(),
})

type StoredGraphModel = z.infer<typeof storedGraphModelSchema>

const MARKUP_TAGS = new Set([
  'body',
  'circle',
  'div',
  'ellipse',
  'foreignObject',
  'g',
  'image',
  'line',
  'path',
  'polygon',
  'polyline',
  'rect',
  'text',
  'title',
  'tspan',
])
const URL_ATTRIBUTES = new Set(['href', 'xlinkhref', 'xlink:href', 'src'])

function isImageUrl(value: unknown) {
  if (value == null || value === '') return true
  if (typeof value !== 'string') return false
  return (
    /^\/stencil\/icons\/[a-z0-9-]+\.(?:png|svg)$/i.test(value) ||
    (value.length <= Math.ceil(IMAGE_FILE_MAX_SIZE / 3) * 4 + 32 &&
      /^data:image\/[a-z0-9.+-]+[;,]/i.test(value))
  )
}

function isMarkupDefinition(value: unknown) {
  const items = Array.isArray(value) ? value : [value]
  return items.every(
    (item: unknown) =>
      item != null &&
      typeof item === 'object' &&
      'tagName' in item &&
      typeof item.tagName === 'string' &&
      MARKUP_TAGS.has(item.tagName),
  )
}

// X6 的 JSON 支持直接构造 DOM，仅允许 Link 使用的图形标签与安全属性。
function isModelMarkupSafe(graphModel: { subGraphs: SubGraphMap }) {
  const pending: { value: unknown; scope: 'graph' | 'attrs' | 'data' }[] = [
    { value: graphModel.subGraphs, scope: 'graph' },
  ]
  for (let index = 0; index < pending.length; index++) {
    const { value, scope } = pending[index]
    if (!value || typeof value !== 'object') continue
    for (const [key, child] of Object.entries(value)) {
      const field = key.toLowerCase()
      if (
        field === '__proto__' ||
        field === 'prototype' ||
        field === 'constructor'
      )
        return false
      if (scope === 'graph') {
        if (
          field.endsWith('markup') &&
          child != null &&
          !isMarkupDefinition(child)
        )
          return false
        if (
          field === 'tagname' &&
          (typeof child !== 'string' || !MARKUP_TAGS.has(child))
        )
          return false
      }
      if (scope === 'attrs') {
        if (/^on[a-z]+$/.test(field) || field === 'html' || field === 'srcdoc')
          return false
        if (URL_ATTRIBUTES.has(field) && !isImageUrl(child)) return false
      }
      if (!child || typeof child !== 'object') continue
      let childScope = scope
      if (scope === 'graph' && field === 'attrs') childScope = 'attrs'
      if (scope === 'graph' && field === 'data') childScope = 'data'
      if (scope === 'data' && field === 'graphjson') childScope = 'graph'
      pending.push({ value: child, scope: childScope })
    }
  }
  return true
}

function isModelTreeValid({
  rootId,
  subGraphs,
}: {
  rootId: string
  subGraphs: SubGraphMap
}) {
  if (!Object.hasOwn(subGraphs, rootId) || subGraphs[rootId].parentId !== null)
    return false
  const visited = new Set<string>()
  const pending: string[] = [rootId]
  for (let index = 0; index < pending.length; index++) {
    const id = pending[index]
    const graph = subGraphs[id]
    if (graph.id !== id || visited.has(id)) return false
    visited.add(id)
    for (const child of graph.childrenIds) {
      if (!Object.hasOwn(subGraphs, child) || subGraphs[child].parentId !== id)
        return false
      pending.push(child)
    }
  }
  return visited.size === Object.keys(subGraphs).length
}

const entryGraphModelSchema = storedGraphModelSchema.transform(
  (model, ctx): StoredGraphModel & { rootId: typeof ROOT_GRAPH_ID } => {
    const { rootId, currentGraphId, subGraphs } = model
    if (
      !Object.hasOwn(subGraphs, rootId) ||
      !Object.hasOwn(subGraphs, currentGraphId) ||
      (rootId !== ROOT_GRAPH_ID && Object.hasOwn(subGraphs, ROOT_GRAPH_ID))
    ) {
      ctx.issues.push({
        code: 'custom',
        message: '根图或当前图层 ID 无效',
        input: model,
      })
      return z.NEVER
    }

    const normalizeId = (id: string) => (id === rootId ? ROOT_GRAPH_ID : id)
    const normalized =
      rootId === ROOT_GRAPH_ID
        ? { ...model, rootId }
        : {
            ...model,
            rootId: ROOT_GRAPH_ID,
            currentGraphId: normalizeId(currentGraphId),
            subGraphs: Object.fromEntries(
              Object.entries(subGraphs).map(([id, graph]) => [
                normalizeId(id),
                {
                  ...graph,
                  id: normalizeId(graph.id),
                  parentId:
                    graph.parentId === null
                      ? null
                      : normalizeId(graph.parentId),
                  childrenIds: graph.childrenIds.map(normalizeId),
                },
              ]),
            ),
          }

    if (!isModelTreeValid(normalized)) {
      ctx.issues.push({
        code: 'custom',
        message: '模型的子系统层级无效',
        input: model,
      })
      return z.NEVER
    }
    if (!isModelMarkupSafe(normalized)) {
      ctx.issues.push({
        code: 'custom',
        message: '模型包含不受支持的图形内容',
        input: model,
      })
      return z.NEVER
    }

    return normalized
  },
)

const stepTypeSchema = z.enum(['VariableStep', 'FixedStep'])
const interpreterConfigSchema = z.looseObject({
  Step: stepTypeSchema,
  SimFixedStep: z.string(),
  SimSolver: z.string(),
  StartTime: z.string(),
  StopTime: z.string(),
  MaxDataPoints: z.string(),
  SimMaxStep: z.string(),
  SimMinStep: z.string(),
  SimInitialStep: z.string(),
  SimRelTol: z.string(),
  SimAbsTol: z.string(),
  ComFixedStep: z.string(),
  ComSolver: z.string(),
  SystemTargetFile: z.string(),
  PacketSize: z.string(),
})

export const modelContentSchema = z.object({
  graphModel: entryGraphModelSchema,
  config: interpreterConfigSchema,
})

const modelName = z.string().trim().min(1).max(100)
const description = z.string().max(500)
export const createModelSchema = modelContentSchema.extend({
  modelName,
  description,
})
export const updateModelSchema = z.object({
  modelName: modelName.optional(),
  description: description.optional(),
})

const modelId = z.union([z.string(), z.number()])
export const diagramModelSummarySchema = z.object({
  catalogVersion: z.number().int().positive().optional(),
  id: modelId,
  modelName: z.string(),
  description: z.string(),
  author: z.string().nullish(),
  creatorId: modelId,
  visibility: z.enum(['public', 'private']),
  lastUpdate: z.string(),
})
export const diagramModelDetailSchema = diagramModelSummarySchema.extend(
  modelContentSchema.shape,
)
export const diagramModelListSchema = z.object({
  upgradeCatalogVersion: z.number().int().positive().optional(),
  publicModels: z.array(diagramModelSummarySchema),
  privateModels: z.array(diagramModelSummarySchema),
})

export type EntryGraphModel = z.infer<typeof entryGraphModelSchema>
export type GraphJSON = z.infer<typeof graphJsonSchema>
export type SubGraphItem = z.infer<typeof subGraphSchema>
export type SubGraphMap = z.infer<typeof subGraphMapSchema>
export type InterpreterConfig = z.infer<typeof interpreterConfigSchema>
export type StepType = z.infer<typeof stepTypeSchema>
export type ModelContent = z.infer<typeof modelContentSchema>
export type CreateModelInput = z.infer<typeof createModelSchema>
export type UpdateModelInput = z.infer<typeof updateModelSchema>
export type DiagramModelDetail = z.infer<typeof diagramModelDetailSchema>
export type DiagramModelSummary = z.infer<typeof diagramModelSummarySchema>
