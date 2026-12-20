import type { AiMemoryEntry, ExecutionPreferences, Goal, Stage, MicroStep, Task } from '../domain/entities'
import type { RequestSpec } from './schemas'
import { assemble, assembleReplan } from './prompts'
import type { DataState } from '../domain/entities'
import { taskFacts, goalFacts, goalSnapshot, taskSnapshot } from '../domain/planHealth'

export function requestReplanTask(data: DataState, task: Task, update: string): RequestSpec {
  const mode = data.execution_preferences.step_mode
  const snapshot = taskSnapshot(data, task)
  const completed = data.micro_steps.filter(
    (s) => s.task_id === task.id && !s.is_deleted && s.status === 'completed',
  )
  return {
    workflow: 'REPLAN_TASK',
    mode,
    allowed: ['replan_task_card'],
    ...assembleReplan('task', mode, data.execution_preferences, data.ai_memories, task.goal_id ?? undefined),
    context: JSON.stringify({
      task: task.title,
      background: task.background_summary,
      expected_total_min: task.expected_total_min,
      completed_steps: completed.map(({ title, est_minutes, completed_at }) => ({
        title,
        est_minutes,
        completed_at,
      })),
      remaining_steps: snapshot.remaining_steps.map(({ title, status, est_minutes }) => ({
        title,
        status,
        est_minutes,
      })),
      effective_total_sec: snapshot.effective_total_sec,
      epochStart: snapshot.replan_baseline_at,
      health: taskFacts(data, task),
      update,
    }),
  }
}
export function requestReplanGoal(data: DataState, goal: Goal, update: string, now: number): RequestSpec {
  const mode = data.execution_preferences.step_mode
  const snapshot = goalSnapshot(data, goal)
  const start = goal.replan_baseline_at ?? goal.created_at
  const tasks = new Set(data.tasks.filter((t) => t.goal_id === goal.id && !t.is_deleted).map((t) => t.id))
  const steps = new Set(data.micro_steps.filter((s) => tasks.has(s.task_id)).map((s) => s.id))
  const epochEffectiveSec = data.step_sessions.reduce(
    (n, s) =>
      n +
      (!s.deducted_for_distraction && steps.has(s.micro_step_id) && s.ended_at >= start && s.ended_at <= now
        ? s.duration_sec
        : 0),
    0,
  )
  return {
    workflow: 'REPLAN_GOAL',
    mode,
    allowed: ['replan_skeleton_card'],
    ...assembleReplan('goal', mode, data.execution_preferences, data.ai_memories, goal.id),
    context: JSON.stringify({
      goal: goal.title,
      background: goal.background_summary,
      horizon: goal.horizon,
      weekly_budget_min: goal.weekly_budget_min,
      feasibility_note: goal.feasibility_note,
      epochStart: start,
      epochEffectiveSec,
      stages: data.stages
        .filter((s) => s.goal_id === goal.id && !s.is_deleted)
        .sort((a, b) => a.sort_order - b.sort_order)
        .map(({ id, title, timeframe, milestone, rhythm, status }) => ({
          title,
          timeframe,
          milestone,
          rhythm,
          status,
          replaceable: snapshot.unexpanded_stages.some((s) => s.id === id),
        })),
      completed_step_count: snapshot.completed_step_count,
      effective_total_sec: snapshot.effective_total_sec,
      health: goalFacts(data, goal, now),
      update,
    }),
  }
}
export const reasons = [
  '缺前置资料或工具',
  '不清楚做到什么标准才算完',
  '心里抗拒或怕做不好',
  '这一步本身还是太大',
]
export function requestW2(
  task: Task,
  step: MicroStep,
  reason = '',
  prefs?: ExecutionPreferences,
  goal?: Goal,
  memories?: AiMemoryEntry[],
): RequestSpec | null {
  if (step.stuck_count >= 1 && !reason.trim()) return null
  return {
    workflow: 'W2',
    allowed: ['split_card'],
    mode: 'standard',
    ...assemble('split_card', false, prefs?.step_mode ?? 'standard', prefs, memories, goal?.id),
    context: JSON.stringify({
      goal: goal?.background_summary,
      task: task.title,
      background: task.background_summary,
      step: step.title,
      minutes: step.est_minutes,
      reason,
    }),
  }
}
export function requestExpandStage(
  goal: Goal,
  stage: Stage,
  existingStages: Stage[],
  prefs: ExecutionPreferences,
  memories?: AiMemoryEntry[],
): RequestSpec {
  return {
    workflow: 'W2',
    allowed: ['goal_detail_card'],
    mode: prefs.step_mode,
    ...assemble('goal_detail_card', false, prefs.step_mode, prefs, memories, goal.id),
    context: JSON.stringify({
      goal: goal.title,
      background: goal.background_summary,
      stage: stage.title,
      progress: existingStages
        .filter((s) => !s.is_deleted && s.goal_id === goal.id)
        .map(({ title, status }) => ({ title, status })),
    }),
  }
}
export function requestExpandTask(
  goal: Goal,
  stage: Stage | undefined,
  task: Task,
  prefs: ExecutionPreferences,
  memories?: AiMemoryEntry[],
): RequestSpec {
  return {
    workflow: 'W2',
    allowed: ['action_card'],
    mode: prefs.step_mode,
    ...assemble('action_card', false, prefs.step_mode, prefs, memories, goal.id),
    context: JSON.stringify({
      goal: goal.title,
      background: goal.background_summary,
      stage: stage?.title,
      progress: stage?.status,
      task: task.title,
      task_background: task.background_summary,
    }),
  }
}
