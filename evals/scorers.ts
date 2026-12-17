import { frameSchema, type Frame, type RequestSpec } from '../src/workflows'
import { validateFrame } from '../src/workflows/frameValidator'
import type { Scenario } from './cases'

function stepsOf(frame?: Frame) {
  if (frame?.type === 'goal_detail_card') return frame.tasks.flatMap((task) => task.steps ?? [])
  return frame && 'steps' in frame ? frame.steps : []
}
function visible(frame: Frame) {
  switch (frame.type) {
    case 'question':
      return [frame.question, ...frame.options]
    case 'skeleton_card':
      return frame.stages.map((s) => s.title)
    case 'brain_dump_pick':
      return [frame.empathy_line ?? '', ...frame.items, ...(frame.deferred ?? [])]
    default:
      return stepsOf(frame).map((s) => s.title)
  }
}

// null means not applicable, never a free pass. Missing expected outputs count as misses.
export function score(test: Scenario, spec: RequestSpec, raw: unknown) {
  const parsed = frameSchema.safeParse(raw)
  let frame = parsed.data
  let guard = false
  try {
    frame = validateFrame(raw, spec.mode, spec)
    guard = spec.allowed.includes(frame.type)
  } catch {
    // A schema-valid frame can still violate duration, tone or other business rules.
  }
  const expected = frame?.type === test.expected
  const route = expected && (!test.task || (frame?.meta?.task_type ?? spec.taskType) === test.task)
  const steps = stepsOf(frame)
  const needsSteps = ['action_card', 'goal_detail_card', 'split_card'].includes(test.expected)
  const minutes = steps.reduce((total, step) => total + step.est_minutes, 0)
  const lines = frame ? visible(frame) : []
  const text = lines.join('\n')
  const lens = frame?.meta?.fp_lens
  const template = lines.some((line) =>
    /^(?:学习)?基础(?:学习|入门)?$|^(?:深入)?进阶$|^精通$|^深入提升$|^总结完善$|[三3]条概念/.test(
      line.trim(),
    ),
  )
  const dump =
    frame?.type !== 'brain_dump_pick' ||
    Boolean(
      frame.empathy_line && frame.deferred?.length && frame.items.length >= 2 && frame.items.length <= 4,
    )
  const behavior =
    guard &&
    expected &&
    dump &&
    (!test.memory || spec.prompt.includes(test.memory)) &&
    (test.evidence ?? []).every((pattern) => pattern.test(text)) &&
    !test.reject?.test(text) &&
    (test.id !== 'errand-budget' || minutes < 84) &&
    (test.expected !== 'split_card' ||
      (steps.length >= 2 &&
        steps.length <= 3 &&
        steps.every((s) => s.est_minutes >= 2 && s.est_minutes <= 5)))
  return {
    schema: parsed.success,
    guard,
    route,
    first: needsSteps
      ? expected &&
        !!steps.length &&
        steps[0].est_minutes >= 2 &&
        steps[0].est_minutes <= (test.firstMax ?? 15)
      : null,
    budget: test.budget
      ? expected && minutes * 100 >= test.budget * 70 && minutes * 100 <= test.budget * 125
      : null,
    cognitive: test.cognitive
      ? expected && test.cognitive.some((tag) => tag === frame?.meta?.cognitive_signal)
      : null,
    principles:
      expected &&
      !template &&
      !!lens?.essence &&
      !!lens.stripped_assumption &&
      lens.essence !== lens.stripped_assumption &&
      (test.expected !== 'split_card' || behavior),
    behavior: behavior && !template,
  }
}
export type Scores = ReturnType<typeof score>
export interface Result {
  id: string
  name: string
  scores: Scores
  ms: number
  attempts: number
  firstSchema: boolean
  error?: string
}
export function summarize(rows: Result[]) {
  const keys = Object.keys(rows[0]?.scores ?? {}) as (keyof Scores)[]
  const ratio = (values: (boolean | null)[]) => {
    const total = values.filter((v) => v !== null).length
    const hits = values.filter(Boolean).length
    return { hits, total, percent: total ? Math.round((hits * 1000) / total) / 10 : null }
  }
  const rates = Object.fromEntries(keys.map((key) => [key, ratio(rows.map((row) => row.scores[key]))]))
  const timed = rows.filter((row) => row.attempts > 0)
  return {
    count: rows.length,
    requests: rows.reduce((n, row) => n + row.attempts, 0),
    averageMs: timed.length ? Math.round(timed.reduce((n, row) => n + row.ms, 0) / timed.length) : null,
    rates: { ...rates, firstSchema: ratio(rows.map((row) => row.firstSchema)) },
  }
}
