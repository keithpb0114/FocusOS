import type { AiMemoryEntry, ExecutionPreferences, Goal, Stage, MicroStep, Task } from '../domain/entities'
import type { RequestSpec } from './schemas'
import { assemble, assembleReplan } from './prompts'
import type { DataState } from '../domain/entities'
import { taskFacts, goalFacts, goalFeedback, goalSnapshot, taskSnapshot } from '../domain/planHealth'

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
    ...assembleReplan('task', mode, data.execution_preferences, data.ai_memories, task.goal_id ?? undefined, `${task.title} ${task.background_summary} ${update}`),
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
  const snapshot = goalSnapshot(data, goal, now)
  return {
    workflow: 'REPLAN_GOAL',
    mode,
    allowed: ['replan_skeleton_card'],
    ...assembleReplan('goal', mode, data.execution_preferences, data.ai_memories, goal.id, `${goal.title} ${goal.background_summary} ${update}`),
    context: JSON.stringify({
      goal: goal.title,
      background: goal.background_summary,
      horizon: goal.horizon,
      weekly_budget_min: goal.weekly_budget_min,
      feasibility_note: goal.feasibility_note,
      ...goalFeedback(data, goal, now),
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
    ...assemble('split_card', false, prefs?.step_mode ?? 'standard', prefs, memories, goal?.id, undefined, `${task.title} ${step.title} ${reason}`),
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
interface ExpansionProgress {
  stages?: Stage[]
  completed_tasks?: string[]
  recent_completed_steps?: { title: string; completed_at: number }[]
  effective_total_sec?: number
}
function stageContext(s: Stage) {
  return { title: s.title, timeframe: s.timeframe ?? null, milestone: s.milestone ?? null,
    rhythm: s.rhythm ?? null, status: s.status ?? null }
}
function expansionContext(goal: Goal, stage: Stage | undefined, stages: Stage[], extra?: ExpansionProgress) {
  return {
    goal: { title: goal.title, background: goal.background_summary, horizon: goal.horizon ?? null,
      weekly_budget_min: goal.weekly_budget_min ?? null, feasibility_note: goal.feasibility_note ?? null,
      created_at: goal.created_at ?? null },
    stage: stage ? stageContext(stage) : null,
    progress: stages.filter((s) => s.goal_id === goal.id && !s.is_deleted)
      .sort((a, b) => a.sort_order - b.sort_order).map(stageContext),
    completed_tasks: extra?.completed_tasks ?? null,
    recent_completed_steps: extra?.recent_completed_steps ?? null,
    effective_total_sec: extra?.effective_total_sec ?? null,
    instruction: '沿用已确认的预算、节奏和达标线。原相对期限不从今天重新起算，缺失约束保持未知。',
  }
}
export function requestExpandStage(
  goal: Goal,
  stage: Stage,
  existingStages: Stage[],
  prefs: ExecutionPreferences,
  memories?: AiMemoryEntry[],
  extra?: ExpansionProgress,
): RequestSpec {
  return {
    workflow: 'W2',
    allowed: ['goal_detail_card'],
    mode: prefs.step_mode,
    ...assemble('goal_detail_card', false, prefs.step_mode, prefs, memories, goal.id, undefined, `${goal.title} ${stage.title} ${stage.milestone ?? ''}`),
    context: JSON.stringify(expansionContext(goal, stage, existingStages, extra)),
  }
}
export function requestExpandTask(
  goal: Goal,
  stage: Stage | undefined,
  task: Task,
  prefs: ExecutionPreferences,
  memories?: AiMemoryEntry[],
  extra?: ExpansionProgress,
): RequestSpec {
  return {
    workflow: 'W2',
    allowed: ['action_card'],
    mode: prefs.step_mode,
    ...assemble('action_card', false, prefs.step_mode, prefs, memories, goal.id, undefined, `${goal.title} ${stage?.title ?? ''} ${task.title} ${task.background_summary}`),
    context: JSON.stringify({
      ...expansionContext(goal, stage, extra?.stages ?? (stage ? [stage] : []), extra),
      task: task.title,
      task_background: task.background_summary,
    }),
  }
}
