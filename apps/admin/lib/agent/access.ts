import { auth } from '@/lib/auth/auth'
import { PermissionError, requirePermission } from '@/lib/permissions/server'
import { R } from '@repo/contract-http'

export async function agentUser(request: Request) {
  const origin = request.headers.get('origin')
  if (
    request.method !== 'GET' &&
    origin &&
    ![process.env.BETTER_AUTH_URL, process.env.AGENT_PUBLIC_URL].includes(
      origin,
    )
  ) {
    throw new PermissionError(403, '请求来源不受信任')
  }
  const session = await auth.api.getSession({
    headers: request.headers,
    query: { disableCookieCache: true },
  })
  if (!session || session.user.isAnonymous)
    throw new PermissionError(401, '请先使用正式账号登录')
  await requirePermission(session.user, 'agent:use')
  return session.user
}

export function agentError(error: unknown) {
  if (error instanceof PermissionError)
    return R.error(error.message, error.status)
  console.error('Agent data request failed', error)
  return R.error('暂时无法访问对话数据')
}
