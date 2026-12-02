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

export async function readLocalBlockCatalog(requestedVersion?: number) {
  const orm = getCatalogDb().orm.public
  const catalog = orm.CatalogBlock
  const version =
    requestedVersion ??
    (
      await catalog
        .select('version')
        .orderBy((block) => block.version.desc())
        .first()
    )?.version
  if (version === undefined) return null
  const [rows, visualTemplates] = await Promise.all([
    catalog
      .where({ version })
      .select('id', 'type', 'template', 'definition')
      .orderBy((block) => block.type.asc())
      .all(),
    orm.BlockTemplate.where({ version }).select('name', 'definition').all(),
  ])

  if (!rows.length) return null
  const templates = Object.fromEntries(
    visualTemplates.map(({ name, definition }) => [name, definition]),
  )
  const blocks = rows.map(({ id, type, template, definition }) => ({
    ...catalogDefinitionSchema.parse(definition),
    id,
    type,
    template,
  }))

  const types = new Set(blocks.map((block) => block.type))
  return {
    version,
    templates,
    blocks,
    memberships: memberships.map((group) => ({
      ...group,
      blocks: group.blocks.filter((block) => types.has(block.type)),
    })),
  }
}
