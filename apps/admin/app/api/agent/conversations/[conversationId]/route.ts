import { z } from 'zod'
import { db } from '@/app/prisma/db'
import { agentError, agentUser } from '@/lib/agent/access'
import { R } from '@repo/contract-http'

type Context = { params: Promise<{ conversationId: string }> }
const updateSchema = z
  .object({
    title: z.string().trim().min(1).max(100).optional(),
    pinned: z.boolean().optional(),
  })
  .refine((input) => input.title !== undefined || input.pinned !== undefined)

export async function GET(request: Request, context: Context) {
  try {
    const user = await agentUser(request)
    const { conversationId } = await context.params
    const conversation = await db.orm.public.agentConversation
      .where({
        id: conversationId,
        userId: user.id,
        deleted: false,
      })
      .first()
    if (!conversation) return R.error('对话不存在', 404)
    const messages = await db.orm.public.agentMessage
      .where({ conversationId })
      .orderBy((m) => m.sequence.asc())
      .all()
    return R.ok({ conversation, messages })
  } catch (error) {
    return agentError(error)
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    const user = await agentUser(request)
    const { conversationId } = await context.params
    const input = updateSchema.safeParse(await request.json())
    if (!input.success) return R.error('请提供有效的标题或置顶状态', 400)
    const conversation = await db.orm.public.agentConversation
      .where({
        id: conversationId,
        userId: user.id,
        deleted: false,
      })
      .update(input.data)
    return conversation ? R.ok(conversation) : R.error('对话不存在', 404)
  } catch (error) {
    return agentError(error)
  }
}

export async function DELETE(request: Request, context: Context) {
  try {
    const user = await agentUser(request)
    const { conversationId } = await context.params
    const conversation = await db.orm.public.agentConversation
      .where({
        id: conversationId,
        userId: user.id,
        deleted: false,
      })
      .delete()
    return conversation ? R.noContent() : R.error('对话不存在', 404)
  } catch (error) {
    return agentError(error)
  }
}
