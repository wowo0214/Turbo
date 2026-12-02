import { agentError, agentUser } from '@/lib/agent/access'
import { R } from '@repo/contract-http'

export async function GET(request: Request) {
  try {
    const user = await agentUser(request)
    return R.ok({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      image: user.image,
    })
  } catch (error) {
    return agentError(error)
  }
}
