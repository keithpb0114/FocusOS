import type { Mode, RequestSpec } from './schemas'
import { w1Prompt } from './prompts'
export interface W1 {
  mode: 'single_task' | 'brain_dump'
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
export function pickW1(s: W1, item: string): W1 {
  return { ...s, mode: 'single_task', questions: 0, history: [...s.history, '只做选中的事项：' + item] }
}
export function requestW1(s: W1, skip = false): RequestSpec {
  const dump = s.mode === 'brain_dump'
  const ask = !skip && s.questions < (dump ? 1 : 2)
  const allowed: RequestSpec['allowed'] = [dump ? 'brain_dump_pick' : 'action_card']
  if (ask) allowed.push('question')
  return {
    workflow: 'W1',
    allowed,
    mode: s.pace,
    prompt: w1Prompt(dump, ask, s.pace),
    context: JSON.stringify(s.history),
  }
}
