import type { DataState, Goal, GoalReplanSnapshot, Task, TaskReplanSnapshot } from './entities'
import { redactContext } from './memoryPrivacy'

export type PlanHealthKind = 'task_overrun' | 'task_stuck_repeat' | 'goal_input_low' | 'suggest_thought'

export interface PlanHealthSignal {
  key: string
  entity: 'task' | 'goal'
  entity_id: string
  kind: PlanHealthKind
  headline: string
  detail: string
  action: 'replan_task' | 'replan_goal' | 'open_thought'
}

export const WEEK = 7 * 86400_000

// Keep sessions on soft-deleted steps: replacing remaining work never erases effort.
function ledger(d: DataState, tasks: Task[]) {
  const ids = new Set(tasks.map((t) => t.id))
  const steps = d.micro_steps.filter((s) => ids.has(s.task_id))
  const stepIds = new Set(steps.map((s) => s.id))
  const sessions = d.step_sessions.filter((s) => !s.deducted_for_distraction && stepIds.has(s.micro_step_id))
  return {
    steps: steps.filter((s) => !s.is_deleted),
    seconds: (from = -Infinity, to = Infinity) =>
      sessions.reduce((n, s) => n + (s.ended_at >= from && s.ended_at <= to ? s.duration_sec : 0), 0),
  }
}

export function taskSnapshot(d: DataState, t: Task): TaskReplanSnapshot {
  const { steps, seconds } = ledger(d, [t])
  return {
    title: t.title,
    background_summary: t.background_summary,
    replan_baseline_at: t.replan_baseline_at ?? null,
    replan_baseline_splits: t.replan_baseline_splits ?? 0,
    split_event_count: t.split_event_count ?? 0,
    last_progress_at: t.last_progress_at ?? null,
    last_progress_splits: t.last_progress_splits ?? null,
    last_progress_effective_sec: t.last_progress_effective_sec ?? null,
    stalled_replan_streak: t.stalled_replan_streak ?? 0,
    effective_total_sec: seconds(),
    remaining_steps: steps
      .flatMap(({ id, title, est_minutes, status, sort_order }) =>
        status === 'todo' || status === 'paused'
          ? [{ id, title, est_minutes, status, sort_order } as const]
          : [],
      )
      .sort((a, b) => a.sort_order - b.sort_order),
    completed_step_ids: steps
      .filter((s) => s.status === 'completed')
      .map((s) => s.id)
      .sort(),
  }
}

function goalTasks(d: DataState, g: Goal) {
  return d.tasks.filter((t) => t.goal_id === g.id && !t.is_deleted)
}
function goalEpoch(steps: DataState['micro_steps'], g: Goal, now: number) {
  const epochStart = g.replan_baseline_at ?? g.created_at
  const completed = steps.filter(
    (s) =>
      s.status === 'completed' &&
      s.completed_at != null &&
      s.completed_at > epochStart &&
      s.completed_at <= now,
  )
  completed.sort((a, b) => b.completed_at! - a.completed_at! || (a.id < b.id ? -1 : 1))
  return {
    epochStart,
    epochCompletedStepCount: completed.length,
    epochSplitCount:
      g.split_event_count == null || g.replan_baseline_splits == null
        ? null
        : Math.max(0, g.split_event_count - g.replan_baseline_splits),
    recentCompletedSteps: completed
      .slice(0, 6)
      .map((s) => ({ title: s.title, completed_at: s.completed_at! })),
  }
}

export function goalFeedback(d: DataState, g: Goal, now: number) {
  const { steps, seconds } = ledger(d, goalTasks(d, g))
  const epoch = goalEpoch(steps, g, now)
  return {
    ...epoch,
    epochEffectiveSec: seconds(epoch.epochStart + 1, now),
    recentCompletedSteps: epoch.recentCompletedSteps.map(({ title, completed_at }) => ({
      title: redactContext(title),
      completed_at,
    })),
  }
}

export function goalSnapshot(d: DataState, g: Goal, now = Date.now()): GoalReplanSnapshot {
  const tasks = goalTasks(d, g)
  const { steps, seconds } = ledger(d, tasks)
  const epoch = goalEpoch(steps, g, now)
  const other_stage_ids: string[] = []
  const unexpanded_stages = d.stages
    .filter((s) => s.goal_id === g.id && !s.is_deleted)
    .flatMap((s) => {
      if (s.status !== 'unexpanded' || tasks.some((t) => t.stage_id === s.id)) {
        other_stage_ids.push(s.id)
        return []
      }
      return [
        {
          id: s.id,
          title: s.title,
          timeframe: s.timeframe ?? null,
          milestone: s.milestone ?? null,
          rhythm: s.rhythm ?? null,
          sort_order: s.sort_order,
        },
      ]
    })
    .sort((a, b) => a.sort_order - b.sort_order)
  return {
    title: g.title,
    background_summary: g.background_summary,
    horizon: g.horizon ?? null,
    weekly_budget_min: g.weekly_budget_min ?? null,
    replan_baseline_at: g.replan_baseline_at ?? null,
    split_event_count: g.split_event_count ?? null,
    replan_baseline_splits: g.replan_baseline_splits ?? null,
    epoch_completed_step_count: epoch.epochCompletedStepCount,
    epoch_split_count: epoch.epochSplitCount,
    recent_completed_steps: epoch.recentCompletedSteps,
    stalled_replan_streak: g.stalled_replan_streak ?? 0,
    completed_step_count: steps.filter((s) => s.status === 'completed').length,
    effective_total_sec: seconds(),
    total_split_events: tasks.reduce((n, t) => n + (t.split_event_count ?? 0), 0),
    unexpanded_stages,
    other_stage_ids: other_stage_ids.sort(),
  }
}

export function taskFacts(d: DataState, t: Task) {
  const { seconds } = ledger(d, [t])
  const total = seconds()
  const splits = t.split_event_count ?? 0
  const baseline = t.replan_baseline_splits ?? 0
  const epochSplits = Math.max(0, splits - baseline)
  const splitsSinceProgress = Math.max(0, splits - Math.max(baseline, t.last_progress_splits ?? 0))
  const isOverrun =
    (t.expected_total_min ?? 0) > 0 && total >= Math.max((t.expected_total_min ?? 0) * 90, 1500)
  const epochEffectiveSec = seconds((t.replan_baseline_at ?? 0) + 1)
  const effectiveSecSinceProgress =
    t.last_progress_at != null && t.last_progress_at >= (t.replan_baseline_at ?? 0)
      ? Math.max(0, total - (t.last_progress_effective_sec ?? 0))
      : epochEffectiveSec
  return {
    total,
    deltaSplits: epochSplits,
    epochSplits,
    splitsSinceProgress,
    effectiveSecSinceProgress,
    isOverrun,
    epochEffectiveSec,
    hasTaskNewStallEvidence: (effectiveSecSinceProgress > 0 && isOverrun) || splitsSinceProgress >= 1,
  }
}
export function goalFacts(d: DataState, g: Goal, now: number) {
  const epochStart = g.replan_baseline_at ?? g.created_at
  const recent7dEffectiveMin = ledger(d, goalTasks(d, g)).seconds(Math.max(epochStart, now - WEEK), now) / 60
  const observed = now - epochStart >= WEEK && (g.weekly_budget_min ?? 0) > 0
  const isInputLow = observed && recent7dEffectiveMin < (g.weekly_budget_min ?? 0) * 0.5
  return {
    recent7dEffectiveMin,
    observed,
    isInputLow,
    hasGoalNewStallEvidence: isInputLow && recent7dEffectiveMin > 0,
  }
}
export const hasTaskNewStallEvidence = (d: DataState, t: Task) => taskFacts(d, t).hasTaskNewStallEvidence
export const hasGoalNewStallEvidence = (d: DataState, g: Goal, now: number) =>
  goalFacts(d, g, now).hasGoalNewStallEvidence

export function planHealth(d: DataState, now: number, running = !!d.active_timer_state): PlanHealthSignal[] {
  if (running) return []
  const signals: PlanHealthSignal[] = []
  function add(row: Task | Goal, kind: PlanHealthKind, headline: string, detail: string) {
    const entity = 'created_at' in row ? 'goal' : 'task'
    const baseline = row.replan_baseline_at ?? ('created_at' in row ? row.created_at : 0)
    signals.push({
      entity,
      entity_id: row.id,
      key: [entity, row.id, kind, row.replan_count ?? 0, baseline].join(':'),
      kind,
      headline,
      detail,
      action: kind === 'suggest_thought' ? 'open_thought' : entity === 'goal' ? 'replan_goal' : 'replan_task',
    })
  }
  for (const t of d.tasks) {
    if (
      t.is_deleted ||
      t.status !== 'active' ||
      !d.micro_steps.some((s) => s.task_id === t.id && !s.is_deleted && s.status !== 'completed')
    )
      continue
    const f = taskFacts(d, t)
    const detail = f.isOverrun
      ? `累计计时 ${Math.floor(f.total / 60)} 分钟，原预计 ${t.expected_total_min} 分钟。`
      : `最近已拆细 ${f.splitsSinceProgress} 次。`
    if ((t.stalled_replan_streak ?? 0) >= 2 && f.hasTaskNewStallEvidence)
      add(t, 'suggest_thought', '要不要先理一理思绪？', detail)
    else if (f.isOverrun || f.splitsSinceProgress >= 2)
      add(t, f.isOverrun ? 'task_overrun' : 'task_stuck_repeat', '要不要顺手调整剩下几步？', detail)
  }
  for (const g of d.goals) {
    if (g.is_deleted || g.status !== 'active' || !goalSnapshot(d, g, now).unexpanded_stages.length) continue
    const f = goalFacts(d, g, now)
    if (!f.isInputLow) continue
    const detail = `近 7 天计时 ${Math.floor(f.recent7dEffectiveMin)} 分钟，原周预算 ${g.weekly_budget_min} 分钟。`
    if ((g.stalled_replan_streak ?? 0) >= 2 && f.hasGoalNewStallEvidence)
      add(g, 'suggest_thought', '要不要先理一理思绪？', detail)
    else add(g, 'goal_input_low', '近 7 天计时低于原周预算，要不要对一下进度？', detail)
  }
  return signals
}
