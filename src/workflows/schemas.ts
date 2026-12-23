import { z } from 'zod'
import { stanceInput } from '../domain/threadStance'
import { COGNITIVE_TAGS, type StepBounds } from '../domain/entities'
import { ALL_GOAL_SLOTS, type BeliefItem, type ReactStep } from '../domain/widgets'
import { coachWidgetSchema, handoffProposalSchema, thoughtWidgetSchema, weeklyRhythmSchema } from './widgets'

const title = z.string().trim().min(1)
const step = z.object({ title, est_minutes: z.number().int() })
export const PLAN_STEP_LIMITS = { minSteps: 2, maxSteps: 6, minMinutes: 2, maxMinutes: 60 } as const
const planSteps = z.array(step).min(PLAN_STEP_LIMITS.minSteps).max(PLAN_STEP_LIMITS.maxSteps)
const taskType = z.enum(['learning', 'creation', 'engineering', 'errand', 'fuzzy'])
const cognitive = z.enum(COGNITIVE_TAGS)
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
export const profilePatchSchema = z.object({
  role_stage: z.string().trim().max(40).optional(),
  peak_periods: z.array(title.max(40)).max(5).optional(),
  common_blockers: z.array(title.max(24)).max(6).optional(),
  current_focus_note: z.string().trim().max(160).optional(),
  coach_tone: z.enum(['warm', 'direct', 'ultra_gentle']).optional(),
})
const profile_suggestion = z.object({ reason: title.max(80), patch: profilePatchSchema }).optional()
export const memoryMergeSchema = z.object({
  remove_ids: z.array(title),
  // Retain an explicit destination for validation, never as the authority for assignment.
  upsert: z.array(memoryNoteSchema.extend({ goal_id: title.nullish() })).max(10),
})
export const consolidationCardSchema = z.object({
  type: z.literal('consolidation_card'),
  meta: z.never().optional(),
  summary: title.max(140),
  has_changes: z.boolean(),
  profile_patch: profilePatchSchema.optional(),
  memory_ops: memoryMergeSchema.optional(),
}).refine((card) => !card.has_changes || Object.keys(card.profile_patch ?? {}).length > 0 ||
  !!card.memory_ops?.remove_ids.length || !!card.memory_ops?.upsert.length, '请提供具体整理建议')
const memory_note = memoryNoteSchema.optional()
const confirmed = (s: string) => !/^(未确认|未说明|未知|尚不清楚|暂无|缺失|未提供|不确定)/.test(s.trim())
const known_facts = z
  .array(title.max(30))
  .max(6)
  .transform((items) => items.filter(confirmed))
  .optional()
export const reactStepSchema = z.object({
  observation: title.max(180),
  thought: title.max(180),
  action_label: title.max(60),
}) satisfies z.ZodType<ReactStep>
export const beliefItemSchema = z.object({
  key: title.max(60),
  label: title.max(40),
  value: title.max(160),
  source: z.enum(['ai', 'user']).optional(),
}) satisfies z.ZodType<BeliefItem>
export function replaceBeliefs(current: readonly BeliefItem[], incoming?: readonly BeliefItem[]) {
  const next = new Map<string, BeliefItem>()
  for (const item of incoming?.length ? incoming : current)
    if (confirmed(item.value)) next.set(item.key, item)
  for (const item of current) if (item.source === 'user' && confirmed(item.value)) next.set(item.key, item)
  const beliefs = [...next.values()]
  return { beliefs, knownFacts: beliefs.map((item) => item.label + '：' + item.value) }
}
const beliefs = z
  .array(beliefItemSchema)
  .max(12)
  .transform((items) => replaceBeliefs([], items).beliefs)
  .optional()
const react_step = reactStepSchema.optional()
const weekly_budget_min = z.number().int().min(1).max(10080).optional()
const stage = z.object({
  title,
  timeframe: title.max(30).optional(),
  milestone: title.max(120).optional(),
  rhythm: title.max(120).optional(),
})
export const planningAnalysisSchema = z.object({
  essence: title.max(100),
  stripped_assumption: title.max(100).optional(),
  reality_check: title.max(120).optional(),
  time_math: title.max(80).optional(),
  known_facts,
  beliefs,
  filled_slots: z.preprocess(
    (value) => {
      if (value == null) return undefined
      if (typeof value !== 'object' || Array.isArray(value)) return value
      return Object.fromEntries(
        Object.entries(value).filter(
          ([key, slot]) =>
            ALL_GOAL_SLOTS.some((allowed) => key === allowed) &&
            slot != null &&
            String(slot).trim() &&
            confirmed(String(slot)),
        ),
      )
    },
    z.partialRecord(z.enum(ALL_GOAL_SLOTS), title).optional(),
  ),
})
export type PlanningAnalysis = z.infer<typeof planningAnalysisSchema>
const analysis = planningAnalysisSchema.optional()
const review = {
  profile_suggestion,
  recommendation: z.enum(['adjust', 'keep_current']).default('adjust'),
  keep_reason: title.max(160).optional(),
  analysis,
  meta,
  memory_note,
  react_step,
  beliefs,
}
const continuationOutline = z.array(z.strictObject({
  id: z.uuid().optional(), title: title.max(60),
  status: z.enum(['planned', 'in_progress', 'done', 'skipped']).default('planned'),
})).max(8)
const continuationSteps = z.array(z.strictObject({ title, est_minutes: z.number().int().min(2).max(60) })).min(2).max(6)
const summary = title.max(140)
const adjustment_note = title.max(160).optional()
const replacement = { summary, adjustment_note, steps: continuationSteps, outline: continuationOutline.optional() }
export const taskProposalSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('append_segment'), ...replacement, target_outline_id: z.uuid().optional() }),
  z.strictObject({ kind: z.literal('adjust_remaining'), ...replacement }),
  z.strictObject({ kind: z.literal('update_outline'), summary, outline: continuationOutline.min(1) }),
  z.strictObject({ kind: z.literal('finish_task'), summary, adjustment_note }),
])
export const taskContinueReplySchema = z.strictObject({
  type: z.literal('task_continue_reply'), meta: z.never().optional(), reply: title.max(400),
  suggestions: z.array(title.max(24)).max(2).default([]), memory_note: memoryNoteSchema.nullish(),
  proposal: taskProposalSchema.nullish(),
})
export type TaskProposal = z.infer<typeof taskProposalSchema>
export type TaskContinueReply = z.infer<typeof taskContinueReplySchema>
export const frameSchema = z.discriminatedUnion('type', [
  taskContinueReplySchema,
  consolidationCardSchema,
  z
    .object({
      type: z.literal('replan_skeleton_card'),
      ...review,
      weekly_budget_min,
      horizon: title.max(40).optional(),
      feasibility_note: title.max(240).optional(),
      stages: z.array(stage).min(1).max(5).optional(),
    })
    .refine(
      (f) => (f.recommendation === 'adjust' ? !!f.stages : !!f.keep_reason),
      '调整需提供阶段，保持原计划需说明理由',
    ),
  z
    .object({
      type: z.literal('replan_task_card'),
      ...review,
      steps: z
        .array(z.object({ title, est_minutes: z.number().int().min(2).max(60) }))
        .min(2)
        .max(6)
        .optional(),
    })
    .refine(
      (f) => (f.recommendation === 'adjust' ? !!f.steps : !!f.keep_reason),
      '调整需提供步骤，保持原计划需说明理由',
    ),
  z.object({
    type: z.literal('coach_turn'),
    profile_suggestion,
    react_step,
    beliefs,
    reply: title.max(240),
    known_facts,
    widgets: z.array(coachWidgetSchema).max(1).optional(),
    quick_replies: z.array(title.max(24)).max(4).optional(),
    can_generate_plan: z.boolean().optional(),
    analysis,
    meta,
  }),
  z.object({
    type: z.literal('thought_reply'),
    thread_stance: stanceInput.nullish(),
    profile_suggestion,
    react_step,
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
      profile_suggestion,
      react_step,
      beliefs,
      meta,
      title,
      background_summary: z.string().trim().max(300),
      analysis,
      horizon: title.max(40).optional(),
      feasibility_note: title.max(240).optional(),
      stages: z.array(stage).min(2).max(5),
      weekly_budget_min,
      weekly_rhythm: weeklyRhythmSchema.optional(),
      recommended_stage_index: z.number().int().nonnegative(),
    })
    .refine((s) => s.recommended_stage_index < s.stages.length, '主攻阶段索引越界'),
  z
    .object({
      type: z.literal('goal_detail_card'),
      react_step,
      beliefs,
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
    outline: z.array(z.strictObject({ title: title.max(60) })).max(8).optional(),
    goal_note: title.max(300).optional(),
    profile_suggestion,
    react_step,
    beliefs,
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
export type Card = Extract<Frame, { type: 'action_card' | 'split_card' }>
export type Mode = 'standard' | 'ultra_light'
export interface RequestSpec {
  preloadedGuideTopics?: readonly string[]
  workflow: 'W1' | 'W2' | 'TASK_CONTINUE' | 'CHAT' | 'REPLAN_TASK' | 'REPLAN_GOAL' | 'CONSOLIDATE'
  stepBounds?: StepBounds
  allowed: Frame['type'][]
  mode: Mode
  prompt: string
  context: string
  explicitBudgetMin?: number
  taskType?: TaskType
  hits?: number
}
