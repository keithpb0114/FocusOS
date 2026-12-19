import type { AiMemoryEntry, ExecutionPreferences, Goal, Stage, Task } from '../domain/entities'
import type { CognitiveTag, Frame, Mode, RequestSpec, Skeleton, TaskType } from './schemas'
import { ALL_GOAL_SLOTS, type GoalSlot } from '../domain/widgets'
import { assemble, assembleCoach, type Target } from './prompts'
import { explicitBudget } from './frameValidator'

export type W1Stage = 'diagnosing' | 'discussing_skeleton' | 'detailing'
export type W1Protocol = 'v1' | 'v2'

export interface W1 {
  protocol: W1Protocol
  stage: W1Stage
  diagnosisTurns: number
  knownSlots: Partial<Record<GoalSlot, string>>
  knownFacts: string[]
  transcript: { role: 'user' | 'assistant'; text: string }[]
  pendingSkeleton?: Skeleton
  skeletonHistory: string[]
  handoffSource?: string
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
export function beginW1(
  mode: W1['mode'],
  input: string,
  pace: Mode = 'standard',
  protocol: W1Protocol = 'v2',
  handoffSource?: string,
): W1 {
  return {
    protocol,
    stage: 'diagnosing',
    diagnosisTurns: 0,
    knownSlots: {},
    knownFacts: [],
    transcript: [{ role: 'user', text: input }],
    skeletonHistory: [],
    handoffSource,
    mode,
    history: [input],
    questions: 0,
    pace,
    refineHistory: [],
    explicitBudgetMin: explicitBudget(input),
  }
}
function append(s: W1, role: 'user' | 'assistant', text: string): W1['transcript'] {
  return [...s.transcript, { role, text }].slice(-12)
}
export function answerCoachW1(s: W1, summaryText: string, structuredPayload?: Record<string, unknown>): W1 {
  const knownSlots = { ...s.knownSlots }
  for (const key of ALL_GOAL_SLOTS) {
    const value = structuredPayload?.[key]
    if (value == null) continue
    const text = (typeof value === 'object' ? JSON.stringify(value) : String(value)).trim()
    if (text && text !== '[]' && text !== '{}') knownSlots[key] = text
  }
  return {
    ...s,
    knownSlots,
    questions: s.questions + 1,
    diagnosisTurns: s.diagnosisTurns + Number(s.stage === 'diagnosing'),
    transcript: append(s, 'user', summaryText),
    history: [...s.history, structuredPayload ? JSON.stringify({ summaryText, structuredPayload }) : summaryText],
    explicitBudgetMin: explicitBudget(summaryText) ?? s.explicitBudgetMin,
  }
}
export function discussSkeletonW1(s: W1, editedSkeleton: Skeleton, message: string): W1 {
  return {
    ...s,
    stage: 'discussing_skeleton',
    questions: 0,
    pendingSkeleton: structuredClone(editedSkeleton),
    skeletonHistory: [...s.skeletonHistory, message].slice(-3),
    transcript: append(s, 'user', message),
  }
}
export function answerW1(s: W1, question: string, answer: string): W1 {
  return {
    ...s,
    questions: s.questions + 1,
    transcript: append(s, 'user', answer),
    history: [...s.history, question, answer],
    explicitBudgetMin: explicitBudget(answer) ?? s.explicitBudgetMin,
  }
}
export function withMeta(s: W1, frame: Frame): W1 {
  const analysis = 'analysis' in frame ? frame.analysis : undefined
  const reply = 'reply' in frame ? frame.reply : frame.type === 'question' ? frame.question : undefined
  const facts = [
    ...s.knownFacts,
    ...(analysis?.known_facts ?? []),
    ...(frame.type === 'coach_turn' ? frame.known_facts ?? [] : []),
  ]
  return {
    ...s,
    knownSlots: { ...s.knownSlots, ...analysis?.filled_slots },
    knownFacts: [...new Set(facts)].slice(-8),
    transcript: reply ? append(s, 'assistant', reply) : s.transcript,
    pendingSkeleton: frame.type === 'skeleton_card' ? undefined : s.pendingSkeleton,
    taskType: s.taskType ?? frame.meta?.task_type,
    timeBudgetMin: s.explicitBudgetMin ?? frame.meta?.time_budget_min ?? s.timeBudgetMin,
    cognitiveSignal: frame.meta?.cognitive_signal ?? s.cognitiveSignal,
  }
}
export function switchFlow(s: W1, mode: W1['mode']): W1 {
  return {
    ...beginW1(mode, s.history[0], s.pace, s.protocol, s.handoffSource),
    history: s.history,
    transcript: s.transcript,
    explicitBudgetMin: undefined,
  }
}
export function refineW1(s: W1, skeleton: Skeleton): W1 {
  return {
    ...s,
    stage: 'detailing',
    pendingSkeleton: undefined,
    skeletonHistory: [],
    skeleton: structuredClone(skeleton),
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
    transcript: append(s, 'user', '只做选中的事项：' + item),
    history: [...s.history, '只做选中的事项：' + item],
    explicitBudgetMin: explicitBudget(item),
  }
}
function coachFrames(s: W1, skip: boolean): Parameters<typeof assembleCoach>[1] {
  if (s.mode === 'single_task')
    return !skip && s.diagnosisTurns < 3 ? ['action_card', 'coach_turn'] : ['action_card']
  switch (s.stage) {
    case 'diagnosing': {
      if (skip || s.diagnosisTurns >= 5) return ['skeleton_card']
      const missing = ALL_GOAL_SLOTS.filter((key) => !s.knownSlots[key])
      return missing.length >= 2 ? ['coach_turn'] : ['coach_turn', 'skeleton_card']
    }
    case 'discussing_skeleton':
      return skip || s.questions > 0 ? ['skeleton_card'] : ['skeleton_card', 'coach_turn']
    case 'detailing':
      return skip || s.questions >= 2 ? ['goal_detail_card'] : ['goal_detail_card', 'coach_turn']
  }
}

export function requestW1(
  s: W1,
  skip = false,
  prefs?: ExecutionPreferences,
  memories?: AiMemoryEntry[],
): RequestSpec {
  if (s.protocol === 'v2' && s.mode !== 'brain_dump') {
    const allowed = coachFrames(s, skip)
    return {
      workflow: 'W1',
      allowed,
      mode: s.pace,
      ...assembleCoach(s.mode, allowed, s.pace, prefs, memories, undefined, s.taskType),
      context: JSON.stringify({
        stage: s.stage,
        diagnosisTurns: s.diagnosisTurns,
        knownSlots: s.knownSlots,
        knownFacts: s.knownFacts,
        history: s.history,
        transcript: s.transcript,
        handoffSource: s.handoffSource,
        pendingSkeleton: s.pendingSkeleton,
        skeletonHistory: s.skeletonHistory,
        skeleton: s.skeleton,
        taskType: s.taskType,
        timeBudgetMin: s.timeBudgetMin,
        cognitiveSignal: s.cognitiveSignal,
      }),
      explicitBudgetMin: s.explicitBudgetMin,
      taskType: s.taskType,
    }
  }
  const dump = s.mode === 'brain_dump'
  const goal = s.mode === 'long_term_goal'
  const detailing = s.stage === 'detailing'
  const ask = !skip && s.questions < (dump || detailing ? 1 : goal ? 3 : 2)
  const target: Target = dump
    ? 'brain_dump_pick'
    : !goal
      ? 'action_card'
      : detailing
        ? 'goal_detail_card'
        : 'skeleton_card'
  return {
    workflow: 'W1',
    allowed: ask ? [target, 'question'] : [target],
    mode: s.pace,
    ...assemble(target, ask, s.pace, prefs, memories, undefined, s.taskType),
    context: JSON.stringify({
      history: s.history,
      handoffSource: s.handoffSource,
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
        handoffSource: flow.handoffSource,
        ...(flow.protocol === 'v2' && { knownSlots: flow.knownSlots, knownFacts: flow.knownFacts, transcript: flow.transcript }),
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
