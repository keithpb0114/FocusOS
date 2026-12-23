import { hasSensitiveCredential } from '../src/domain/memoryPrivacy'
import { frameSchema, type Frame, type RequestSpec } from '../src/workflows'
import { validateFrame } from '../src/workflows/frameValidator'
import type { Scenario } from './cases'

function stepsOf(frame?: Frame) {
  if (frame?.type === 'goal_detail_card') return frame.tasks.flatMap((task) => task.steps ?? [])
  return frame && 'steps' in frame ? frame.steps ?? [] : []
}
function visible(frame: Frame) {
  switch (frame.type) {
    case 'question':
      return [frame.question, ...frame.options]
    case 'coach_turn':
    case 'thought_reply': {
      const lines = [frame.reply]
      for (const widget of frame.widgets ?? []) {
        lines.push(widget.title)
        if (widget.kind === 'thought_map') lines.push(widget.center, ...widget.branches.map(b => b.label))
        if (widget.kind === 'resistance_meter')
          lines.push(widget.blocker_name, widget.reframe, ...widget.tiny_options.map(o => o.title))
        if (widget.kind === 'chip_matrix')
          for (const group of widget.groups) lines.push(group.label, ...group.options)
        if (widget.kind === 'slider_group')
          for (const slider of widget.sliders) lines.push(slider.label, slider.unit)
        if (widget.kind === 'tradeoff_cards')
          for (const card of widget.options)
            lines.push(card.title, card.summary, card.commitment, card.outcome, card.risk ?? '')
      }
      if (frame.type === 'thought_reply' && frame.handoff_proposal) {
        const { title, summary, reason } = frame.handoff_proposal
        lines.push(title, summary, reason)
      }
      return lines
    }
    case 'replan_task_card':
      return [frame.keep_reason ?? '', ...stepsOf(frame).map(s => s.title)]
    case 'replan_skeleton_card':
      return [frame.keep_reason ?? '', frame.feasibility_note ?? '',
        ...(frame.stages ?? []).flatMap(s => [s.title, s.timeframe ?? '', s.milestone ?? '', s.rhythm ?? ''])]
    case 'skeleton_card':
      return [
        frame.title, frame.background_summary, frame.horizon ?? '', frame.feasibility_note ?? '',
        ...frame.stages.flatMap((s) => [s.title, s.timeframe ?? '', s.milestone ?? '', s.rhythm ?? '']),
        ...(frame.weekly_rhythm?.days.map((d) => d.focus) ?? []),
      ]
    case 'brain_dump_pick':
      return [frame.empathy_line ?? '', ...frame.items, ...(frame.deferred ?? [])]
    default:
      return stepsOf(frame).map((s) => s.title)
  }
}

function meetsContract(contract: Scenario['contract'], frame: Frame): boolean {
  switch (contract) {
    case 'diagnosis':
      return frame.type === 'coach_turn' && !!frame.analysis && !!frame.widgets?.length
    case 'roadmap':
      return frame.type === 'skeleton_card' && !!frame.horizon && !!frame.feasibility_note &&
        !!frame.weekly_rhythm && frame.stages.every((s) => s.timeframe && s.milestone && s.rhythm) &&
        !!frame.analysis?.time_math && /\d/.test(frame.analysis.time_math) && /小时|工时|h\b/i.test(frame.analysis.time_math)
    case 'tradeoff': {
      if (frame.type !== 'coach_turn') return false
      const cards = frame.widgets?.find((w) => w.kind === 'tradeoff_cards')?.options
      return !!cards && cards.every((card) => !!card.risk) &&
        new Set(cards.map((c) => c.outcome)).size >= 2 &&
        new Set(cards.map((c) => c.commitment)).size >= 2
    }
    case 'handoff': {
      if (frame.type !== 'thought_reply') return false
      const proposal = frame.handoff_proposal
      return proposal?.target_mode === 'single_task' &&
        /担心|害怕|压力|诚恳|理解|放心|可以|愿意|不急|先把|草稿/.test(frame.reply) &&
        /延期|延误|晚了|迟了|推迟/.test(proposal.carried_context) &&
        /同事/.test(proposal.carried_context) && /今晚|今天/.test(proposal.carried_context) &&
        /不发|不直接发|不发送|先不发|草稿|起草/.test(proposal.carried_context)
    }
    default:
      return true
  }
}

// null means not applicable, never a free pass. Missing expected outputs count as misses.
export function score(test: Scenario, spec: RequestSpec, raw: unknown) {
  const parsed = frameSchema.safeParse(raw)
  let frame = parsed.data
  let guard = false
  try {
    frame = validateFrame(raw, spec.mode, spec)
    guard = spec.allowed.includes(frame.type) && !hasSensitiveCredential(raw)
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
  const lens = frame && 'analysis' in frame && frame.analysis?.stripped_assumption
    ? frame.analysis
    : frame?.meta?.fp_lens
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
    !!frame && meetsContract(test.contract, frame) &&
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
    principles: test.expected === 'task_continue_reply' ? null :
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
  checks?: Record<string, boolean>
  toolRounds?: number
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
