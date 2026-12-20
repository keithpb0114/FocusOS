import { hasMemoryCredential } from '../domain/memoryPrivacy'
import { resolveStepBounds } from '../domain/entities'
import type { GoalReplanSnapshot, TaskReplanSnapshot } from '../domain/entities'
import type { StorageAdapter } from '../adapters/storageAdapter'
import {
  validateStepBounds,
  PLAN_STEP_LIMITS,
  frameSchema,
  type Frame,
  memoryNoteSchema,
  type MemoryNote,
  type Card,
  type Mode,
  type Detail,
  type Skeleton,
} from '../workflows'
import type { TimerService } from './timerService'

export interface Draft {
  id?: string
  committedGoalId?: string
  reason?: string
  card: Card | Detail
  skeleton?: Skeleton
  target?: { goal_id: string; stage_id: string; task_id?: string }
  mode: Mode
  source?: string
  committed?: boolean
  pending?: boolean
}
export type Exit = 'start' | 'today' | 'later'

interface Review {
  id: string
  reviewed_at: number
  pending?: boolean
  committed?: boolean
}
export interface ReplanDraft extends Review {
  entity: 'goal'
  base_snapshot: GoalReplanSnapshot
  card: Extract<Frame, { type: 'replan_skeleton_card' }>
}
export interface ReplanTaskDraft extends Review {
  entity: 'task'
  base_snapshot: TaskReplanSnapshot
  card: Extract<Frame, { type: 'replan_task_card' }>
}

async function commitReview(draft: Review, write: () => Promise<void>) {
  if (draft.pending || draft.committed) return
  draft.pending = true
  try {
    await write()
    draft.committed = true
  } finally {
    draft.pending = false
  }
}

export function confirmReplanDraft(db: StorageAdapter, draft: ReplanDraft, edited = draft.card) {
  return commitReview(draft, async () => {
    const card = frameSchema.safeParse(edited).data
    if (
      draft.card.recommendation !== 'adjust' ||
      card?.type !== 'replan_skeleton_card' ||
      card.recommendation !== 'adjust' ||
      !card.stages
    )
      throw new Error('请检查要替换的阶段')
    await db.write('commit_replan_goal', {
      id: draft.id,
      base_snapshot: draft.base_snapshot,
      reviewed_at: draft.reviewed_at,
      now: Date.now(),
      horizon: card.horizon,
      feasibility_note: card.feasibility_note,
      weekly_budget_min: card.weekly_budget_min,
      stages: card.stages.map((s) => ({ ...s, id: crypto.randomUUID() })),
    })
    if (draft.card.memory_note) await remember(db, draft.card.memory_note, draft.id).catch(() => {})
  })
}
export function confirmReplanTaskDraft(
  db: StorageAdapter,
  timer: TimerService,
  draft: ReplanTaskDraft,
  edited = draft.card,
) {
  return commitReview(draft, async () => {
    const card = frameSchema.safeParse(edited).data
    if (
      draft.card.recommendation !== 'adjust' ||
      card?.type !== 'replan_task_card' ||
      card.recommendation !== 'adjust' ||
      !card.steps
    )
      throw new Error('请检查要替换的步骤')
    const data = await db.load()
    if (data.execution_preferences.step_preset)
      validateStepBounds(card.steps, resolveStepBounds(data.execution_preferences))
    if (data.micro_steps.some((s) => s.task_id === draft.id && s.id === timer.current?.micro_step_id))
      throw new Error('请先暂停这项任务的计时')
    await db.write('commit_replan_task', {
      id: draft.id,
      base_snapshot: draft.base_snapshot,
      now: Date.now(),
      steps: card.steps.map((s) => ({ ...s, id: crypto.randomUUID() })),
    })
    if (draft.card.memory_note)
      await remember(
        db,
        draft.card.memory_note,
        data.tasks.find((t) => t.id === draft.id)?.goal_id ?? undefined,
      ).catch(() => {})
  })
}
export function confirmKeepCurrentPlan(
  db: StorageAdapter,
  draft: ReplanDraft | ReplanTaskDraft,
  revisedWeeklyBudgetMin?: number,
) {
  return commitReview(draft, () =>
    db.write('acknowledge_plan_review', {
      id: draft.id,
      entity: draft.entity,
      expected_baseline_at: draft.base_snapshot.replan_baseline_at,
      base_snapshot: draft.base_snapshot,
      reviewed_at: draft.reviewed_at,
      now: Date.now(),
      ...(draft.entity === 'goal' && { revised_weekly_budget_min: revisedWeeklyBudgetMin }),
    }),
  )
}
export async function remember(db: StorageAdapter, note: MemoryNote, goalId?: string, source?: string) {
  const parsed = memoryNoteSchema.safeParse(note)
  if (!parsed.success || (note.scope === 'goal' && !goalId)) return
  if (hasMemoryCredential(note)) return
  const now = Date.now()
  await db.write('upsert_ai_memory', {
    ...parsed.data,
    id: crypto.randomUUID(),
    goal_id: note.scope === 'goal' ? goalId! : null,
    source_split_group_id: source ?? null,
    cognitive_tag: note.cognitive_tag ?? null,
    use_count: 1,
    created_at: now,
    updated_at: now,
  })
}

async function rememberConfirmed(db: StorageAdapter, draft: Draft, first: string) {
  const { card, source, reason } = draft
  const note = card.memory_note
  if (card.type !== 'split_card') {
    if (note) await remember(db, note, draft.committedGoalId)
    return
  }
  const data = await db.load()
  const taskId = data.micro_steps.find((s) => s.id === first)?.task_id
  const task = data.tasks.find((t) => t.id === taskId)
  const goalId = task?.goal_id ?? undefined
  await remember(
    db,
    {
      scope: goalId ? 'goal' : 'coping',
      topic: note?.topic ?? (task?.title ?? card.steps[0].title).slice(0, 40),
      difficulty: [reason, note?.difficulty].filter(Boolean).join('：').slice(0, 80) || '原步骤卡住',
      effective_strategy:
        note?.effective_strategy ??
        card.steps
          .map((s) => s.title)
          .join(' → ')
          .slice(0, 100),
      cognitive_tag: note?.cognitive_tag,
    },
    goalId,
    source,
  )
}

export async function confirmDraft(
  db: StorageAdapter,
  timer: TimerService,
  draft: Draft,
  exit: Exit = 'later',
  resumePaused = false,
) {
  if (draft.pending || draft.committed) return
  draft.pending = true
  try {
    const card = draft.card
    const split = card.type === 'split_card'
    const { minMinutes, maxMinutes, minSteps, maxSteps } = PLAN_STEP_LIMITS
    let goalId = draft.target?.goal_id
    const raw = card.type === 'goal_detail_card' ? card.tasks.find((t) => t.steps)!.steps! : card.steps
    const steps = raw.map((s) => ({ ...s, id: crypto.randomUUID(), title: s.title.trim() }))
    if (
      steps.length < minSteps ||
      steps.length > (split ? 3 : maxSteps) ||
      steps.some(
        (s) =>
          !s.title ||
          !Number.isInteger(s.est_minutes) ||
          s.est_minutes < minMinutes ||
          s.est_minutes > (split ? 5 : maxMinutes),
      )
    )
      throw new Error('请检查步骤标题和预计分钟')
    if (!split) {
      const prefs = (await db.load()).execution_preferences
      if (prefs.step_preset) validateStepBounds(steps, resolveStepBounds(prefs))
    }
    if (card.type === 'goal_detail_card') {
      const tasks = card.tasks.map((t) => ({
        id: crypto.randomUUID(),
        title: t.title.trim(),
        background_summary: t.background_summary,
        steps: t.steps ? steps : [],
        is_today_focus: !!t.steps && exit !== 'later',
      }))
      if (tasks.some((t) => !t.title)) throw new Error('请填写任务标题')
      if (draft.target) await db.write('commit_expand_stage', { ...draft.target, tasks })
      else {
        const skeleton = draft.skeleton!
        const stages = skeleton.stages.map((s) => ({ ...s, id: crypto.randomUUID(), title: s.title.trim() }))
        goalId = crypto.randomUUID()
        await db.write('commit_w1_long_term_goal', {
          goal_id: goalId,
          title: skeleton.title.trim(),
          background_summary: skeleton.background_summary,
          horizon: skeleton.horizon ?? null,
          weekly_budget_min: skeleton.weekly_budget_min,
          feasibility_note: skeleton.feasibility_note ?? null,
          stages,
          stage_id: stages[skeleton.recommended_stage_index].id,
          tasks,
          created_at: Date.now(),
        })
      }
    } else if (card.type === 'action_card') {
      if (!card.title.trim()) throw new Error('请填写任务标题')
      await db.write(draft.target ? 'commit_expand_task' : 'commit_w1_single_task', {
        id: draft.target?.task_id ?? crypto.randomUUID(),
        title: card.title.trim(),
        background_summary: card.background_summary,
        steps,
        is_today_focus: exit !== 'later',
      })
    } else {
      if (!draft.source) throw new Error('找不到原步骤')
      await timer.split({ id: draft.source, steps, background_patch: card.background_patch }, resumePaused)
    }
    draft.committed = true
    draft.committedGoalId = goalId
    await rememberConfirmed(db, draft, steps[0].id).catch(() => {})
    if (!split && exit === 'start') await timer.start(steps[0].id)
    return steps[0].id
  } finally {
    draft.pending = false
  }
}
