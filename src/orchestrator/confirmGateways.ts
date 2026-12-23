import { isEphemeralStancePayload } from '../domain/threadStance'
import {
  checkTaskText,
  mergeTaskOutline,
  taskContinuationSnapshot,
  type ContinueTask,
} from '../domain/taskContinuity'
import type {
  DataState,
  TaskContinuationSnapshot,
  TaskDialogueMessage,
  TaskOutlineItem,
} from '../domain/entities'
import { hasMemoryCredential, redactContext } from '../domain/memoryPrivacy'
import { resolveStepBounds } from '../domain/entities'
import type { GoalReplanSnapshot, TaskReplanSnapshot } from '../domain/entities'
import type { StorageAdapter } from '../adapters/storageAdapter'
import {
  validateStepBounds,
  taskProposalSchema,
  type TaskProposal,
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
  linkedMaterialIds?: string[]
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
  if (hasMemoryCredential(note) || isEphemeralStancePayload(note)) return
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

export interface TaskContinueDraft {
  taskId: string
  base_snapshot: TaskContinuationSnapshot
  proposal: TaskProposal
  messages: TaskDialogueMessage[]
  memoryNote?: MemoryNote | null
  externalDoneIds: string[]
  pending?: boolean
  committed?: boolean
}
export function continuationTask(data: DataState, id: string, base?: TaskContinuationSnapshot) {
  const task = data.tasks.find((t) => t.id === id && !t.is_deleted)
  if (!task || task.status === 'pending_split') throw new Error('任务已删除或尚未展开')
  if (data.micro_steps.some((s) => s.task_id === id && s.id === data.active_timer_state?.micro_step_id))
    throw new Error('请先暂停这项任务的计时')
  if (base && JSON.stringify(taskContinuationSnapshot(data, task)) !== JSON.stringify(base))
    throw new Error('任务已有新进展，请重新核对')
  return task
}
export function continuationCommand(
  data: DataState,
  draft: TaskContinueDraft,
  edited = draft.proposal,
): ContinueTask {
  checkTaskText([edited, draft.messages, draft.memoryNote])
  const task = continuationTask(data, draft.taskId, draft.base_snapshot)
  const proposal = taskProposalSchema.parse(edited)
  if (proposal.kind !== draft.proposal.kind) throw new Error('修改类型已变化')
  const base = {
    id: task.id,
    now: Date.now(),
    base_snapshot: draft.base_snapshot,
    messages: draft.messages,
    ...('adjustment_note' in proposal &&
      proposal.adjustment_note && { adjustment_note: redactContext(proposal.adjustment_note) }),
  }
  const current = task.outline ?? []
  const remaining = draft.base_snapshot.remaining_step_ids.length
  function withIds(
    items: NonNullable<Extract<TaskProposal, { kind: 'update_outline' }>['outline']>,
  ): TaskOutlineItem[] {
    return items.map(({ id, title, status }) => {
      if (id && !current.some((o) => o.id === id)) throw new Error('轮廓项已变化')
      return { id: id ?? crypto.randomUUID(), title: redactContext(title), status }
    })
  }
  let command: ContinueTask
  if (proposal.kind === 'finish_task') {
    if (draft.base_snapshot.progress_state === 'completed') throw new Error('任务已经完成')
    command = { ...base, kind: proposal.kind }
  } else if (proposal.kind === 'update_outline') {
    command = {
      ...base,
      kind: proposal.kind,
      outline: withIds(proposal.outline),
      external_done_ids: draft.externalDoneIds,
    }
  } else {
    if (proposal.kind === 'append_segment' ? remaining > 0 : !remaining)
      throw new Error('请按最新剩余步骤重新核对')
    validateStepBounds(proposal.steps, resolveStepBounds(data.execution_preferences))
    const steps = proposal.steps.map((s) => ({
      ...s,
      id: crypto.randomUUID(),
      title: redactContext(s.title),
    }))
    command = {
      ...base,
      kind: proposal.kind,
      steps,
      outline: proposal.outline && withIds(proposal.outline),
      ...(proposal.kind === 'append_segment' && { target_outline_id: proposal.target_outline_id }),
    }
  }
  mergeTaskOutline(current, command)
  return command
}
export async function confirmTaskContinueProposal(
  db: StorageAdapter,
  timer: TimerService,
  draft: TaskContinueDraft,
  edited = draft.proposal,
  exit: Exit = 'today',
  current: () => boolean = () => true,
) {
  if (draft.pending || draft.committed) return
  draft.pending = true
  try {
    const data = await db.load()
    if (!current()) return
    const command = continuationCommand(data, draft, edited)
    if (exit === 'start' && timer.current) throw new Error('请先暂停当前计时')
    await db.write('commit_continue_task', command)
    draft.committed = true
    if (current() && draft.memoryNote)
      await remember(
        db,
        draft.memoryNote,
        data.tasks.find((t) => t.id === draft.taskId)?.goal_id ?? undefined,
      ).catch(() => {})
    const first = 'steps' in command ? command.steps[0].id : undefined
    if (current() && first && exit === 'start') await timer.start(first)
    return first
  } finally {
    draft.pending = false
  }
}

async function rememberConfirmed(db: StorageAdapter, draft: Draft, first: string) {
  const { card, source } = draft
  const note = card.memory_note
  if (!note) return
  if (card.type !== 'split_card') return remember(db, note, draft.committedGoalId)
  const data = await db.load()
  const taskId = data.micro_steps.find((s) => s.id === first)?.task_id
  const task = data.tasks.find((t) => t.id === taskId)
  const goalId = task?.goal_id ?? undefined
  if (task) await remember(db, { ...note, scope: goalId ? 'goal' : 'coping' }, goalId, source)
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
        ...(!draft.target && {
          goal_note: card.goal_note,
          outline: card.outline,
          linked_material_ids: draft.linkedMaterialIds,
        }),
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
