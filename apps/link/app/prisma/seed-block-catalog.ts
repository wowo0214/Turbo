import { z } from 'zod'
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
  })

  console.log(
    `已导入 ${templates.length} 个模板、${catalog.blocks.length} 个模块`,
  )
} finally {
  await db.close()
}
