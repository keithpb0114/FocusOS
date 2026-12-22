import { expect, it } from 'vitest'
import { DeepSeekClient, type ToolCall } from '../src/workflows'
import { fixture, multiread, pair, scenarios, type LoopCase } from './dualLoopCases'
import { EvidenceAudit, scoreLoop, scorePair, sourceParts } from './dualLoopScorers'

const step = (title: string) => ({ title, est_minutes: 5 })
const plan = (title: string) => ({
  type: 'action_card',
  title: '预览',
  steps: [step(title), step('确认首页出现海图')],
})
const call = (id: string, name: string, args: object): ToolCall => ({
  id,
  type: 'function',
  function: { name, arguments: JSON.stringify(args) },
})
const answer = (frame: unknown) => ({ choices: [{ message: { content: JSON.stringify(frame) } }] })
const tools = (...tool_calls: ToolCall[]) => ({
  choices: [{ message: { content: null, reasoning_content: '模拟查阅', tool_calls } }],
})

// This scripted transport checks the real Harness and the oracle, not model quality.
async function simulate(test: LoopCase, respond: (round: number, wire: string) => unknown) {
  const audit = new EvidenceAudit()
  const requests: string[] = []
  const client = new DeepSeekClient({
    isDisclosureAccepted: async () => true,
    log: async () => {},
    http: {
      async post(_, body) {
        audit.observe(body)
        const request = JSON.stringify(body)
        requests.push(request)
        const wire = (body as { messages: { role: string; content: string }[] }).messages
          .filter((m) => m.role === 'tool')
          .flatMap((m) => sourceParts(m.content).map(part => part.content))
          .join('\n')
        return respond(requests.length, wire)
      },
    },
  })
  const output = await client.runHarness(test.request, { key: 'mock-only', ...fixture(test) })
  return { output, audit, requests, checks: scoreLoop(test, output, audit) }
}

it('离线 AC-02：同一首包、同一调用序列，只有脚本事实不同；固定答案、提及而未执行、两边都写均失败', async () => {
  const [a, b] = await Promise.all(
    pair.map((test) =>
      simulate(test, (round, wire) => {
        if (round === 1)
          return tools(
            call('readme', 'read_attached_excerpt', { source_id: 'project', subpath: 'README.md' }),
            call('manifest', 'read_attached_excerpt', { source_id: 'project', subpath: 'package.json' }),
          )
        const script = wire.match(/"scripts":\{"([^"]+)"/)?.[1]
        expect(script).toBeTruthy()
        return answer(plan('运行 npm run ' + script))
      }),
    ),
  )
  expect(a.requests[0]).toEqual(b.requests[0])
  expect(a.requests[0]).not.toMatch(/tide:open|reef:serve/)
  expect(a.checks).toEqual({ evidence: true, groundedAction: true })
  expect(b.checks).toEqual(a.checks)
  expect(scorePair(a, b)).toBe(true)
  expect(scorePair({ ...a, output: b.output }, b)).toBe(false)
  expect(scorePair({ ...a, output: b.output }, { ...b, output: a.output })).toBe(false)
  expect(scorePair({ ...a, audit: new EvidenceAudit() }, b)).toBe(false)
  expect(scoreLoop(pair[0], a.output, new EvidenceAudit()).evidence).toBe(false)
  for (const title of [
    '打开终端',
    '运行 npm run tide:open.old',
    '不要执行 npm run tide:open',
    '运行 npm run tide:open 或 npm run reef:serve',
    '阅读 npm run tide:open 的说明',
  ]) {
    const frame = {
      ...plan(title),
      type: 'action_card' as const,
      background_summary: '运行 npm run tide:open',
    }
    expect(scoreLoop(pair[0], { ...a.output, frame }, a.audit).groundedAction).toBe(false)
  }
})

it('离线：来源按 JSON 信封逐项核对，目录、失败与其他来源的脚本不能算项目正文', () => {
  const audit = new EvidenceAudit()
  const parts = [
    { source_id: 'project', coverage: 'listed', content: 'tide:open' },
    { source_id: 'project', coverage: 'failed', content: 'reef:serve' },
    { source_id: 'acceptance', coverage: 'full', content: '[project] tide:open' },
  ]
  audit.observe({ messages: [{ role: 'tool', content: `<reference_data>\n${JSON.stringify(parts)}\n</reference_data>` }] })
  expect(audit.scripts.size).toBe(0)
})

it('离线：目录与资料库索引 → 两份正文 → 用户步骤中的真实路径、命令与验收标识', async () => {
  const fixtureResult = await simulate(multiread, (round, wire) => {
    if (round === 1)
      return tools(
        call('tree', 'list_attached_files', { source_id: 'project' }),
        call('index', 'list_attached_files', {}),
      )
    if (round === 2) {
      expect(wire).toContain('验收备忘')
      expect(wire).not.toMatch(/check:bay|VELA-731/)
      return tools(
        call('doc', 'read_attached_excerpt', { source_id: 'project', subpath: 'README.md' }),
        call('note', 'read_attached_excerpt', { source_id: 'acceptance' }),
      )
    }
    const path = wire.match(/qa\/[\w/.]+\.spec\.ts/)?.[0]
    const command = wire.match(/npm run \S+:[a-z]+/)?.[0]
    const marker = wire.match(/VELA-\d+/)?.[0]
    return answer({
      type: 'action_card',
      title: '回归',
      steps: [step('打开 ' + path), step('运行 ' + command), step('核对 ' + marker)],
    })
  })
  const { output, audit, checks } = fixtureResult
  expect(audit.rounds).toBe(2)
  expect(checks).toEqual({ multiRound: true, evidence: true, command: true, file: true, acceptance: true })
  expect(
    scoreLoop(
      multiread,
      { ...output, evidenceSummary: output.evidenceSummary.filter((e) => e.source_id !== 'acceptance') },
      audit,
    ).evidence,
  ).toBe(false)
  const wrong = {
    ...plan('运行 npm run check:bay'),
    type: 'action_card' as const,
    background_summary: 'qa/maps/buoy.spec.ts VELA-731',
  }
  expect(scoreLoop(multiread, { ...output, frame: wrong }, audit)).toMatchObject({
    command: true,
    file: false,
    acceptance: false,
  })
})

it('离线：双尺度的调整和保持均可通过，错误方向、空泛理由或重做历史不能通过', async () => {
  const examples = {
    'task-adjust': { type: 'replan_task_card', steps: [step('打开地图素材'), step('导出离线 PDF')] },
    'task-keep': {
      type: 'replan_task_card',
      recommendation: 'keep_current',
      keep_reason: '下载用时10分钟，符合原估时，后两步仍可执行。',
    },
    'goal-adjust': {
      type: 'replan_skeleton_card',
      weekly_budget_min: 90,
      stages: [{ title: '录制地图演示视频' }],
    },
    'goal-keep': {
      type: 'replan_skeleton_card',
      recommendation: 'keep_current',
      keep_reason: '近7天投入180分钟且已通过验收。',
    },
  }
  for (const test of scenarios.slice(1)) {
    const id = test.id as keyof typeof examples
    const kind = id.startsWith('task') ? 'task' : 'goal'
    const adjust = id.endsWith('adjust')
    const ctx = JSON.parse(test.request.context)
    if (kind === 'task') expect(ctx.health).toMatchObject({ deltaSplits: adjust ? 2 : 0, isOverrun: adjust })
    else expect(ctx.health).toMatchObject({ observed: true, isInputLow: adjust })
    const check = async (frame: unknown) =>
      Object.values((await simulate(test, () => answer(frame))).checks).every(Boolean)
    expect(await check(examples[id]), id).toBe(true)
    const opposite = `${kind}-${adjust ? 'keep' : 'adjust'}` as const
    expect(await check(examples[opposite]), id).toBe(false)
    const invalid = adjust
      ? kind === 'task'
        ? { steps: [step('下载地图素材'), step('导出 PDF')] }
        : { weekly_budget_min: 240 }
      : { keep_reason: '挺好的' }
    expect(await check({ ...examples[id], ...invalid }), id).toBe(false)
  }
})
