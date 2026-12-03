import { z } from 'zod'
import { saveDiagramModelContent } from '@/lib/diagram-models/server'
import {
  MODEL_REVISION_HEADER,
  modelContentSchema,
} from '@/lib/schemas/graph-model'
import { R } from '@repo/contract-http'
import { modelIdSchema, withDiagramModelRequest } from '../../request'

export function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return withDiagramModelRequest(request, async (userId) => {
    const id = modelIdSchema.safeParse((await params).id)
    if (!id.success) return R.error('无效的模型 ID', 400)
    const input = modelContentSchema.safeParse(
      await request.json().catch(() => null),
    )
    if (!input.success) return R.error('无效的模型数据', 400)
    const revision = request.headers.get(MODEL_REVISION_HEADER)
    if (
      revision !== null &&
      !z.iso.datetime({ precision: 3 }).safeParse(revision).success
    )
      return R.error('无效的模型修订时间', 400)
    const result = await saveDiagramModelContent(
      id.data,
      userId,
      input.data,
      revision,
    )
    if (result.status === 'conflict')
      return R.error('模型已修改，请重新打开后重试', 409)
    if (result.status === 'public')
      return R.error('公共模型不能保存，请导出模型', 403)
    if (result.status !== 'saved') return R.error('模型不存在', 404)

    const response = R.noContent()
    response.headers.set(MODEL_REVISION_HEADER, result.revision)
    return response
  })
}
