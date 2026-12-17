import { mkdir, writeFile } from 'node:fs/promises'
import { afterAll, describe, expect, it } from 'vitest'
import { DeepSeekClient, frameSchema, type Frame, type RequestSpec } from '../src/workflows'
import { validateFrame } from '../src/workflows/frameValidator'
import { cases } from './cases'
import { score, summarize, type Result } from './scorers'

const key = process.env.DEEPSEEK_API_KEY?.trim()
const rows: Result[] = []
let question: Frame | undefined
const exampleQuestion: Frame = {
  type: 'question',
  question: '哪类 harness？',
  options: ['Agent', '其他'],
  meta: { task_type: 'learning' },
}

// Always exercise the real request builders and the hard guard without any network access.
it('离线：用例唯一、澄清续轮与五种预算豁免', () => {
  expect(cases.length).toBeGreaterThanOrEqual(18)
  expect(cases.length).toBeLessThanOrEqual(20)
  expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length)
  const short = {
    type: 'action_card',
    title: '小样',
    steps: [3, 5].map((est_minutes) => ({ title: '试跑样例', est_minutes })),
  }
  for (const test of cases) {
    const spec = typeof test.request === 'function' ? test.request(exampleQuestion) : test.request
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

// The explicit eval command and environment key authorize only these synthetic scenarios.
// Keep raw outputs in memory to distinguish a first-pass schema miss from a successful repair.
async function run(spec: RequestSpec) {
  const attempts: unknown[] = []
  let failure = '请求失败'
  const client = new DeepSeekClient({
    isDisclosureAccepted: async () => !!key && process.env.DEEPSEEK_API_KEY?.trim() === key,
    log: async () => {},
    http: {
      async post(token, body, signal) {
        failure = '请求失败'
        attempts.push(undefined)
        const response = await fetch('https://api.deepseek.com/v1/chat/completions', {
          method: 'POST',
          redirect: 'error',
          signal,
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        if (!response.ok) {
          failure = `HTTP ${response.status}`
          throw new Error(failure)
        }
        const result = await response.json()
        failure = '输出未通过校验'
        try {
          attempts[attempts.length - 1] = JSON.parse(result.choices[0].message.content)
        } catch {
          // Let DeepSeekClient handle malformed JSON and its single repair attempt.
        }
        return result
      },
    },
  })
  const signal = AbortSignal.timeout(55_000)
  try {
    const frame = await client.run(spec, key!, signal)
    return { frame, attempts }
  } catch {
    return { attempts, error: signal.aborted ? '超时' : failure }
  }
}

describe.skipIf(!key).sequential('DeepSeek 实网', () => {
  for (const test of cases) {
    it(`${test.id} · ${test.name}`, async () => {
      const start = performance.now()
      const previous = question?.type === 'question' ? question : undefined
      const blocked = typeof test.request === 'function' && !previous
      // A missing prerequisite scores as a miss. Never send a synthetic answer to the API.
      const spec =
        typeof test.request === 'function' ? test.request(previous ?? exampleQuestion) : test.request
      const result = blocked ? { attempts: [], error: '首轮未返回澄清问题，未外发续轮' } : await run(spec)
      if (test.id === 'learn-question') question = result.frame
      const scores = score(test, spec, result.attempts.at(-1))
      rows.push({
        id: test.id,
        name: test.name,
        scores,
        ms: Math.round(performance.now() - start),
        attempts: result.attempts.length,
        firstSchema: frameSchema.safeParse(result.attempts[0]).success,
        error: result.error,
      })
      expect(result.error, test.id).toBeUndefined()
    })
  }
})

afterAll(async () => {
  if (!rows.length) return
  const timestamp = new Date().toISOString()
  const summary = summarize(rows)
  const report = `evals/.results/${timestamp.replace(/[:.]/g, '-')}.json`
  await mkdir('evals/.results', { recursive: true })
  await writeFile(report, JSON.stringify({ timestamp, model: 'deepseek-chat', summary, rows }, null, 2))
  console.table(rows.map(({ id, scores, ms, error }) => ({ id, ...scores, ms, error: error ?? '' })))
  console.table(summary.rates)
  console.log(
    'schema 最终结构 | firstSchema 首次结构 | guard 业务护栏 | route 路由与提问 | first 首步低阻 | budget 预算 | cognitive 认知策略 | principles 去模板与假前提 | behavior 场景要求',
  )
  console.log(
    `共 ${summary.count} 例，${summary.requests} 次请求（含纠偏），平均 ${summary.averageMs} ms。报告：${report}`,
  )
})
