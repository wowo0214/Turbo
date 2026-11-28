import {
  shareDiagramModel,
  unshareDiagramModel,
} from '@/lib/diagram-models/server'
import { R } from '@repo/contract-http'
import { modelIdSchema, withDiagramModelRequest } from '../../request'

type Context = { params: Promise<{ id: string }> }

export function POST(request: Request, { params }: Context) {
  return withDiagramModelRequest(request, async (userId) => {
    const id = modelIdSchema.safeParse((await params).id)
    if (!id.success) return R.error('无效的模型 ID', 400)
    const result = await shareDiagramModel(id.data, userId)
    if (result.status === 'public') return R.error('该模型已是公共模型', 409)
    return result.status === 'shared'
      ? R.ok(result.model)
      : R.error('模型不存在', 404)
  })
}

export function DELETE(request: Request, { params }: Context) {
  return withDiagramModelRequest(request, async (userId) => {
    const id = modelIdSchema.safeParse((await params).id)
    if (!id.success) return R.error('无效的模型 ID', 400)
    const result = await unshareDiagramModel(id.data, userId)
    if (result.status === 'private') return R.error('该模型已是私有模型', 409)
    return result.status === 'unshared'
      ? R.ok(result.model)
      : R.error('模型不存在', 404)
  })
}
