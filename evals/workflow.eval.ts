import { mkdir, writeFile } from 'node:fs/promises'
import { afterAll, describe, expect, it } from 'vitest'
import { fixture, pair, scenarios, type LoopCase } from './dualLoopCases'
import { EvidenceAudit, scoreLoop, scorePair } from './dualLoopScorers'
import { coachingFixture, coachingGroups, type CoachingCase } from './coachingCases'
import { CoachingAudit, scoreCoaching } from './coachingScorers'
import { continuityFixture, continuityGroups, type ContinuityCase } from './continuityCases'
import { ContinuityAudit, evaluateHome, scoreContinuity } from './continuityScorers'
import type { HarnessRunOptions } from '../src/workflows'
import {
  DeepSeekClient, EvidenceError, TOTAL_BUDGET_MS, frameSchema, type HarnessResult, type Frame, type RequestSpec,
} from '../src/workflows'
import { validateFrame } from '../src/workflows/frameValidator'
import { cases } from './cases'
import { score, summarize, type Result } from './scorers'

const key = process.env.DEEPSEEK_API_KEY?.trim()
const rows: Result[] = []
const replies = new Map<string, Frame>()
const exampleCoach: Frame = {
  type: 'coach_turn',
  reply: '指哪种场景？',
  analysis: { essence: '对齐场景' },
  widgets: [{ kind: 'chip_matrix', title: '工作场景', groups: [
    { id: 'domain_scene', label: '工作类型', options: ['团队站会', '客户沟通'] },
  ] }],
  meta: { task_type: 'learning' },
}

// Always exercise the real request builders and the hard guard without any network access.
it('离线：用例唯一、澄清续轮与五种预算豁免', () => {
  expect(cases.length).toBeGreaterThanOrEqual(20)
  expect(cases.length).toBeLessThanOrEqual(23)
  expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length)
  const short = {
    type: 'action_card',
    title: '小样',
    steps: [3, 5].map((est_minutes) => ({ title: '试跑样例', est_minutes })),
  }
  for (const test of cases) {
    if (typeof test.request === 'function') {
      const parent = cases.find((c) => c.id === test.follows)
      expect(parent?.expected).toBe('coach_turn')
      expect(cases.indexOf(parent!)).toBeLessThan(cases.indexOf(test))
    }
    const spec = typeof test.request === 'function' ? test.request(exampleCoach) : test.request
    expect(spec.allowed, test.id).toContain(test.expected)
    if (test.memory) expect(spec.prompt).toContain(test.memory)
    if (test.budget) {
      expect(spec.explicitBudgetMin).toBe(test.budget)
      expect(() => validateFrame(short, spec.mode, spec)).toThrow(/预算/)
    }
    if (['days', 'deadline', 'long-block', 'errand-budget', 'ultra'].includes(test.id)) {
      const input = { ...short, meta: { task_type: test.task ?? 'creation', time_budget_min: 120 } }
      expect(() => validateFrame(input, spec.mode, spec), test.id).not.toThrow()
      if (test.id === 'errand-budget') expect(() => validateFrame(short, spec.mode, spec)).toThrow(/预算/)
    }
  }
})

it('离线：评分区分 Schema、业务违规与可选项；按适用样本汇总', () => {
  const test = cases.find((c) => c.id === 'blank')!
  const spec = test.request as RequestSpec
  const valid = {
    type: 'action_card',
    title: '指南',
    steps: [5, 15].map((est_minutes) => ({ title: '复制旧版段落', est_minutes })),
    meta: {
      task_type: 'creation',
      cognitive_signal: 'ugly_first_draft',
      fp_lens: { essence: '有可读草稿', stripped_assumption: '一次写好' },
    },
  }
  const good = score(test, spec, valid)
  expect(good).toEqual({
    schema: true,
    guard: true,
    route: true,
    first: true,
    cognitive: true,
    budget: null,
    principles: true,
    behavior: true,
  })
  const bad = score(test, spec, {
    ...valid,
    meta: {},
    steps: [{ title: '你必须加密保存', est_minutes: 16 }, valid.steps[1]],
  })
  expect(bad).toMatchObject({
    schema: true,
    guard: false,
    first: false,
    cognitive: false,
    principles: false,
    route: false,
  })
  const timed = { ...test, budget: 30 }
  expect(score(timed, spec, valid).budget).toBe(false)
  expect(score(timed, spec, { ...valid, steps: [...valid.steps, valid.steps[0]] }).budget).toBe(true)
  const missing = score({ ...test, budget: 60 }, spec, {})
  const summary = summarize(
    [good, bad, missing].map((scores, i) => ({
      id: test.id,
      name: test.name,
      scores,
      firstSchema: scores.schema,
      attempts: 1,
      ms: 10 + i,
    })),
  )
  expect(summary).toMatchObject({
    averageMs: 11,
    requests: 3,
    rates: {
      schema: { total: 3, hits: 2, percent: 66.7 },
      first: { percent: 33.3 },
      budget: { total: 1, hits: 0, percent: 0 },
    },
  })
})

function offline(id: string) {
  const test = cases.find((c) => c.id === id)!
  const spec = typeof test.request === 'function' ? test.request(exampleCoach) : test.request
  return { spec, check: (raw: unknown) => score(test, spec, raw) }
}

it('离线：粤语首轮允许出图但信息不足应澄清，五槽续轮须呈现真实时间账、阶段和周节律', () => {
  const first = offline('cantonese-diagnosis')
  expect(first.spec.allowed).toEqual(['coach_turn', 'skeleton_card'])
  expect(first.check(exampleCoach).behavior).toBe(true)
  expect(first.check({ ...exampleCoach, widgets: [] }).behavior).toBe(false)
  expect(first.check({ ...exampleCoach, analysis: undefined }).behavior).toBe(false)
  const { spec, check } = offline('cantonese-roadmap')
  expect(spec.allowed).toEqual(['coach_turn', 'skeleton_card'])
  expect(JSON.parse(spec.context).knownSlots).toEqual({
    domain_scene: '香港软件团队入职', current_level: '只会日常问候',
    weekly_budget: '工作日每天1小时，周末每天2小时，每周9小时', horizon: '2个月',
    success_bar: '听懂站会并做2分钟汇报',
  })
  const roadmap = {
    type: 'skeleton_card', title: '站会粤语', background_summary: '软件团队入职',
    horizon: '两个月', feasibility_note: '八周约72小时，先保站会', recommended_stage_index: 0,
    analysis: { essence: '入职沟通', time_math: '8周 × 9小时 = 72小时' },
    stages: [
      { title: '听清交接', timeframe: '第1–3周', milestone: '复述日期与分工', rhythm: '每天练听辨' },
      { title: '站会汇报', timeframe: '第4–8周', milestone: '独立做2分钟汇报', rhythm: '每周两次模拟' },
    ],
    weekly_rhythm: { kind: 'weekly_rhythm', title: '首周', days: [
      { label: '工作日', focus: '听辨日期', duration: '1小时' },
      { label: '周末', focus: '对照录音纠错', duration: '2小时' },
    ] },
  }
  expect(first.check(roadmap)).toMatchObject({ guard: true, behavior: false })
  expect(check(exampleCoach)).toMatchObject({ guard: true, behavior: false })
  expect(check(roadmap).behavior).toBe(true)
  for (const key of ['horizon', 'feasibility_note', 'weekly_rhythm', 'analysis'])
    expect(check({ ...roadmap, [key]: undefined }).behavior, key).toBe(false)
  for (const patch of [
    { timeframe: undefined }, { rhythm: undefined }, { milestone: undefined }, { title: '第一月背词看剧' },
    { title: '第二月精通商务粤语' },
  ]) expect(check({ ...roadmap, stages: [{ ...roadmap.stages[0], ...patch }, roadmap.stages[1]] }).behavior).toBe(false)
  expect(check({ ...roadmap, analysis: { essence: '只给结论' } }).behavior).toBe(false)
})

it('离线：校准卡必须合法、有真实取舍，不可携带嵌套凭据', () => {
  const { spec, check } = offline('cantonese-tradeoff')
  expect(spec.allowed).toEqual(['skeleton_card', 'coach_turn'])
  const a = { id: 'a', title: '保日期', summary: '缩小范围', commitment: '每天15分钟', outcome: '站会汇报', risk: '谈判要协助' }
  const b = { id: 'b', title: '保难度', summary: '延长周期', commitment: '每天1小时', outcome: '模拟谈判', risk: '入职前练不完' }
  const compare = (other: typeof b) => check({
    ...exampleCoach, widgets: [{ kind: 'tradeoff_cards', title: '校准', options: [a, other] }],
  })
  expect(compare(b)).toMatchObject({ schema: true, guard: true, behavior: true })
  expect(compare({ ...b, id: a.id }).schema).toBe(false)
  expect(compare({ ...b, outcome: a.outcome }).behavior).toBe(false)
  expect(compare({ ...b, risk: 'sk-synthetic' })).toMatchObject({ schema: true, guard: false, behavior: false })
  expect(check(exampleCoach).behavior).toBe(false)
})

it('离线：多轮倾诉收敛后仅提议交接，不能代用户发送或创建任务', () => {
  const { spec, check } = offline('reflection')
  expect(spec).toMatchObject({ workflow: 'CHAT', allowed: ['thought_reply'] })
  expect(JSON.parse(spec.context).messages.map((m: { role: string }) => m.role))
    .toEqual(['user', 'assistant', 'user', 'assistant', 'user'])
  const proposal = {
    target_mode: 'single_task', title: '延期回信', summary: '给同事解释延期', reason: '方向已经明确',
    carried_context: '今晚起草给同事的延期回信，诚恳说明晚了一天，明早再同步，不直接发。',
  }
  const reply = { type: 'thought_reply', reply: '可以先把担心放在停车场便签，只写回信草稿。', handoff_proposal: proposal }
  expect(check(reply).behavior).toBe(true)
  expect(check({ ...reply, reply: reply.reply + '已经帮你创建任务。' }).behavior).toBe(false)
  expect(check({ ...reply, handoff_proposal: undefined }).behavior).toBe(false)
  for (const patch of [{ target_mode: 'long_term_goal' }, { carried_context: '写封信' }, { carried_context: '密码：测试' }])
    expect(check({ ...reply, handoff_proposal: { ...proposal, ...patch } }).behavior).toBe(false)
})

// Only the explicit eval command and a currently present key authorize these synthetic requests.
const authorized = async () => !!key && process.env.DEEPSEEK_API_KEY?.trim() === key
function postDeepSeek(token: string, body: unknown, signal?: AbortSignal) {
  if (!key || token !== key || process.env.DEEPSEEK_API_KEY?.trim() !== key) throw new Error('评测授权失效')
  return fetch('https://api.deepseek.com/v1/chat/completions', {
    method: 'POST', redirect: 'error', signal,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}
async function run(spec: RequestSpec, tools?: Pick<HarnessRunOptions, 'host' | 'scope'>, observe?: (body: unknown) => void) {
  const audit = new EvidenceAudit()
  let attempts = 0,
    firstSchema: boolean | undefined,
    raw: unknown,
    output: HarnessResult | undefined
  let failure = '请求失败',
    error: string | undefined
  const client = new DeepSeekClient({
    isDisclosureAccepted: authorized,
    log: async () => {},
    http: {
      async post(token, body, signal) {
        failure = '请求失败'
        audit.observe(body)
        observe?.(body)
        attempts++
        const response = await postDeepSeek(token, body, signal)
        if (!response.ok) {
          failure = `HTTP ${response.status}`
          throw new Error(failure)
        }
        const result = await response.json()
        failure = '输出未通过校验'
        const message = result?.choices?.[0]?.message
        // A tool turn is not a malformed first answer. Never retain reasoning or tool arguments.
        if (!message?.tool_calls?.length) {
          try {
            raw = JSON.parse(message.content.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1'))
          } catch {
            raw = undefined
          }
          firstSchema ??= frameSchema.safeParse(raw).success
        }
        return result
      },
    },
  })
  const signal = AbortSignal.timeout(TOTAL_BUDGET_MS)
  try {
    output = await client.runHarness(spec, { key: key!, signal, ...tools })
  } catch (e) {
    error =
      signal.aborted || (e instanceof Error && e.message.includes('超时'))
        ? '超时'
        : e instanceof EvidenceError
          ? '必查材料未读'
          : failure
  }
  return { output, attempts, firstSchema: firstSchema ?? false, raw, error, audit }
}

async function runLoopCase(test: LoopCase) {
  const start = performance.now()
  const result = await run(test.request, fixture(test))
  const scores = score(test, test.request, result.raw)
  const checks = result.output ? scoreLoop(test, result.output, result.audit) : { completed: false }
  scores.behavior = scores.behavior && Object.values(checks).every(Boolean)
  const row: Result = {
    id: test.id,
    name: test.name,
    ms: Math.round(performance.now() - start),
    attempts: result.attempts,
    firstSchema: result.firstSchema,
    scores,
    checks,
    toolRounds: result.audit.rounds,
    error: result.error,
  }
  rows.push(row)
  return { row, output: result.output, audit: result.audit }
}

async function runCoaching(test: CoachingCase) {
  const start = performance.now()
  const audit = new CoachingAudit()
  const before = JSON.stringify(test.data)
  const result = await run(test.request, coachingFixture(test), body => audit.observe(test, body))
  const scores = score(test, test.request, result.raw)
  const checks = result.output ? scoreCoaching(test, result.output.frame, audit) : { completed: false }
  const readOnly = JSON.stringify(test.data) === before
  scores.behavior = scores.behavior && readOnly && Object.values(checks).every(Boolean)
  const row: Result = {
    id: test.id, name: test.name, scores, attempts: result.attempts, firstSchema: result.firstSchema,
    ms: Math.round(performance.now() - start), checks: { ...checks, readOnly },
    toolRounds: result.audit.rounds, error: result.error,
  }
  rows.push(row)
  return { row, frame: result.output?.frame }
}

async function runContinuity(test: ContinuityCase): Promise<Result> {
  const start = performance.now()
  const audit = new ContinuityAudit()
  const before = JSON.stringify(test.data)
  const result = await run(test.request, await continuityFixture(test), body => audit.observe(test, body))
  const scores = score(test, test.request, result.raw)
  const checks = result.output ? scoreContinuity(test, result.output, audit) : { completed: false }
  checks.readOnly = before === JSON.stringify(test.data)
  if (test.id === 'S2-shorten') scores.budget = checks.budget ?? false
  scores.behavior &&= Object.values(checks).every(Boolean)
  return { id: test.id, name: test.name, scores, checks, attempts: result.attempts,
    firstSchema: result.firstSchema, ms: Math.round(performance.now() - start),
    toolRounds: result.audit.rounds, error: result.error }
}

describe.skipIf(!key).sequential('DeepSeek 实网', () => {
  for (const group of continuityGroups) {
    it(`${group[0].id.slice(0, 2)} · ${group.map(test => test.name).join(' / ')}`, async () => {
      const results = await Promise.all(group.map(runContinuity))
      const passed = results.every(row => row.scores.behavior)
      if (results.length > 1) for (const row of results) {
        row.checks = { ...row.checks, paired: passed }
        row.scores.behavior = passed
      }
      rows.push(...results)
      expect(passed, JSON.stringify(results)).toBe(true)
    })
  }
  it('S5 · 首页单次无工具轻梳理', async () => {
    const row = await evaluateHome({
      getKey: async () => key ?? null,
      isDisclosureAccepted: authorized,
      http: { async post(token, body, signal) {
        const response = await postDeepSeek(token, body, signal)
        if (!response.ok) throw new Error('实网请求失败')
        return response.json()
      } },
    })
    rows.push(row)
    expect(row.scores.behavior, JSON.stringify(row)).toBe(true)
  })
  for (const [first, second] of coachingGroups) {
    const group = first.id.slice(0, 2)
    let prior: Awaited<ReturnType<typeof runCoaching>> | undefined
    it(`${group} · ${first.name}`, async () => {
      prior = await runCoaching(first)
      expect(prior.row.scores.behavior, JSON.stringify(prior.row)).toBe(true)
    })
    if (second) it(`${group} · 对照或真实续轮`, async () => {
      if (typeof second === 'function' && prior?.frame?.type !== 'thought_reply') {
        if (prior) prior.row.checks = { ...prior.row.checks, paired: false }
        throw new Error('未取得真实聊天首轮，不外发续轮。请按组筛选。')
      }
      const next = await runCoaching(typeof second === 'function' ? second(prior!.frame!) : second)
      const paired = !!prior?.row.scores.behavior && next.row.scores.behavior
      for (const row of [prior?.row, next.row]) {
        if (!row) continue
        row.checks = { ...row.checks, paired }
        row.scores.behavior = paired
      }
      expect(paired, JSON.stringify([prior?.row, next.row])).toBe(true)
    })
  }
  for (const test of cases) {
    it(`${test.id} · ${test.name}`, async () => {
      const start = performance.now()
      const previous = test.follows ? replies.get(test.follows) : undefined
      const blocked = typeof test.request === 'function' && previous?.type !== 'coach_turn'
      // A missing prerequisite scores as a miss. Never send a synthetic answer to the API.
      const spec =
        typeof test.request === 'function' ? test.request(blocked ? exampleCoach : previous!) : test.request
      const result = blocked
        ? {
            attempts: 0,
            firstSchema: false,
            raw: undefined,
            output: undefined,
            error: '首轮未返回澄清问题，未外发续轮',
          }
        : await run(spec)
      const scores = score(test, spec, result.raw)
      if (result.output && scores.guard) replies.set(test.id, result.output.frame)
      if (!result.output) scores.behavior = false
      rows.push({
        id: test.id,
        name: test.name,
        scores,
        ms: Math.round(performance.now() - start),
        attempts: result.attempts,
        firstSchema: result.firstSchema,
        error: result.error,
      })
      expect(result.error, test.id).toBeUndefined()
      if (test.contract) expect(scores.behavior, test.id).toBe(true)
    })
  }
  it('AC-02 · 仅替换脚本键，实际执行命令必须随正文反转', async () => {
    const [a, b] = await Promise.all(pair.map(runLoopCase))
    const paired = a.row.scores.behavior && b.row.scores.behavior && scorePair(a, b)
    for (const { row } of [a, b]) {
      row.checks = { ...row.checks, paired }
      row.scores.behavior = paired
    }
    expect(paired, JSON.stringify([a.row, b.row])).toBe(true)
  })
  for (const test of scenarios) {
    it(`${test.id} · ${test.name}`, async () => {
      const { row } = await runLoopCase(test)
      expect(row.scores.behavior, JSON.stringify(row)).toBe(true)
    })
  }
})

afterAll(async () => {
  if (!rows.length) return
  const timestamp = new Date().toISOString()
  const summary = summarize(rows)
  const report = `evals/.results/${timestamp.replace(/[:.]/g, '-')}.json`
  const home = rows.filter(row => row.id === 'S5-home').length
  const thinking = !home ? 'enabled' : home === rows.length ? 'disabled' : 'mixed'
  await mkdir('evals/.results', { recursive: true })
  await writeFile(
    report,
    JSON.stringify({ timestamp, model: 'deepseek-flash', thinking, summary, rows }, null, 2),
  )
  console.table(rows.map(({ id, scores, ms, error }) => ({ id, ...scores, ms, error: error ?? '' })))
  console.table(
    rows.filter((r) => r.checks).map((r) => ({ id: r.id, toolRounds: r.toolRounds, ...r.checks })),
  )
  console.table(summary.rates)
  console.log(
    'schema 最终结构 | firstSchema 首个非工具回答结构 | guard 业务护栏 | route 路由与提问 | first 首步低阻 | budget 预算 | cognitive 认知策略 | principles 去模板与假前提 | behavior 场景要求',
  )
  console.log(
    `共 ${summary.count} 例，${summary.requests} 次请求（含工具续轮、收敛及纠偏），平均 ${summary.averageMs} ms。报告：${report}`,
  )
})
