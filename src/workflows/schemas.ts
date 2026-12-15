import { z } from 'zod'
const title = z.string().trim().min(1)
const step = z.object({ title, est_minutes: z.number().int() })
export const frameSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('question'),
    question: title.max(60),
    options: z.array(title.max(15)).min(2).max(4),
  }),
  z.object({ type: z.literal('brain_dump_pick'), items: z.array(title).min(1) }),
  z.object({
    type: z.literal('action_card'),
    title,
    background_summary: z.string().trim().max(300).default(''),
    steps: z.array(step).min(2).max(5),
  }),
  z.object({
    type: z.literal('split_card'),
    steps: z.array(step).min(2).max(3),
    background_patch: z.string().trim().max(300).optional(),
  }),
])
export type Frame = z.infer<typeof frameSchema>
export type Card = Extract<Frame, { steps: unknown }>
export type Mode = 'standard' | 'ultra_light'
export interface RequestSpec {
  workflow: 'W1' | 'W2'
  allowed: Frame['type'][]
  mode: Mode
  prompt: string
  context: string
}
