import { z } from 'zod'
import librariesSeed from '../../lib/block-catalog/libraries-seed.json' with { type: 'json' }
import seed from '../../lib/block-catalog/seed.json' with { type: 'json' }
import { catalogParametersSchema } from '../../lib/schemas/stencil.ts'
import { getCatalogDb } from './db.ts'

const catalog = z
  .object({
    templates: z.record(z.string(), z.json()),
    blocks: z.array(
      z
        .object({
          type: z.string(),
          template: z.string(),
          parameters: catalogParametersSchema,
        })
        .catchall(z.json()),
    ),
  })
  .parse(seed)

const libraries = z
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

    for (const { type, template, ...definition } of catalog.blocks) {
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
    `已同步 ${templates.length} 个模板、${catalog.blocks.length} 个模块、${libraries.length} 个分类库`,
  )
} finally {
  await db.close()
}
