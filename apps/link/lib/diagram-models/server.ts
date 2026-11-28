import { or } from '@prisma/orm-postgres/orm-client'
import { z } from 'zod'
import { getCatalogDb } from '@/app/prisma/db'
import { modelContentSchema } from '@/lib/schemas/graph-model'
import type { Models } from '@/app/prisma/contract.d'
import type {
  CreateModelInput,
  DiagramModelSummary,
  ModelContent,
  UpdateModelInput,
} from '@/lib/schemas/graph-model'

const summaryFields = [
  'id',
  'creatorId',
  'modelName',
  'description',
  'isPublic',
  'lastUpdate',
] as const

const jsonModelContent = z.object({ graphModel: z.json(), config: z.json() })

function now() {
  return new Date().toISOString() as Models.public_DiagramModel['lastUpdate']
}

function toSummary(
  row: Pick<Models.public_DiagramModel, (typeof summaryFields)[number]>,
): DiagramModelSummary {
  return {
    id: row.id,
    creatorId: row.creatorId,
    modelName: row.modelName,
    description: row.description,
    author: row.creatorId,
    visibility: row.isPublic ? 'public' : 'private',
    lastUpdate: new Date(row.lastUpdate).toISOString(),
  }
}

function modelsOwnedBy(id: number, creatorId: string) {
  return getCatalogDb().orm.public.DiagramModel.where({ id, creatorId })
}

export async function listDiagramModels(creatorId: string) {
  const rows = await getCatalogDb()
    .orm.public.DiagramModel.where((model) =>
      or(model.isPublic.eq(true), model.creatorId.eq(creatorId)),
    )
    .select(...summaryFields)
    .orderBy([(model) => model.lastUpdate.desc(), (model) => model.id.desc()])
    .all()

  return {
    publicModels: rows.filter((row) => row.isPublic).map(toSummary),
    privateModels: rows
      .filter((row) => row.creatorId === creatorId)
      .map(toSummary),
  }
}

export async function readDiagramModel(id: number, creatorId: string) {
  const row = await getCatalogDb()
    .orm.public.DiagramModel.where({ id })
    .where((model) =>
      or(model.isPublic.eq(true), model.creatorId.eq(creatorId)),
    )
    .first()

  if (!row) return null
  const content = modelContentSchema.parse({
    graphModel: row.graphModel,
    config: row.config,
  })
  return { ...toSummary(row), ...content }
}

export async function createDiagramModel(
  creatorId: string,
  input: CreateModelInput,
) {
  const { modelName, description } = input
  const row = await getCatalogDb()
    .orm.public.DiagramModel.select(...summaryFields)
    .create({
      creatorId,
      modelName,
      description,
      ...jsonModelContent.parse(input),
    })

  return toSummary(row)
}

export async function updateDiagramModel(
  id: number,
  creatorId: string,
  input: UpdateModelInput,
): Promise<
  | { status: 'updated'; model: DiagramModelSummary }
  | { status: 'public' | 'not-found' }
> {
  const [row] = await modelsOwnedBy(id, creatorId)
    .select(...summaryFields)
    .updateAll({ ...input, lastUpdate: now() })
  if (row) return { status: 'updated', model: toSummary(row) }

  const publicModel = await getCatalogDb()
    .orm.public.DiagramModel.where({ id, isPublic: true })
    .select('id')
    .first()
  return { status: publicModel ? 'public' : 'not-found' }
}

export async function saveDiagramModelContent(
  id: number,
  creatorId: string,
  content: ModelContent,
): Promise<
  { status: 'saved'; revision: string } | { status: 'public' | 'not-found' }
> {
  const [row] = await modelsOwnedBy(id, creatorId)
    .select('lastUpdate')
    .updateAll({
      ...jsonModelContent.parse(content),
      lastUpdate: now(),
    })
  if (row) {
    return { status: 'saved', revision: new Date(row.lastUpdate).toISOString() }
  }

  const publicModel = await getCatalogDb()
    .orm.public.DiagramModel.where({ id, isPublic: true })
    .select('id')
    .first()
  return { status: publicModel ? 'public' : 'not-found' }
}

export async function shareDiagramModel(
  id: number,
  creatorId: string,
): Promise<
  | { status: 'shared'; model: DiagramModelSummary }
  | { status: 'public' | 'not-found' }
> {
  const [row] = await modelsOwnedBy(id, creatorId)
    .where({ isPublic: false })
    .select(...summaryFields)
    .updateAll({ isPublic: true, lastUpdate: now() })
  if (row) return { status: 'shared', model: toSummary(row) }

  const publicModel = await getCatalogDb()
    .orm.public.DiagramModel.where({ id, isPublic: true })
    .select('id')
    .first()
  return { status: publicModel ? 'public' : 'not-found' }
}

export async function unshareDiagramModel(
  id: number,
  creatorId: string,
): Promise<
  | { status: 'unshared'; model: DiagramModelSummary }
  | { status: 'private' | 'not-found' }
> {
  const [row] = await modelsOwnedBy(id, creatorId)
    .where({ isPublic: true })
    .select(...summaryFields)
    .updateAll({ isPublic: false, lastUpdate: now() })
  if (row) return { status: 'unshared', model: toSummary(row) }

  const privateModel = await modelsOwnedBy(id, creatorId)
    .where({ isPublic: false })
    .select('id')
    .first()
  return { status: privateModel ? 'private' : 'not-found' }
}

export async function deleteDiagramModel(
  id: number,
  creatorId: string,
): Promise<'deleted' | 'public' | 'not-found'> {
  const count = await modelsOwnedBy(id, creatorId).deleteAndCount()
  if (count > 0) return 'deleted'

  const publicModel = await getCatalogDb()
    .orm.public.DiagramModel.where({ id, isPublic: true })
    .select('id')
    .first()
  return publicModel ? 'public' : 'not-found'
}
