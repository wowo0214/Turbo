import {
  createDiagramModel,
  listDiagramModels,
} from '@/lib/diagram-models/server'
import { createModelSchema } from '@/lib/schemas/graph-model'
import { R } from '@repo/contract-http'
import { withDiagramModelRequest } from './request'

export function GET(request: Request) {
  return withDiagramModelRequest(request, async (userId) =>
    R.ok(await listDiagramModels(userId)),
  )
}

export function POST(request: Request) {
  return withDiagramModelRequest(request, async (userId) => {
    const input = createModelSchema.safeParse(
      await request.json().catch(() => null),
    )
    if (!input.success) return R.error('无效的模型数据', 400)
    return R.created(await createDiagramModel(userId, input.data))
  })
}
