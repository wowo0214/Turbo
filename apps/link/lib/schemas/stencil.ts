import { z } from 'zod'
import type { NodeMetadata } from '@antv/x6'

export const blockParameterValuesSchema = z.preprocess(
  (value) => (Array.isArray(value) && value.length === 0 ? {} : value),
  z.record(z.string(), z.string()),
)
export const blockParameterOptionsSchema = z.record(
  z.string(),
  z.array(z.string()),
)
export const catalogParametersSchema = z.record(
  z.string(),
  z
    .object({
      default: z.string().optional(),
      label: z.string().optional(),
      options: z.array(z.string()).optional(),
    })
    .catchall(z.json()),
)

const blockDefinitionSchema = z.object({
  id: z.uuid(),
  type: z.string(),
  label: z.string(),
  template: z.string(),
  solver: z.object({ blockType: z.string(), srcBlock: z.string() }),
  parameters: catalogParametersSchema,
  metadata: z.record(z.string(), z.unknown()),
  view: z.looseObject({
    shape: z.string(),
    width: z.number(),
    height: z.number(),
    attrs: z.record(z.string(), z.record(z.string(), z.unknown())),
  }),
  image: z.string().startsWith('/stencil/icons/').optional(),
})

const blockTemplateSchema = z.object({
  markup: z.array(
    z.looseObject({ tagName: z.string(), selector: z.string().optional() }),
  ),
  body: z.record(z.string(), z.unknown()),
})

// 业务自定义数据
const blockDataSchema = z.looseObject({
  blockType: z.string(),
  title: z.string(),
  srcBlock: z.string(),
  description: z.string(),
  paramValues: blockParameterValuesSchema,
  paramLables: blockParameterValuesSchema.optional(),
  paramOptions: blockParameterOptionsSchema.optional(),
  maskParam: blockParameterValuesSchema.optional(),
  level: z.number(),
  imageMode: z.enum(['snapshot', 'custom']).optional(),
})

export type BlockData = z.infer<typeof blockDataSchema>

export const blockSchema = z
  .looseObject({
    shape: z.string(),
    width: z.number(),
    height: z.number(),
    attrs: z.record(z.string(), z.unknown()),
    data: blockDataSchema,
  })
  .transform(
    (block) => block as Omit<NodeMetadata, 'data'> & { data: BlockData },
  )

const blockLibrarySchema = z.looseObject({
  id: z.number(),
  name: z.string(),
  description: z.string().nullish(),
})

export const blockCatalogSchema = z.object({
  data: z.object({
    version: z.number().int().positive(),
    templates: z.record(z.string(), blockTemplateSchema),
    blocks: z.array(blockDefinitionSchema),
    memberships: z.array(
      z.object({
        libraryId: z.number(),
        blocks: z.array(
          z.object({ type: z.string(), label: z.string().optional() }),
        ),
      }),
    ),
  }),
})
export const blockLibrariesSchema = z.object({
  data: z.array(blockLibrarySchema),
})

export type Block = z.infer<typeof blockSchema>
export type BlockDefinition = z.infer<typeof blockDefinitionSchema>
export type BlockCatalog = z.infer<typeof blockCatalogSchema>['data']
export type BlockTemplate = z.infer<typeof blockTemplateSchema>
export type BlockLibrary = z.infer<typeof blockLibrarySchema>
