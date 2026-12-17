import type { AiMemoryEntry, ExecutionPreferences, Goal, Stage, MicroStep, Task } from '../domain/entities'
import type { RequestSpec } from './schemas'
import { assemble } from './prompts'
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
