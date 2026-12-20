import { z } from 'zod'
import type { CoachWidget, HandoffProposal, InteractiveWidget, ThoughtWidget } from '../domain/widgets'

const text = z.string().trim().min(1)
const title = text.max(40)
const unique = (items: { id: string }[]) => new Set(items.map((item) => item.id)).size === items.length

export const chipMatrixSchema = z.object({
  kind: z.literal('chip_matrix'),
  title,
  groups: z.array(z.object({
    id: text,
    label: text,
    multi: z.boolean().optional(),
    options: z.array(text.max(24)).min(2).max(6),
    allow_custom: z.boolean().optional(),
  })).min(1).max(3).refine(unique, '分组 ID 重复'),
})
export const sliderGroupSchema = z.object({
  kind: z.literal('slider_group'),
  title,
  sliders: z.array(z.object({
    id: text,
    label: text,
    min: z.number(),
    max: z.number(),
    step: z.number().positive(),
    default_value: z.number(),
    unit: text,
  }).refine(({ min, max, default_value }) =>
    min < max && min <= default_value && default_value <= max, '滑块范围或默认值无效',
  )).min(1).max(3).refine(unique, '滑块 ID 重复'),
  summary_hint: text.optional(),
})
export const tradeoffCardsSchema = z.object({
  kind: z.literal('tradeoff_cards'),
  title,
  options: z.array(z.object({
    id: text,
    title,
    badge: text.optional(),
    summary: text.max(80),
    commitment: text,
    outcome: text.max(80),
    risk: text.max(60).optional(),
  })).min(2).max(3).refine(unique, '卡片 ID 重复'),
})
export const weeklyRhythmSchema = z.object({
  kind: z.literal('weekly_rhythm'),
  title,
  days: z.array(z.object({ label: text, focus: text.max(50), duration: text })).min(2).max(7),
})
export const thoughtMapSchema = z.object({
  kind: z.literal('thought_map'), title, center: text.max(80),
  branches: z.array(z.object({
    kind: z.enum(['core','worry','defer','outlet']), label: text.max(80),
  })).min(2).max(4),
})
export const resistanceMeterSchema = z.object({
  kind: z.literal('resistance_meter'), title, level: z.number().int().min(0).max(10),
  blocker_name: text.max(60), reframe: text.max(120),
  tiny_options: z.array(z.object({ title: text.max(60), est_minutes: z.number().int().min(1).max(5) })).min(2).max(3),
})
export const thoughtWidgetSchema = z.discriminatedUnion('kind', [
  chipMatrixSchema, tradeoffCardsSchema, thoughtMapSchema, resistanceMeterSchema,
]) satisfies z.ZodType<ThoughtWidget>
export const coachWidgetSchema = z.discriminatedUnion('kind', [
  chipMatrixSchema, tradeoffCardsSchema, sliderGroupSchema,
]) satisfies z.ZodType<CoachWidget>
export const interactiveWidgetSchema = z.discriminatedUnion('kind', [
  ...coachWidgetSchema.options, weeklyRhythmSchema, thoughtMapSchema, resistanceMeterSchema,
]) satisfies z.ZodType<InteractiveWidget>

export const handoffProposalSchema = z.object({
  target_mode: z.enum(['single_task', 'long_term_goal']),
  title,
  summary: text.max(180),
  carried_context: text.max(600),
  reason: text.max(80),
}) satisfies z.ZodType<HandoffProposal>
