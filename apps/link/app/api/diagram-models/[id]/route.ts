import {
  deleteDiagramModel,
  readDiagramModel,
  updateDiagramModel,
} from '@/lib/diagram-models/server'
import { updateModelSchema } from '@/lib/schemas/graph-model'
import { R } from '@repo/contract-http'
import { modelIdSchema, withDiagramModelRequest } from '../request'

type Context = { params: Promise<{ id: string }> }

export function GET(request: Request, { params }: Context) {
  return withDiagramModelRequest(request, async (userId) => {
    const id = modelIdSchema.safeParse((await params).id)
    if (!id.success) return R.error('无效的模型 ID', 400)
    const model = await readDiagramModel(id.data, userId)
    return model ? R.ok(model) : R.error('模型不存在', 404)
  })
}

export function PATCH(request: Request, { params }: Context) {
  return withDiagramModelRequest(request, async (userId) => {
    const id = modelIdSchema.safeParse((await params).id)
    if (!id.success) return R.error('无效的模型 ID', 400)
    const input = updateModelSchema.safeParse(
      await request.json().catch(() => null),
    )
    if (!input.success) return R.error('无效的模型数据', 400)
    const result = await updateDiagramModel(id.data, userId, input.data)
    if (result.status === 'public') return R.error('公共模型不可修改', 403)
    return result.status === 'updated'
      ? R.ok(result.model)
      : R.error('模型不存在', 404)
  })
}

export function DELETE(request: Request, { params }: Context) {
  return withDiagramModelRequest(request, async (userId) => {
    const id = modelIdSchema.safeParse((await params).id)
    if (!id.success) return R.error('无效的模型 ID', 400)
    const result = await deleteDiagramModel(id.data, userId)
    if (result === 'public') return R.error('公共模型不可删除', 403)
    return result === 'deleted' ? R.noContent() : R.error('模型不存在', 404)
  })
}
