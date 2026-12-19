import { hasMemoryCredential } from '../domain/memoryPrivacy'
import type { StorageAdapter } from '../adapters/storageAdapter'
import {
  PLAN_STEP_LIMITS,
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
