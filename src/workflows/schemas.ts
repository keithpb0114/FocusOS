import { z } from 'zod'
import { ALL_GOAL_SLOTS } from '../domain/widgets'
import { coachWidgetSchema, handoffProposalSchema, thoughtWidgetSchema, weeklyRhythmSchema } from './widgets'

const title = z.string().trim().min(1)
const step = z.object({ title, est_minutes: z.number().int() })
export const PLAN_STEP_LIMITS = { minSteps: 2, maxSteps: 6, minMinutes: 2, maxMinutes: 60 } as const
const planSteps = z.array(step).min(PLAN_STEP_LIMITS.minSteps).max(PLAN_STEP_LIMITS.maxSteps)
const taskType = z.enum(['learning', 'creation', 'engineering', 'errand', 'fuzzy'])
const cognitive = z.enum([
  'micro_commitment',
  'ugly_first_draft',
  'zeigarnik_offload',
  'affect_labeling',
  'woop_obstacle',
  'timebox_rhythm',
])
export type TaskType = z.infer<typeof taskType>
export type CognitiveTag = z.infer<typeof cognitive>
const meta = z
  .object({
    task_type: taskType.optional(),
    time_budget_min: z.number().int().positive().optional(),
    cognitive_signal: cognitive.optional(),
    readiness_note: title.max(100).optional(),
    fp_lens: z.object({ essence: title.max(80), stripped_assumption: title.max(80).optional() }).optional(),
  })
  .optional()
export const memoryNoteSchema = z.object({
  scope: z.enum(['goal', 'reflection', 'coping']),
  topic: title.max(40),
  difficulty: title.max(80),
  effective_strategy: title.max(100),
  cognitive_tag: cognitive.optional(),
})
export type MemoryNote = z.infer<typeof memoryNoteSchema>
const memory_note = memoryNoteSchema.optional()
const known_facts = z.array(title.max(30)).max(6).optional()
export const planningAnalysisSchema = z.object({
  essence: title.max(100),
  stripped_assumption: title.max(100).optional(),
  reality_check: title.max(120).optional(),
  time_math: title.max(80).optional(),
  known_facts,
  filled_slots: z.preprocess((value) => {
    if (value == null) return undefined
    if (typeof value !== 'object' || Array.isArray(value)) return value
    return Object.fromEntries(Object.entries(value).filter(([key, slot]) =>
      ALL_GOAL_SLOTS.some((allowed) => key === allowed) && slot != null && String(slot).trim(),
    ))
  }, z.partialRecord(z.enum(ALL_GOAL_SLOTS), title).optional()),
})
export type PlanningAnalysis = z.infer<typeof planningAnalysisSchema>
const analysis = planningAnalysisSchema.optional()
export const frameSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('coach_turn'),
    reply: title.max(240),
    known_facts,
    widgets: z.array(coachWidgetSchema).max(2).optional(),
    quick_replies: z.array(title.max(24)).max(4).optional(),
    can_generate_plan: z.boolean().optional(),
    analysis,
    meta,
  }),
  z.object({
    type: z.literal('thought_reply'),
    reply: title.max(400),
    widgets: z.array(thoughtWidgetSchema).max(1).optional(),
    handoff_proposal: handoffProposalSchema.optional(),
    memory_note,
    analysis,
    meta,
  }),
  z.object({
    type: z.literal('question'),
    meta,
    question: title.max(80),
    suggestion: title.max(60).optional(),
    options: z.array(title.max(20)).min(2).max(4),
  }),
  z
    .object({
      type: z.literal('skeleton_card'),
      meta,
      title,
      background_summary: z.string().trim().max(300),
      analysis,
      horizon: title.max(40).optional(),
      feasibility_note: title.max(240).optional(),
      stages: z.array(z.object({
        title,
        timeframe: title.max(30).optional(),
        milestone: title.max(120).optional(),
        rhythm: title.max(120).optional(),
      })).min(2).max(5),
      weekly_rhythm: weeklyRhythmSchema.optional(),
      recommended_stage_index: z.number().int().nonnegative(),
    })
    .refine((s) => s.recommended_stage_index < s.stages.length, '主攻阶段索引越界'),
  z
    .object({
      type: z.literal('goal_detail_card'),
      analysis,
      meta,
      memory_note,
      tasks: z
        .array(
          z.object({
            title,
            background_summary: z.string().trim().max(300).default(''),
            steps: planSteps.optional(),
          }),
        )
        .min(2)
        .max(5),
    })
    .refine((d) => d.tasks.filter((t) => t.steps).length === 1, '仅一个首选任务含步骤'),
  z.object({
    type: z.literal('brain_dump_pick'),
    meta,
    memory_note,
    items: z.array(title).min(1),
    empathy_line: title.max(60).optional(),
    deferred: z.array(title).max(6).optional(),
  }),
  z.object({
    type: z.literal('action_card'),
    analysis,
    title,
    background_summary: z.string().trim().max(300).default(''),
    meta,
    memory_note,
    steps: planSteps,
  }),
  z.object({
    type: z.literal('split_card'),
    meta,
    memory_note,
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
  workflow: 'W1' | 'W2' | 'CHAT'
  allowed: Frame['type'][]
  mode: Mode
  prompt: string
  context: string
  explicitBudgetMin?: number
  taskType?: TaskType
  hits?: number
}
