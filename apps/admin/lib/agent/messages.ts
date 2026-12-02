import { z } from 'zod'
import { db } from '@/app/prisma/db'

export const syncMessagesSchema = z
  .object({
    messages: z
      .array(
        z.object({
          id: z.string().min(1),
          role: z.enum(['user', 'assistant']),
          parts: z.array(z.json()),
          metadata: z.json().optional(),
        }),
      )
      .min(1),
    status: z.enum(['generating', 'completed', 'stopped', 'failed']),
  })
  .refine(
    (input) =>
      new Set(input.messages.map((message) => message.id)).size ===
      input.messages.length,
  )

export async function syncMessages(
  userId: string,
  conversationId: string,
  input: z.infer<typeof syncMessagesSchema>,
) {
  return db.transaction(async (tx) => {
    const conversation = await tx.orm.public.agentConversation
      .where({ id: conversationId, userId, deleted: false })
      .update({ updatedAt: new Date().toISOString() })
    if (!conversation) return false
    const stored = await tx.orm.public.agentMessage
      .where({ conversationId })
      .orderBy((m) => m.sequence.asc())
      .all()
    if (
      stored.some((message, index) => input.messages[index]?.id !== message.id)
    ) {
      throw new Error('Conversation history changed during generation')
    }
    for (const [sequence, message] of input.messages.entries()) {
      const previous = stored[sequence]
      const status =
        message.role === 'assistant' && sequence === input.messages.length - 1
          ? input.status
          : (previous?.status ?? 'completed')
      const data = {
        parts: message.parts,
        metadata: message.metadata ?? null,
        status,
      }
      if (previous) {
        await tx.orm.public.agentMessage
          .where({ id: message.id, conversationId })
          .update(data)
      } else {
        await tx.orm.public.agentMessage.create({
          id: message.id,
          conversationId,
          sequence,
          role: message.role,
          ...data,
          createdAt: new Date().toISOString(),
        })
      }
    }
    return true
  })
}
