import type { ExecutionPreferences } from '../domain/entities'
import type { Mode, RequestSpec, Skeleton } from './schemas'
import { w1Prompt } from './prompts'
export interface W1 {
  mode: 'single_task' | 'brain_dump' | 'long_term_goal'
  skeleton?: Skeleton
  history: string[]
  questions: number
  pace: Mode
}
export function beginW1(mode: W1['mode'], input: string, pace: Mode = 'standard'): W1 {
  return { mode, history: [input], questions: 0, pace }
}
export function answerW1(s: W1, question: string, answer: string): W1 {
  return { ...s, questions: s.questions + 1, history: [...s.history, question, answer] }
}
export function refineW1(s: W1, skeleton: Skeleton): W1 {
  return {
    ...s,
    skeleton,
    questions: 0,
    history: [
      ...s.history,
      JSON.stringify({
        skeleton,
        主攻阶段: skeleton.stages[skeleton.recommended_stage_index].title,
      }),
    ],
  }
}
export function pickW1(s: W1, item: string, mode: Exclude<W1['mode'], 'brain_dump'> = 'single_task'): W1 {
  return { ...s, mode, questions: 0, history: [...s.history, '只做选中的事项：' + item] }
}
export function requestW1(s: W1, skip = false, prefs?: ExecutionPreferences): RequestSpec {
  const dump = s.mode === 'brain_dump'
  const goal = s.mode === 'long_term_goal'
  const ask = !skip && s.questions < (dump || s.skeleton ? 1 : goal ? 3 : 2)
  const allowed: RequestSpec['allowed'] = [
    dump ? 'brain_dump_pick' : !goal ? 'action_card' : s.skeleton ? 'goal_detail_card' : 'skeleton_card',
  ]
  if (ask) allowed.push('question')
  return {
    workflow: 'W1',
    allowed,
    mode: s.pace,
    prompt: w1Prompt(allowed[0], ask, s.pace, prefs),
    context: JSON.stringify(s.history),
  }
}
