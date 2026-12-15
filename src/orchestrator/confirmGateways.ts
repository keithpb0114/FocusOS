import type { StorageAdapter } from '../adapters/storageAdapter'
import type { Card, Mode } from '../workflows'
import type { TimerService } from './timerService'

export interface Draft {
  card: Card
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
    const steps = card.steps.map((s) => ({ ...s, id: crypto.randomUUID(), title: s.title.trim() }))
    if (
      steps.some(
        (s) =>
          !s.title ||
          !Number.isInteger(s.est_minutes) ||
          s.est_minutes < min ||
          s.est_minutes > (split ? 5 : 15),
      )
    )
      throw new Error('请检查步骤标题和预计分钟')
    if (card.type === 'action_card') {
      if (!card.title.trim()) throw new Error('请填写任务标题')
      await db.write('commit_w1_single_task', {
        id: crypto.randomUUID(),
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
