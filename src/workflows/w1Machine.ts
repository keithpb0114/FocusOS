import type { AiMemoryEntry, ExecutionPreferences, Goal, Stage, Task } from '../domain/entities'
import type { HarnessTraceEntry } from './harness/types'
import type { CognitiveTag, Frame, Mode, RequestSpec, Skeleton, TaskType } from './schemas'
import { ALL_GOAL_SLOTS, type GoalSlot, type BeliefItem } from '../domain/widgets'
import { assemble, assembleCoach, type Target } from './prompts'
import { explicitBudget } from './frameValidator'

export type W1Stage = 'diagnosing' | 'discussing_skeleton' | 'detailing'
export type W1Protocol = 'v1' | 'v2'

export interface W1Checkpoint {
  flow: Omit<W1, 'checkpoints'> | null
  frame: Frame | null
  input: string
  traceSteps?: HarnessTraceEntry[]
  evidenceWarning?: string
}
export interface W1 {
  checkpoints: W1Checkpoint[]
  beliefs: BeliefItem[]
  userEditedBeliefs: BeliefItem[]
  userRemovedBeliefKeys: string[]
  pendingCorrections: string[]
  protocol: W1Protocol
  stage: W1Stage
  diagnosisTurns: number
  knownSlots: Partial<Record<GoalSlot, string>>
  knownFacts: readonly string[]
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
    checkpoints: [],
    beliefs: [],
    userEditedBeliefs: [],
    userRemovedBeliefKeys: [],
    pendingCorrections: [],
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
    if (
      text &&
      confirmed(text) &&
      !s.userRemovedBeliefKeys.includes(key) &&
      !s.userEditedBeliefs.some((b) => b.key === key) &&
      text !== '[]' &&
      text !== '{}'
    )
      knownSlots[key] = text
  }
  return {
    ...s,
    knownSlots,
    questions: s.questions + 1,
    diagnosisTurns: s.diagnosisTurns + Number(s.stage === 'diagnosing'),
    transcript: append(s, 'user', summaryText),
    history: [
      ...s.history,
      structuredPayload ? JSON.stringify({ summaryText, structuredPayload }) : summaryText,
    ],
    explicitBudgetMin: correctedBudget(s, explicitBudget(summaryText)),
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
    explicitBudgetMin: correctedBudget(s, explicitBudget(answer)),
  }
}
const timeKeys = [
  'time_budget_min',
  'timeBudgetMin',
  'explicitBudgetMin',
  'explicit_budget_min',
  'time_budget',
]
const canonical = (key: string) => (timeKeys.includes(key) ? 'time_budget_min' : key)
function correctedBudget(s: W1, next?: number) {
  if (s.userRemovedBeliefKeys.includes('time_budget_min')) return undefined
  const edited = s.userEditedBeliefs.find((b) => b.key === 'time_budget_min')
  return edited ? minutes(edited.value) : (next ?? s.explicitBudgetMin)
}
const confirmed = (value: string) =>
  !/^(未确认|未说明|未知|尚不清楚|暂无|缺失|未提供|不确定)/.test(value.trim())
function minutes(text: string) {
  const n = /^\d+$/.test(text.trim()) ? Number(text) : explicitBudget(text)
  return n && Number.isSafeInteger(n) && n > 0 ? n : undefined
}
function applyBoard(s: W1, incoming: BeliefItem[]): W1 {
  const removed = new Set(s.userRemovedBeliefKeys)
  const entries = new Map<string, BeliefItem>()
  for (const item of [...incoming, ...s.userEditedBeliefs]) {
    const key = canonical(item.key)
    if (!removed.has(key) && confirmed(item.value) && item.value.trim()) entries.set(key, { ...item, key })
  }
  const beliefs = [...entries.values()]
  const knownSlots = { ...s.knownSlots }
  for (const key of ALL_GOAL_SLOTS) {
    if (removed.has(key)) delete knownSlots[key]
    else if (entries.has(key)) knownSlots[key] = entries.get(key)!.value
  }
  const time = entries.get('time_budget_min')
  const override = removed.has('time_budget_min') || time?.source === 'user'
  const explicitBudgetMin = override ? (time ? minutes(time.value) : undefined) : s.explicitBudgetMin
  return {
    ...s,
    beliefs,
    knownSlots,
    explicitBudgetMin,
    timeBudgetMin: override
      ? explicitBudgetMin
      : (explicitBudgetMin ?? (time && minutes(time.value)) ?? s.timeBudgetMin),
    knownFacts: beliefs.map((b) => (b.label ? b.label + '：' + b.value : b.value)),
  }
}

export function correctBelief(s: W1, rawKey: string, value?: string, label?: string): W1 {
  const key = canonical(rawKey)
  const text = value?.trim()
  const edits = s.userEditedBeliefs.filter((b) => b.key !== key)
  const removed = s.userRemovedBeliefKeys.filter((k) => k !== key)
  const name = label ?? s.beliefs.find((b) => b.key === key)?.label ?? key
  if (text) edits.push({ key, label: name, value: text, source: 'user' })
  else removed.push(key)
  return applyBoard(
    {
      ...s,
      userEditedBeliefs: edits,
      userRemovedBeliefKeys: removed,
      pendingCorrections: [
        ...s.pendingCorrections,
        text ? name + ' 更正为：' + text : '删除 ' + name + '，不再视为已确认',
      ],
    },
    s.beliefs,
  )
}

export function checkpointW1(flow: W1 | null, frame: Frame | null, input: string): W1Checkpoint {
  if (!flow) return { flow: null, frame: null, input }
  const { checkpoints: _, ...snapshot } = flow
  return structuredClone({ flow: snapshot, frame, input })
}

export function restoreW1(s: W1, checkpoint: W1Checkpoint): W1 | null {
  if (!checkpoint.flow) return null
  return restoreCorrections({ ...checkpoint.flow, checkpoints: s.checkpoints.slice(0, -1) }, s)
}

export function restoreCorrections(previous: W1, current: W1): W1 {
  return applyBoard(
    {
      ...previous,
      userEditedBeliefs: current.userEditedBeliefs,
      userRemovedBeliefKeys: current.userRemovedBeliefKeys,
      pendingCorrections: current.pendingCorrections,
    },
    previous.beliefs,
  )
}

function corrections(s: W1) {
  return {
    beliefs: s.beliefs,
    userEditedBeliefs: s.userEditedBeliefs,
    userRemovedBeliefKeys: s.userRemovedBeliefKeys,
    pendingCorrections: s.pendingCorrections,
    instruction: '用户更正优先于历史、档案和推测。删除项不得从旧记录恢复。',
  }
}

export function withMeta(s: W1, frame: Frame): W1 {
  const analysis = 'analysis' in frame ? frame.analysis : undefined
  const reply = 'reply' in frame ? frame.reply : frame.type === 'question' ? frame.question : undefined
  const incoming = ('beliefs' in frame ? frame.beliefs : undefined) ?? analysis?.beliefs
  const facts = [
    ...(analysis?.known_facts ?? []),
    ...(frame.type === 'coach_turn' ? (frame.known_facts ?? []) : []),
  ].filter(confirmed)
  const entries: BeliefItem[] = incoming?.length
    ? incoming.map((b) => ({ ...b, source: 'ai' }))
    : [...s.beliefs, ...facts.map((value) => ({ key: 'fact:' + value, label: '', value }))]
  const unique = [...new Map(entries.map((b) => [b.key, b])).values()]
  const knownSlots = { ...s.knownSlots }
  if (incoming?.length)
    for (const b of s.beliefs)
      if (ALL_GOAL_SLOTS.includes(b.key as GoalSlot)) delete knownSlots[b.key as GoalSlot]
  for (const k of ALL_GOAL_SLOTS) {
    const slot = analysis?.filled_slots?.[k]
    if (slot && confirmed(slot)) knownSlots[k] = slot
  }
  return applyBoard(
    {
      ...s,
      knownSlots,
      pendingCorrections: [],
      transcript: reply ? append(s, 'assistant', reply) : s.transcript,
      pendingSkeleton: frame.type === 'skeleton_card' ? undefined : s.pendingSkeleton,
      taskType: s.taskType ?? frame.meta?.task_type,
      timeBudgetMin: s.explicitBudgetMin ?? frame.meta?.time_budget_min ?? s.timeBudgetMin,
      cognitiveSignal: frame.meta?.cognitive_signal ?? s.cognitiveSignal,
    },
    incoming?.length ? unique : unique.slice(-8),
  )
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
    case 'diagnosing':
      return skip || s.diagnosisTurns >= 5 ? ['skeleton_card'] : ['coach_turn', 'skeleton_card']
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
  const query = [s.history[0], s.handoffSource, s.history.at(-1), ...s.knownFacts].join(' ')
  if (s.protocol === 'v2' && s.mode !== 'brain_dump') {
    const allowed = coachFrames(s, skip)
    return {
      workflow: 'W1',
      allowed,
      mode: s.pace,
      ...assembleCoach(s.mode, allowed, s.pace, prefs, memories, undefined, s.taskType, query),
      context: JSON.stringify({
        ...corrections(s),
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
    ...assemble(target, ask, s.pace, prefs, memories, undefined, s.taskType, query),
    context: JSON.stringify({
      ...corrections(s),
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
        ...corrections(flow),
        history: flow.history,
        handoffSource: flow.handoffSource,
        ...(flow.protocol === 'v2' && {
          knownSlots: flow.knownSlots,
          knownFacts: flow.knownFacts,
          transcript: flow.transcript,
        }),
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
      [feedback, flow?.history[0], currentCard.type === 'action_card' ? currentCard.title : currentCard.tasks.map((t) => t.title).join(' ')].join(' '),
    ),
    context: JSON.stringify({
      ...previous,
      currentCard,
      feedback,
      instruction: '按本次意见调整手改快照，保留无关修改。用户更正优先，已删除事实不从历史恢复。',
    }),
    explicitBudgetMin: flow
      ? correctedBudget(flow, explicitBudget(feedback, true))
      : explicitBudget(feedback, true),
    taskType: flow?.taskType,
  }
}
