import type { MicroStep, Task } from '../domain/entities'
import type { RequestSpec } from './schemas'
import { w2Prompt } from './prompts'
export const reasons = [
  '缺前置资料或工具',
  '不清楚做到什么标准才算完',
  '心里抗拒或怕做不好',
  '这一步本身还是太大',
]
export function requestW2(task: Task, step: MicroStep, reason = ''): RequestSpec | null {
  if (step.stuck_count >= 1 && !reason.trim()) return null
  return {
    workflow: 'W2',
    allowed: ['split_card'],
    mode: 'standard',
    prompt: w2Prompt,
    context: JSON.stringify({
      task: task.title,
      background: task.background_summary,
      step: step.title,
      minutes: step.est_minutes,
      reason,
    }),
  }
}
