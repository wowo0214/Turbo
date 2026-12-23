import { z } from 'zod'
import type { ModelStateSnapshot } from '../eval/grader'

const modelStateSchema = z.object({
  nodes: z.array(
    z.object({
      id: z.string(),
      type: z.string(),
      parameters: z.record(z.string(), z.unknown()),
    }),
  ),
  edges: z.array(
    z.object({
      id: z.string(),
      source: z
        .object({
          cell: z.string(),
          port: z.string().optional(),
        })
        .nullable(),
      target: z.object({ cell: z.string(), port: z.string().optional() }),
    }),
  ),
})

export function parseModelState(raw: unknown): ModelStateSnapshot {
  return modelStateSchema.parse(raw)
}
