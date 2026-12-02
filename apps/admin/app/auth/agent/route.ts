import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth/auth'
import { R } from '@repo/contract-http'

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const state = params.get('state')
  const client = params.get('client') ?? 'agent'
  if (client !== 'agent' && client !== 'eve')
    return R.error('未知的登录客户端', 400)
  const agentUrl =
    client === 'eve'
      ? (process.env.EVE_PUBLIC_URL ?? 'http://localhost:3004')
      : (process.env.AGENT_PUBLIC_URL ?? 'http://agent.localhost')
  if (!state || !/^[a-f0-9-]{36}$/.test(state))
    return NextResponse.redirect(new URL('/api/auth/login', agentUrl))
  const session = await auth.api.getSession({
    headers: request.headers,
    query: { disableCookieCache: true },
  })
  if (!session || session.user.isAnonymous) {
    const login = new URL(
      '/auth/sign-in',
      process.env.BETTER_AUTH_URL ?? 'http://admin.localhost',
    )
    login.searchParams.set(
      'redirectTo',
      `/auth/agent?state=${state}&client=${client}`,
    )
    return NextResponse.redirect(login)
  }
  const { token } = await auth.api.generateOneTimeToken({
    headers: request.headers,
  })
  const callback = new URL('/api/auth/callback', agentUrl)
  callback.searchParams.set('state', state)
  callback.searchParams.set('token', token)
  const response = NextResponse.redirect(callback)
  response.headers.set('Cache-Control', 'no-store')
  response.headers.set('Referrer-Policy', 'no-referrer')
  return response
}
