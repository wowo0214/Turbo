import { z } from 'zod'
import { db } from '@/app/prisma/db'
import { agentError, agentUser } from '@/lib/agent/access'
import { R } from '@repo/contract-http'

const createSchema = z.object({ title: z.string().trim().min(1).max(100) })

export async function GET(request: Request) {
  try {
    const user = await agentUser(request)
    const conversations = await db.orm.public.agentConversation
      .where({ userId: user.id, deleted: false })
      .orderBy((c) => c.updatedAt.desc())
      .select('id', 'title', 'pinned', 'createdAt', 'updatedAt')
      .all()
    return R.ok(conversations)
  } catch (error) {
    return agentError(error)
  }
}

export async function POST(request: Request) {
  try {
    const user = await agentUser(request)
    const input = createSchema.safeParse(await request.json())
    if (!input.success) return R.error('对话标题不能为空且不能超过100字', 400)
    const conversation = await db.orm.public.agentConversation.create({
      id: crypto.randomUUID(),
      userId: user.id,
      title: input.data.title,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })
    return R.created(conversation)
  } catch (error) {
    return agentError(error)
  }
}
