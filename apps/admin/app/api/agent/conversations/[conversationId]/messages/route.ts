import { agentError, agentUser } from '@/lib/agent/access'
import { syncMessages, syncMessagesSchema } from '@/lib/agent/messages'
import { R } from '@repo/contract-http'

export async function PUT(
  request: Request,
  context: { params: Promise<{ conversationId: string }> },
) {
  try {
    const user = await agentUser(request)
    const { conversationId } = await context.params
    const input = syncMessagesSchema.safeParse(await request.json())
    if (!input.success) return R.error('无效的消息数据', 400)
    const saved = await syncMessages(user.id, conversationId, input.data)
    return saved ? R.ok() : R.error('对话不存在', 404)
  } catch (error) {
    return agentError(error)
  }
}
