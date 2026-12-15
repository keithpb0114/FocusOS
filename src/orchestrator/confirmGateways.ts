import type { StorageAdapter } from '../adapters/storageAdapter'
import type { Card, Mode, Detail, Skeleton } from '../workflows'
import type { TimerService } from './timerService'

export interface Draft {
  card: Card | Detail
  skeleton?: Skeleton
  target?: { goal_id: string; stage_id: string; task_id?: string }
  mode: Mode
  source?: string
  committed?: boolean
  pending?: boolean
}
export type Exit = 'start' | 'today' | 'later'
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
    const min = split ? 2 : draft.mode === 'standard' ? 5 : 3
    const raw = card.type === 'goal_detail_card' ? card.tasks.find((t) => t.steps)!.steps! : card.steps
    const steps = raw.map((s) => ({ ...s, id: crypto.randomUUID(), title: s.title.trim() }))
    if (
      steps.length < 2 ||
      steps.length > (split ? 3 : 5) ||
      steps.some(
        (s) =>
          !s.title ||
          !Number.isInteger(s.est_minutes) ||
          s.est_minutes < min ||
          s.est_minutes > (split ? 5 : 15),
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
        const stages = skeleton.stages.map((s) => ({ id: crypto.randomUUID(), title: s.title.trim() }))
        await db.write('commit_w1_long_term_goal', {
          goal_id: crypto.randomUUID(),
          title: skeleton.title.trim(),
          background_summary: skeleton.background_summary,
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
    if (!split && exit === 'start') await timer.start(steps[0].id)
    return steps[0].id
  } finally {
    draft.pending = false
  }
}
