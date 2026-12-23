import { z } from 'zod'
import { reactStepSchema } from '../workflows/schemas'
import { handoffProposalSchema, interactiveWidgetSchema } from '../workflows/widgets'
import { storedStance, validThreadStance } from '../domain/threadStance'
import { linkedTaskIds } from '../domain/context'
import { checkTaskText, continuityFields } from '../domain/taskContinuity'
import { emptyProfile } from '../domain/entities'
import { hasSensitiveCredential, redactLocalPaths } from '../domain/memoryPrivacy'
import type { Backup, DataState } from '../domain/entities'
import { splitSessionAcrossMidnight } from '../domain/time'

const id = z.string().min(1),
  title = z.string().trim().min(1),
  count = z.number().int().nonnegative(),
  flag = z.boolean()
const date = z.iso.date()
const nullableCount = count.nullish().transform((n) => n ?? null)
const baseline = {
  replan_count: count.nullish().transform((n) => n ?? 0),
  replan_baseline_at: count.nullish().transform((n) => n ?? null),
  stalled_replan_streak: count.nullish().transform((n) => n ?? 0),
}
const schema = z.object({
  user_profile: z
    .object({
      role_stage: z.string().max(40),
      peak_periods: z.array(z.string()).max(5),
      common_blockers: z.array(title.max(24)).max(6),
      auto_consolidate_weekly: flag.default(true),
      last_consolidated_at: nullableCount,
      last_consolidate_attempt_at: nullableCount,
      current_focus_note: z.string().max(160),
      coach_tone: z.enum(['warm', 'direct', 'ultra_gentle']),
      completed_at: count.nullable(),
      updated_at: count,
    })
    .prefault(emptyProfile),
  material_library: z
    .array(
      z
        .object({
          id,
          name: title.max(60),
          kind: z.enum(['note', 'file', 'folder', 'archive', 'image']),
          user_note: z.string().max(120).optional(),
          linked_goal_id: id.nullish(),
          linked_task_ids: z.array(id).optional(),
          summary: z.string(),
          note_text: z.string().max(20000).optional(),
          created_at: count.optional(),
          updated_at: count.optional(),
        })
        .transform(({ note_text, ...row }) =>
          row.kind === 'note' ? { ...row, note_text: note_text ?? '' } : row,
        ),
    )
    .default([]),
  thought_threads: z
    .array(
      z.object({
        id,
        title,
        messages: z
          .array(
            z.object({
              id,
              role: z.enum(['user', 'assistant']),
              content: z.string(),
              react_step: reactStepSchema.optional(),
              widgets: z.array(interactiveWidgetSchema).optional(),
              handoff_proposal: handoffProposalSchema.nullish(),
              created_at: count,
            }),
          )
          .transform((messages) => messages.slice(-40)),
        handed_off_to: z.enum(['single_task', 'long_term_goal']).nullish(),
        stance: storedStance.nullable().default(null),
        stance_revision: count.default(0),
        created_at: count,
        updated_at: count,
      }).refine(validThreadStance),
    )
    .default([]),
  ai_memories: z
    .array(
      z.object({
        id,
        scope: z.enum(['goal', 'reflection', 'coping']),
        goal_id: id.nullable(),
        source_split_group_id: id.nullable(),
        topic: title.max(40),
        difficulty: z.string().max(80),
        effective_strategy: z.string().max(100),
        cognitive_tag: z.string().max(40).nullable(),
        use_count: count.positive(),
        created_at: count,
        updated_at: count,
      }),
    )
    .default([]),
  goals: z.array(
    z.object({
      ...baseline,
      split_event_count: nullableCount,
      replan_baseline_splits: nullableCount,
      weekly_budget_min: count
        .positive()
        .max(10080)
        .nullish()
        .transform((n) => n ?? null),
      is_deleted: flag.default(false),
      id,
      title,
      background_summary: z.string().max(300),
      horizon: z.string().nullish(),
      feasibility_note: z.string().nullish(),
      status: z.enum(['active', 'completed', 'paused']),
      created_at: count,
    }),
  ),
  stages: z.array(
    z.object({
      is_deleted: flag.default(false),
      id,
      title,
      goal_id: id,
      timeframe: z.string().nullish(),
      milestone: z.string().nullish(),
      rhythm: z.string().nullish(),
      sort_order: count,
      status: z.enum(['unexpanded', 'active', 'completed']),
    }),
  ),
  tasks: z.array(
    z.object({
      ...baseline,
      ...continuityFields.shape,
      expected_total_min: count
        .positive()
        .nullish()
        .transform((n) => n ?? null),
      last_progress_at: nullableCount,
      last_progress_splits: nullableCount,
      last_progress_effective_sec: nullableCount,
      split_event_count: count.nullish().transform((n) => n ?? 0),
      replan_baseline_splits: count.nullish().transform((n) => n ?? 0),
      is_deleted: flag.default(false),
      id,
      title,
      goal_id: id.nullable(),
      stage_id: id.nullable(),
      background_summary: z.string(),
      status: z.enum(['pending_split', 'active', 'completed']),
      is_today_focus: flag,
    }),
  ),
  micro_steps: z.array(
    z.object({
      id,
      title,
      task_id: id,
      est_minutes: count.positive(),
      stuck_count: count,
      status: z.enum(['todo', 'running', 'paused', 'completed']),
      sort_order: count,
      is_deleted: flag,
      completed_at: count.nullish(),
      split_group_id: id.nullish(),
    }),
  ),
  schedule_blocks: z.array(z.object({ id, task_id: id, local_date: date, sort_order: count })),
  step_sessions: z.array(
    z.object({
      id,
      micro_step_id: id,
      local_date: date,
      started_at: count,
      ended_at: count,
      duration_sec: count,
      carried_from_split: flag,
      deducted_for_distraction: flag,
    }),
  ),
  settings: z.object({
    theme: z.enum(['light', 'dark']).default('light'),
    guard_enabled_default: flag,
    idle_pause_min: z.number().int().min(0).max(120).default(0),
    guard_grace_sec: count.refine((n) => [15, 30, 45, 60].includes(n)),
    distraction_keywords: z.array(title),
    distraction_processes: z.array(title),
    onboarding_completed: flag,
    false_positive_count: count,
  }),
  execution_preferences: z.object({
    step_mode: z.enum(['standard', 'ultra_light']),
    step_preset: z.enum(['light', 'pomodoro', 'deep', 'custom']).optional(),
    step_min_min: count.min(2).max(60).optional(),
    step_max_min: count.min(2).max(60).optional(),
    resistance: z.record(z.string(), count),
    habits: z.array(z.string().max(50)).max(3),
  }),
})
function normalize(value: unknown): Backup {
  const d = schema.parse(value)
  const groups = [
    d.goals,
    d.stages,
    d.tasks,
    d.micro_steps,
    d.schedule_blocks,
    d.step_sessions,
    d.ai_memories,
    d.thought_threads,
    d.material_library,
  ]
  const [goals, , tasks, steps] = groups.map((rows) => new Set(rows.map((r) => r.id)))
  d.ai_memories = d.ai_memories.filter((m) =>
    m.scope === 'goal' ? m.goal_id && goals.has(m.goal_id) : m.goal_id === null,
  )
  const stages = new Map(d.stages.map((s) => [s.id, s.goal_id]))
  if (
    groups.some((rows) => new Set(rows.map((r) => r.id)).size !== rows.length) ||
    d.stages.some((s) => !goals.has(s.goal_id)) ||
    d.tasks.some(
      (t) =>
        (t.goal_id !== null && !goals.has(t.goal_id)) ||
        (t.stage_id !== null && stages.get(t.stage_id) !== t.goal_id),
    ) ||
    [...d.micro_steps, ...d.schedule_blocks].some((s) => !tasks.has(s.task_id)) ||
    d.step_sessions.some((s) => !steps.has(s.micro_step_id) || s.ended_at < s.started_at)
  )
    throw new Error('备份存在重复 ID 或无效关联')
  d.thought_threads = d.thought_threads.sort((a, b) => b.updated_at - a.updated_at).slice(0, 20)
  const deletedGoals = new Set(d.goals.filter((g) => g.is_deleted).map((g) => g.id))
  for (const s of d.stages) if (deletedGoals.has(s.goal_id)) s.is_deleted = true
  const deletedStages = new Set(d.stages.filter((s) => s.is_deleted).map((s) => s.id))
  for (const t of d.tasks)
    if ((t.goal_id && deletedGoals.has(t.goal_id)) || (t.stage_id && deletedStages.has(t.stage_id)))
      t.is_deleted = true
  const deletedTasks = new Set(d.tasks.filter((t) => t.is_deleted).map((t) => t.id))
  const liveTasks = new Set(d.tasks.filter((t) => !t.is_deleted).map((t) => t.id))
  for (const m of d.material_library)
    if (m.linked_task_ids) m.linked_task_ids = linkedTaskIds(m.linked_task_ids, liveTasks)
  for (const s of d.micro_steps) if (deletedTasks.has(s.task_id)) s.is_deleted = true
  for (const s of d.micro_steps) if (s.status === 'running') s.status = 'paused'
  d.micro_steps.sort((a, b) => a.sort_order - b.sort_order)
  return { ...d, settings: { ...d.settings, disclosure_accepted: false } }
}
export function exportData(data: DataState, seconds = data.active_timer_state?.accumulated_sec ?? 0) {
  checkTaskText(data.tasks)
  // Drop entire sensitive memory/chat records, never silently remove linked planning entities.
  const d = normalize({
    ...data,
    ai_memories: data.ai_memories?.filter((entry) => !hasSensitiveCredential(entry)),
    thought_threads: data.thought_threads?.filter((thread) => !hasSensitiveCredential(thread)),
  })
  const t = data.active_timer_state
  if (t && seconds)
    d.step_sessions.push(...splitSessionAcrossMidnight(t.micro_step_id, t.started_at_wall, seconds))
  if (hasSensitiveCredential(d)) throw new Error('业务数据包含敏感凭据，请移除后再导出')
  // Resistance labels are user text stored as object keys, not values.
  d.execution_preferences.resistance = Object.fromEntries(
    Object.entries(d.execution_preferences.resistance).map(([label, count]) => [
      redactLocalPaths(label),
      count,
    ]),
  )
  return JSON.stringify(
    d,
    (key, value) => {
      if (key === 'image_data_url' || key === 'image_data_urls') return undefined
      return typeof value === 'string'
        ? redactLocalPaths(value.replace(/data:image\/[\w.+-]+;base64,[\w+/=]+/gi, '[图片]'))
        : value
    },
    2,
  )
}
export function parseBackup(text: string) {
  try {
    const raw = JSON.parse(text)
    // Check before Zod strips unknown fields or trims message history. Legacy settings.api_key
    // is never imported; the normalized settings and all their retained fields are checked too.
    const { settings, ...records } = raw
    if (!hasSensitiveCredential(records) && !hasSensitiveCredential(settings?.api_key)) {
      const backup = normalize(raw)
      if (backup.user_profile) backup.user_profile.pending_consolidation = null
      if (!hasSensitiveCredential(backup.settings)) return backup
    }
  } catch {
    throw new Error('备份格式或关联无效，未导入')
  }
  throw new Error('备份包含敏感凭据，未导入')
}
