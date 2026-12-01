import { z } from 'zod'
import librariesSeed from '../../lib/block-catalog/libraries-seed.json' with { type: 'json' }
import seed from '../../lib/block-catalog/seed.json' with { type: 'json' }
import { catalogParametersSchema } from '../../lib/schemas/stencil.ts'
import { getCatalogDb } from './db.ts'

const viewSchema = z.record(z.string(), z.json())
const catalog = z
  .object({
    templates: z.record(z.string(), z.json()),
    metadataDefaults: z.record(z.string(), z.json()).optional(),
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
  .parse(seed)

const blocks = catalog.blocks.map(({ view, metadata, ...block }) => {
  if (typeof view === 'string' && !Object.hasOwn(catalog.views, view))
    throw new Error(`找不到模块 ${block.type} 的视图配置：${view}`)
  return {
    ...block,
    metadata: { ...catalog.metadataDefaults, ...metadata },
    view: typeof view === 'string' ? catalog.views[view] : view,
  }
})

const blocksOnly = process.argv.includes('--blocks-only')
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

try {
  await db.transaction(async ({ orm }) => {
    for (const [name, definition] of templates) {
      await orm.public.BlockTemplate.upsert({
        create: { name, definition },
        update: { definition },
      })
    }

    for (const { type, template, ...definition } of blocks) {
      await orm.public.CatalogBlock.upsert({
        conflictOn: { type },
        create: { type, template, definition },
        update: { template, definition },
      })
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
  })

  console.log(
    blocksOnly
      ? `已导入 ${templates.length} 个模板、${blocks.length} 个模块`
      : `已同步 ${templates.length} 个模板、${blocks.length} 个模块、${libraries.length} 个分类库`,
  )
} finally {
  await db.close()
}
