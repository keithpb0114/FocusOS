import type { AiMemoryEntry, ExecutionPreferences, Goal, Stage, Task } from '../domain/entities'
import type { CognitiveTag, Frame, Mode, RequestSpec, Skeleton, TaskType } from './schemas'
import { assemble, type Target } from './prompts'
import { explicitBudget } from './frameValidator'

export interface W1 {
  mode: 'single_task' | 'brain_dump' | 'long_term_goal'
  skeleton?: Skeleton
  history: string[]
  questions: number
  pace: Mode
  taskType?: TaskType
  timeBudgetMin?: number
  cognitiveSignal?: CognitiveTag
  refineHistory: string[]
  explicitBudgetMin?: number
}
export function beginW1(mode: W1['mode'], input: string, pace: Mode = 'standard'): W1 {
  return {
    mode,
    history: [input],
    questions: 0,
    pace,
    refineHistory: [],
    explicitBudgetMin: explicitBudget(input),
  }
}
export function answerW1(s: W1, question: string, answer: string): W1 {
  return {
    ...s,
    questions: s.questions + 1,
    history: [...s.history, question, answer],
    explicitBudgetMin: explicitBudget(answer) ?? s.explicitBudgetMin,
  }
}
export function withMeta(s: W1, frame: Frame): W1 {
  return {
    ...s,
    taskType: s.taskType ?? frame.meta?.task_type,
    timeBudgetMin: s.explicitBudgetMin ?? frame.meta?.time_budget_min ?? s.timeBudgetMin,
    cognitiveSignal: frame.meta?.cognitive_signal ?? s.cognitiveSignal,
  }
}
export function switchFlow(s: W1, mode: W1['mode']): W1 {
  return { mode, history: s.history, pace: s.pace, questions: 0, refineHistory: [] }
}
export function refineW1(s: W1, skeleton: Skeleton): W1 {
  return {
    ...s,
    skeleton,
    questions: 0,
    refineHistory: [],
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
  return {
    ...switchFlow(s, mode),
    history: [...s.history, '只做选中的事项：' + item],
    explicitBudgetMin: explicitBudget(item),
  }
}
export function requestW1(
  s: W1,
  skip = false,
  prefs?: ExecutionPreferences,
  memories?: AiMemoryEntry[],
): RequestSpec {
  const dump = s.mode === 'brain_dump'
  const goal = s.mode === 'long_term_goal'
  const ask = !skip && s.questions < (dump || s.skeleton ? 1 : goal ? 3 : 2)
  const target: Target = dump
    ? 'brain_dump_pick'
    : !goal
      ? 'action_card'
      : s.skeleton
        ? 'goal_detail_card'
        : 'skeleton_card'
  return {
    workflow: 'W1',
    allowed: ask ? [target, 'question'] : [target],
    mode: s.pace,
    ...assemble(target, ask, s.pace, prefs, memories, undefined, s.taskType),
    context: JSON.stringify({
      history: s.history,
      taskType: s.taskType,
      timeBudgetMin: s.timeBudgetMin,
      cognitiveSignal: s.cognitiveSignal,
    }),
    explicitBudgetMin: s.explicitBudgetMin,
    taskType: s.taskType,
  }
}

export type RefineContext = { flow: W1 } | { flow: null; goal: Goal; stage?: Stage; task?: Task }
export function refineDraftSpec(
  context: RefineContext,
  currentCard: Extract<Frame, { type: 'action_card' | 'goal_detail_card' }>,
  feedback: string,
  prefs: ExecutionPreferences,
  memories?: AiMemoryEntry[],
): RequestSpec {
  const { flow } = context
  const mode = flow?.pace ?? prefs.step_mode
  const previous = flow
    ? {
        history: flow.history,
        skeleton: flow.skeleton,
        主攻阶段: flow.skeleton?.stages[flow.skeleton.recommended_stage_index].title,
        taskType: flow.taskType,
        timeBudgetMin: flow.timeBudgetMin,
        cognitiveSignal: flow.cognitiveSignal,
        refineHistory: flow.refineHistory.slice(-3),
      }
    : {
        goal: context.goal.title,
        background: context.goal.background_summary,
        stage: context.stage?.title,
        task: context.task?.title,
        task_background: context.task?.background_summary,
      }
  return {
    workflow: flow ? 'W1' : 'W2',
    allowed: [currentCard.type],
    mode,
    ...assemble(
      currentCard.type,
      false,
      mode,
      prefs,
      memories,
      flow ? undefined : context.goal.id,
      flow?.taskType,
    ),
    context: JSON.stringify({
      ...previous,
      currentCard,
      feedback,
      instruction: '按本次意见调整手改快照，保留无关修改。',
    }),
    explicitBudgetMin: explicitBudget(feedback, true) ?? flow?.explicitBudgetMin,
    taskType: flow?.taskType,
  }
}
