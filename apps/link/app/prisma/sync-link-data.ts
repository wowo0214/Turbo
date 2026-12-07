import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import librariesSeed from '../../lib/block-catalog/libraries-seed.json' with { type: 'json' }
import seed from '../../lib/block-catalog/seed.json' with { type: 'json' }
import { enumParameterError } from '../../lib/graph/block-parameter-rules.ts'
import { catalogParametersSchema } from '../../lib/schemas/stencil.ts'
import { getCatalogDb } from './db.ts'

const viewSchema = z.record(z.string(), z.json())
const catalog = z
  .object({
    version: z.int().positive(),
    templates: z.record(z.string(), z.json()),
    views: z.record(z.string(), viewSchema),
    blocks: z.array(
      z
        .object({
          type: z.string(),
          template: z.string(),
          parameters: catalogParametersSchema,
          metadata: z.record(z.string(), z.json()),
          view: z.union([z.string(), viewSchema]),
        })
        .catchall(z.json()),
    ),
  })
  .superRefine(({ blocks }, ctx) => {
    for (const [index, block] of blocks.entries()) {
      for (const [key, parameter] of Object.entries(block.parameters)) {
        if (parameter.default === undefined || !parameter.options) continue
        const message = enumParameterError(
          `${block.type}.${key}`,
          parameter.default,
          parameter.options,
        )
        if (message)
          ctx.addIssue({
            code: 'custom',
            path: ['blocks', index, 'parameters', key, 'default'],
            message,
          })
      }
    }
  })
  .parse(seed)

const { version } = catalog
const blocks = catalog.blocks.map(({ type, template, view, ...block }) => {
  if (typeof view === 'string' && !Object.hasOwn(catalog.views, view))
    throw new Error(`找不到模块 ${type} 的视图配置：${view}`)
  return {
    type,
    template,
    definition: {
      ...block,
      view: typeof view === 'string' ? catalog.views[view] : view,
    },
  }
})

const blocksOnly = process.argv.includes('--blocks-only')
const seedModels = process.argv.includes('--seed-models')
const libraries = blocksOnly
  ? []
  : z
      .array(
        z.object({
          id: z.number().int(),
          name: z.string(),
          ownerId: z.string(),
          kind: z.number().int().nullable(),
          isPublic: z.boolean(),
          position: z.number().int(),
        }),
      )
      .parse(librariesSeed)

const db = getCatalogDb()
const templates = Object.entries(catalog.templates)
const compareByType = (a: { type: string }, b: { type: string }) =>
  a.type.localeCompare(b.type)
let seededModel = false

try {
  await db.transaction(async ({ orm }) => {
    const publishedTemplates = await orm.public.BlockTemplate.where({ version })
      .select('name', 'definition')
      .all()
    const publishedBlocks = await orm.public.CatalogBlock.where({ version })
      .select('type', 'template', 'definition')
      .all()
    if (publishedTemplates.length || publishedBlocks.length) {
      const definitions = Object.fromEntries(
        publishedTemplates.map(({ name, definition }) => [name, definition]),
      )
      if (
        !isDeepStrictEqual(definitions, catalog.templates) ||
        !isDeepStrictEqual(
          publishedBlocks.sort(compareByType),
          blocks.sort(compareByType),
        )
      ) {
        throw new Error(
          `模块库 v${version} 已发布，请提高 seed.json 的 version 后再发布修改。`,
        )
      }
    } else {
      for (const [name, definition] of templates) {
        await orm.public.BlockTemplate.create({ version, name, definition })
      }
      for (const block of blocks) {
        await orm.public.CatalogBlock.create({ version, ...block })
      }
    }

    for (const lib of libraries) {
      await orm.public.CatalogLibrary.upsert({
        create: lib,
        update: {
          name: lib.name,
          ownerId: lib.ownerId,
          kind: lib.kind,
          isPublic: lib.isPublic,
          position: lib.position,
        },
      })
    }

    if (seedModels) {
      const existing = await orm.public.DiagramModel.where({
        creatorId: '8848',
        modelName: 'HY4-PID15',
      })
        .select('id')
        .first()
      if (!existing) {
        const raw = readFileSync(
          new URL(
            '../../__test__/_fixtures/HY4-PID15-json.json',
            import.meta.url,
          ),
          'utf8',
        )
        const fixture = z
          .object({
            graphModel: z.record(z.string(), z.json()),
            config: z.json(),
          })
          .parse(JSON.parse(raw))
        await orm.public.DiagramModel.create({
          creatorId: '8848',
          modelName: 'HY4-PID15',
          description: 'PID 闭环控制示例模型（模块库 v2，可用于测试一键升级）',
          isPublic: false,
          graphModel: { ...fixture.graphModel, catalogVersion: 2 },
          config: fixture.config,
        })
        seededModel = true
      }
    }
  })

  const modelSummary = seededModel ? '；已写入示例模型 HY4-PID15' : ''
  console.log(
    blocksOnly
      ? `模块库 v${version} 已就绪：${templates.length} 个模板、${blocks.length} 个模块${modelSummary}`
      : `模块库 v${version} 已就绪：${templates.length} 个模板、${blocks.length} 个模块；已同步 ${libraries.length} 个分类库${modelSummary}`,
  )
} finally {
  await db.close()
}
