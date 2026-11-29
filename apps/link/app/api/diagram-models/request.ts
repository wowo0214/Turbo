import { z } from 'zod'
import { R } from '@repo/contract-http'

const userIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9_-]+$/)

export const modelIdSchema = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.int().positive().max(2_147_483_647))

function isUniqueViolation(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  return (
    ('sqlState' in error && error.sqlState === '23505') ||
    ('code' in error && error.code === '23505') ||
    isUniqueViolation(error.cause)
  )
}

export async function withDiagramModelRequest(
  request: Request,
  action: (userId: string) => Promise<Response>,
) {
  const requestUrl = new URL(request.url)
  const userId = userIdSchema.safeParse(requestUrl.searchParams.get('userId'))
  if (!userId.success) return R.error('缺少或无效的 userId', 400)

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const originHeader = request.headers.get('origin')
    const originUrl = URL.parse(originHeader ?? '')
    if (process.env.LINK_WEB_URL) {
      const publicUrl = URL.parse(process.env.LINK_WEB_URL)
      if (!publicUrl || !['http:', 'https:'].includes(publicUrl.protocol))
        return R.error('模型服务公开地址配置无效', 500)
      if (originHeader !== publicUrl.origin)
        return R.error('请求来源不受信任', 403)
    } else {
      const host =
        request.headers.get('x-forwarded-host')?.split(',')[0]?.trim() ||
        request.headers.get('host') ||
        requestUrl.host
      if (
        !originUrl ||
        !['http:', 'https:'].includes(originUrl.protocol) ||
        originUrl.host !== host
      ) {
        return R.error('请求来源不受信任', 403)
      }
    }
  }

  try {
    const response = await action(userId.data)
    response.headers.set('Cache-Control', 'private, no-cache')
    return response
  } catch (error) {
    if (isUniqueViolation(error)) return R.error('模型名称已存在', 409)
    console.error('本地模型服务操作失败', error)
    return R.error('本地模型服务操作失败')
  }
}
