import { z } from 'zod'
const title = z.string().trim().min(1)
const step = z.object({ title, est_minutes: z.number().int() })
export const frameSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('question'),
    question: title.max(60),
    options: z.array(title.max(15)).min(2).max(4),
  }),
  z
    .object({
      type: z.literal('skeleton_card'),
      title,
      background_summary: z.string().trim().max(300),
      stages: z.array(z.object({ title })).min(2).max(5),
      recommended_stage_index: z.number().int().nonnegative(),
    })
    .refine((s) => s.recommended_stage_index < s.stages.length, '主攻阶段索引越界'),
  z
    .object({
      type: z.literal('goal_detail_card'),
      tasks: z
        .array(
          z.object({
            title,
            background_summary: z.string().trim().max(300).default(''),
            steps: z.array(step).min(2).max(5).optional(),
          }),
        )
        .min(2)
        .max(5),
    })
    .refine((d) => d.tasks.filter((t) => t.steps).length === 1, '仅一个首选任务含步骤'),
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
export type Skeleton = Extract<Frame, { type: 'skeleton_card' }>
export type Detail = Extract<Frame, { type: 'goal_detail_card' }>
export type Card = Extract<Frame, { steps: unknown }>
export type Mode = 'standard' | 'ultra_light'
export interface RequestSpec {
  workflow: 'W1' | 'W2'
  allowed: Frame['type'][]
  mode: Mode
  prompt: string
  context: string
}
