import { z } from 'zod'
import type {
  DataState,
  MicroStep,
  StepSession,
  Task,
  TaskContinuationSnapshot,
  TaskDialogueMessage,
  TaskOutlineItem,
  TaskProgressState,
  StepInput,
} from './entities'
import { hasSensitiveCredential, redactContext } from './memoryPrivacy'

export function effectiveProgressState(task: Task, steps: MicroStep[]): TaskProgressState {
  const live = steps.filter((s) => s.task_id === task.id && !s.is_deleted)
  if (live.some((s) => s.status !== 'completed') || task.status === 'pending_split') return 'active'
  if (task.progress_state !== undefined) return task.progress_state
  if (task.status === 'completed') return 'completed'
  if (task.outline?.some((o) => o.status === 'planned' || o.status === 'in_progress')) return 'segment_done'
  return live.length ? 'completed' : 'active'
}

export function effectiveLastEngagedAt(task: Task, steps: MicroStep[], sessions: StepSession[]) {
  const ids = new Set<string>()
  let at = Math.max(task.last_engaged_at ?? -1, task.last_progress_at ?? -1)
  for (const s of steps)
    if (s.task_id === task.id) {
      ids.add(s.id)
      if (s.status === 'completed') at = Math.max(at, s.completed_at ?? -1)
    }
  for (const s of sessions) if (ids.has(s.micro_step_id)) at = Math.max(at, s.ended_at)
  return at < 0 ? null : at
}

export function isEligibleHomeTask(task: Task, data: DataState) {
  return (
    !task.is_deleted &&
    (task.goal_id == null ||
      data.goals.some((g) => g.id === task.goal_id && !g.is_deleted && g.status === 'active')) &&
    (task.stage_id == null ||
      (task.goal_id != null &&
        data.stages.some(
          (s) =>
            s.id === task.stage_id && !s.is_deleted && s.goal_id === task.goal_id && s.status === 'active',
        )))
  )
}

export interface HomeCandidate {
  task: Task
  kind: 'executable' | 'needs_continuation'
  progressState: TaskProgressState
  remainingCount: number
  lastEngagedAt: number | null
  idleDays: number | null
  longInterrupted: boolean
  reason: string
}
export function selectHomeCandidates(data: DataState, today: string, now: number) {
  const candidates: HomeCandidate[] = []
  // Group once: opening Home must not rescan the full historical ledger for each task.
  const stepsByTask = new Map<string, MicroStep[]>()
  const owner = new Map<string, string>()
  const sessionsByTask = new Map<string, StepSession[]>()
  for (const step of data.micro_steps) {
    owner.set(step.id, step.task_id)
    const list = stepsByTask.get(step.task_id) ?? []
    list.push(step)
    stepsByTask.set(step.task_id, list)
  }
  for (const session of data.step_sessions) {
    const id = owner.get(session.micro_step_id)
    if (id == null) continue
    const list = sessionsByTask.get(id) ?? []
    list.push(session)
    sessionsByTask.set(id, list)
  }
  for (const task of data.tasks) {
    if (!isEligibleHomeTask(task, data)) continue
    const steps = stepsByTask.get(task.id) ?? []
    const progressState = effectiveProgressState(task, steps)
    if (progressState === 'completed') continue
    const remainingCount = steps.filter((s) => !s.is_deleted && s.status !== 'completed').length
    const lastEngagedAt = effectiveLastEngagedAt(task, steps, sessionsByTask.get(task.id) ?? [])
    const idleDays = lastEngagedAt == null ? null : Math.max(0, Math.floor((now - lastEngagedAt) / 86400_000))
    const executable = remainingCount > 0 && task.status !== 'pending_split'
    const reason =
      task.status === 'pending_split'
        ? '还没有展开步骤'
        : executable
          ? `还有 ${remainingCount} 步可继续`
          : progressState === 'segment_done'
            ? '还有后续轮廓可以展开'
            : '可以重新添加步骤'
    candidates.push({
      task,
      progressState,
      remainingCount,
      lastEngagedAt,
      idleDays,
      longInterrupted: idleDays != null && idleDays >= 3,
      kind: executable ? 'executable' : 'needs_continuation',
      reason: task.is_today_focus ? `已设为今日重点，${reason}` : reason,
    })
  }
  candidates.sort(
    (a, b) =>
      Number(b.task.is_today_focus) - Number(a.task.is_today_focus) ||
      (b.lastEngagedAt ?? -1) - (a.lastEngagedAt ?? -1) ||
      Number(b.kind === 'executable') - Number(a.kind === 'executable'),
  )
  return {
    activeCandidates: candidates.filter((c) => c.task.snoozed_date !== today),
    snoozedToday: candidates.filter((c) => c.task.snoozed_date === today),
  }
}

export function taskContinuationSnapshot(data: DataState, task: Task): TaskContinuationSnapshot {
  const live = data.micro_steps
    .filter((s) => s.task_id === task.id && !s.is_deleted)
    .sort((a, b) => a.sort_order - b.sort_order)
  return {
    task_id: task.id,
    status: task.status,
    progress_state: effectiveProgressState(task, live),
    plan_revision: task.plan_revision ?? 0,
    remaining_step_ids: live.filter((s) => s.status !== 'completed').map((s) => s.id),
    completed_step_ids: live.filter((s) => s.status === 'completed').map((s) => s.id),
    outline_signature: JSON.stringify((task.outline ?? []).map((o) => [o.id, o.title, o.status])),
  }
}

export type ContinueTask = {
  id: string
  now: number
  base_snapshot: TaskContinuationSnapshot
  messages?: TaskDialogueMessage[]
  adjustment_note?: string
} & (
  | { kind: 'append_segment'; steps: StepInput[]; target_outline_id?: string; outline?: TaskOutlineItem[] }
  | { kind: 'adjust_remaining'; steps: StepInput[]; outline?: TaskOutlineItem[] }
  | {
      kind: 'update_outline'
      outline: TaskOutlineItem[]
      restore_ids?: string[]
      external_done_ids?: string[]
    }
  | { kind: 'finish_task' }
)

export function checkTaskText(input: unknown) {
  if (hasSensitiveCredential(input)) throw new Error('任务内容不能包含密钥、密码等敏感凭据')
}
const clean = (max: number) =>
  z
    .string()
    .transform((v) => redactContext(v).trim())
    .pipe(z.string().min(1).max(max))
export const taskOutlineSchema = z
  .array(
    z.object({
      id: z.uuid(),
      title: clean(60),
      status: z.enum(['planned', 'in_progress', 'done', 'skipped']),
    }),
  )
  .max(8)
  .refine(
    (items) =>
      new Set(items.map((o) => o.id.toLowerCase())).size === items.length &&
      items.filter((o) => o.status === 'in_progress').length <= 1,
  )
const taskMessagesSchema = z
  .array(
    z.object({
      id: z.string().trim().min(1),
      role: z.enum(['user', 'assistant']),
      created_at: z.number().int().nonnegative(),
      content: z
        .string()
        .transform((v) => Array.from(redactContext(v).trim()).slice(0, 600).join(''))
        .pipe(z.string().min(1)),
    }),
  )
  .refine((ms) => ms.length % 2 === 0 && ms.every((m, i) => m.role === (i % 2 ? 'assistant' : 'user')))
  .transform((ms) => ms.slice(-8))
export function taskMessages(messages: TaskDialogueMessage[], pair = false) {
  checkTaskText(messages)
  if (pair && messages.length !== 2) throw new Error('请成对保存任务对话')
  return taskMessagesSchema.parse(messages)
}
export const continuityFields = z.object({
  goal_note: z.string().transform(redactContext).pipe(z.string().max(300)).nullish(),
  outline: taskOutlineSchema.optional(),
  progress_state: z.enum(['active', 'segment_done', 'completed']).optional(),
  snoozed_date: z.iso.date().nullish(),
  last_engaged_at: z.number().int().nonnegative().nullish(),
  last_adjustment_note: z.string().transform(redactContext).pipe(z.string().max(160)).nullish(),
  task_messages: taskMessagesSchema.optional(),
  plan_revision: z.number().int().nonnegative().default(0),
})

// IDs for new entries are allocated by the confirmation gateway, never trusted from model output.
export function mergeTaskOutline(current: TaskOutlineItem[], p: ContinueTask) {
  checkTaskText(p)
  if (p.kind === 'finish_task')
    return current.map((o) =>
      o.status === 'planned' || o.status === 'in_progress' ? { ...o, status: 'skipped' as const } : o,
    )
  const next = taskOutlineSchema.parse(p.outline === undefined ? current : p.outline)
  if (p.kind === 'update_outline' && !next.length) throw new Error('轮廓不能为空')
  for (const old of current) {
    const item = next.find((o) => o.id === old.id)
    const restore = old.status === 'skipped' && p.kind === 'update_outline' && p.restore_ids?.includes(old.id)
    if (old.status === 'done' || old.status === 'skipped') {
      if (
        !item ||
        item.title !== old.title ||
        (item.status !== old.status && !(restore && item.status === 'planned'))
      )
        throw new Error('不能覆盖历史轮廓')
    } else if (old.status === 'in_progress' && !item) throw new Error('不能删除进行中的轮廓')
  }
  for (const item of next) {
    const old = current.find((o) => o.id === item.id)
    if (item.status === 'in_progress' && old?.status !== 'in_progress') throw new Error('请通过续拆展开轮廓')
    if (
      item.status === 'done' &&
      old?.status !== 'done' &&
      !(old && p.kind === 'update_outline' && p.external_done_ids?.includes(item.id))
    )
      throw new Error('需确认外部完成依据')
  }
  if (p.kind === 'append_segment') {
    const target = next.find(
      (o) => o.status === 'planned' && (p.target_outline_id === undefined || p.target_outline_id === o.id),
    )
    if (!target && p.target_outline_id !== undefined) throw new Error('轮廓已变化')
    if (target) target.status = 'in_progress'
  }
  return taskOutlineSchema.parse(next)
}
