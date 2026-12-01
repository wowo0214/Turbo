import { z } from 'zod'
import { getCatalogDb } from '../../app/prisma/db.ts'
import { catalogParametersSchema } from '../schemas/stencil.ts'
import membershipGroups from './memberships.json' with { type: 'json' }

const catalogDefinitionSchema = z.looseObject({
  parameters: catalogParametersSchema,
})
const memberships = membershipGroups.map(({ libraryId, blocks }) => ({
  libraryId,
  blocks: blocks.map((entry) =>
    typeof entry === 'string' ? { type: entry } : entry,
  ),
}))

export function readLocalBlockLibraries() {
  return getCatalogDb()
    .orm.public.CatalogLibrary.select('id', 'name')
    .orderBy([
      (library) => library.position.asc(),
      (library) => library.id.asc(),
    ])
    .all()
}

export async function readLocalBlockCatalog() {
  const rows = await getCatalogDb()
    .orm.public.CatalogBlock.include('visualTemplate', (template) =>
      template.select('name', 'definition'),
    )
    .orderBy((block) => block.type.asc())
    .all()

  const templates = Object.fromEntries(
    rows.map(({ template, visualTemplate }) => {
      if (!visualTemplate) throw new Error(`找不到模块模板 ${template}`)
      return [visualTemplate.name, visualTemplate.definition]
    }),
  )
  const blocks = rows.map(({ id, type, template, definition }) => ({
    ...catalogDefinitionSchema.parse(definition),
    id,
    type,
    template,
  }))

  return { templates, blocks, memberships }
}
