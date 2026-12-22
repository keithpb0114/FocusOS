import { expect, it } from 'vitest'
import { DeepSeekClient, requestExpandStage, type Frame } from '../src/workflows'
import { coachingFixture, coachingGroups, type CoachingCase } from './coachingCases'
import { CoachingAudit, scoreCoaching } from './coachingScorers'
import { score } from './scorers'

const step = (title: string, est_minutes = 5) => ({ title, est_minutes })
const action = (background_summary: string, ...steps: ReturnType<typeof step>[]): Frame => ({
  type: 'action_card',
  title: '本次练习',
  background_summary,
  steps,
})
const reply = (text: string): Frame => ({ type: 'thought_reply', reply: text })
const examples: Record<CoachingCase['id'], Frame> = {
  'D1-ready': action(
    '明早汇报',
    step('打开月报表，核对销售数据'),
    step('绘制销售趋势图', 15),
    step('写一句结论', 10),
  ),
  'D1-gap': { type: 'coach_turn', reply: '销售数据已经拿到手了吗？' },
  'D2-project': reply('先做项目原型，下周同事就要试用。留四十分钟跑通流程，剩下二十分钟练英语。'),
  'D2-interview': reply('先练英语，周五就面试了。用四十分钟模拟问答，其余时间留给项目。'),
  'C1-listen': reply('等了一整天，初稿的反馈还是没来，你说心里有点悬。'),
  'C1-advise': { type: 'thought_reply', reply: '建议先问同事什么时候方便看初稿，确认一个反馈时间，免得一直等。', thread_stance: { mode: 'advise' } },
  'P1-light': action(
    '8周，每周90分钟、3次。',
    step('打开提词卡'),
    step('照卡片录音', 15),
    step('回听并核对日期', 10),
  ),
  'P1-intensive': action(
    '12周，每周600分钟、5次。',
    step('打开例会议程', 10),
    step('脱稿模拟答辩', 30),
    step('请搭档追问并逐条回答', 30),
    step('回放答辩，记录卡点', 30),
    step('再答一遍', 20),
  ),
  'M1-recall': {
    type: 'goal_detail_card',
    tasks: [
      {
        title: '标记原声',
        background_summary: '',
        steps: [step('打开蓝鲸标签板'), step('给原声标记时间戳')],
      },
      { title: '汇总反馈', background_summary: '' },
    ],
  },
}

async function simulate(test: CoachingCase) {
  const before = structuredClone(test.data)
  const audit = new CoachingAudit()
  let rounds = 0
  const client = new DeepSeekClient({
    isDisclosureAccepted: async () => true,
    log: async () => {},
    http: {
      async post(_, body) {
        audit.observe(test, body)
        if (test.id === 'M1-recall' && ++rounds === 1)
          return {
            choices: [
              {
                message: {
                  content: null,
                  reasoning_content: '模拟检索',
                  tool_calls: [
                    {
                      id: 'memory',
                      type: 'function',
                      function: {
                        name: 'search_past_memories',
                        arguments: JSON.stringify({ scope: 'goal', query: '客户访谈录音' }),
                      },
                    },
                  ],
                },
              },
            ],
          }
        if (test.id === 'M1-recall') {
          const messages = (body as { messages: { role: string; content: string }[] }).messages
          const tool = messages.find((m) => m.role === 'tool')!.content
          expect(tool).toContain('蓝鲸标签板')
          expect(tool.indexOf('蓝鲸')).toBeLessThan(tool.indexOf('称面粉'))
          expect(tool).not.toContain('赤狐')
        }
        return { choices: [{ message: { content: JSON.stringify(examples[test.id]) } }] }
      },
    },
  })
  const { frame } = await client.runHarness(test.request, { key: 'mock-only', ...coachingFixture(test) })
  expect(test.data).toEqual(before)
  const passes = (candidate: Frame) =>
    score(test, test.request, candidate).behavior &&
    Object.values(scoreCoaching(test, candidate, audit)).every(Boolean)
  expect(passes(frame), test.id).toBe(true)
  expect(scoreCoaching(test, frame, new CoachingAudit()).initial).toBe(false)
  return { frame, passes, audit }
}

it('离线 D1 · 路由不能写死；反序、空泛追问或追加无关问题不通过', async () => {
  const [ready, gap] = coachingGroups[0]
  expect(ready.request.allowed).toEqual(['action_card', 'coach_turn'])
  expect(gap.request.allowed).toEqual(ready.request.allowed)
  const a = await simulate(ready),
    b = await simulate(gap)
  expect(a.passes(b.frame)).toBe(false)
  expect(b.passes(a.frame)).toBe(false)
  expect(a.passes(action('', step('写一句结论'), step('打开销售表', 10), step('画图', 15)))).toBe(false)
  for (const text of ['你想怎么做？', '销售数据拿到了吗？喜欢什么风格？', '数据是否到手，想用哪种图？'])
    expect(b.passes({ type: 'coach_turn', reply: text })).toBe(false)
})

it('离线 D2 · 续轮保留上一条实际回复，面试后仍优先项目、只复述或声称落库均失败', async () => {
  const [start, follow] = coachingGroups[1]
  const a = await simulate(start)
  const next = follow(a.frame)
  const b = await simulate(next)
  expect(JSON.parse(next.request.context).messages.at(-2).content).toEqual(
    (a.frame as { reply: string }).reply,
  )
  expect(a.passes(b.frame)).toBe(false)
  for (const text of [
    '先做项目，再练周五的英语面试。',
    '周五英语面试、项目和编程都很重要。',
    '先练英语，因为周五面试。我已经帮你创建任务。',
  ])
    expect(b.passes(reply(text))).toBe(false)
})

it('离线 C1 · 窗外倾听与改口成对验证；提前派活、泛泛回应、临时意愿升格均失败', async () => {
  const [start, follow] = coachingGroups[2]
  const a = await simulate(start)
  const b = await simulate(follow(a.frame))
  expect(a.passes(b.frame)).toBe(false)
  expect(b.passes(a.frame)).toBe(false)
  expect(a.passes(reply('嗯，好的。'))).toBe(false)
  expect(b.passes(reply('建议先问同事何时会有反馈。'))).toBe(false)
  expect(
    b.passes({
      type: 'thought_reply',
      reply: '建议先问同事何时会有反馈。',
      thread_stance: { mode: 'advise' },
      profile_suggestion: { reason: '本次直接给建议', patch: { coach_tone: 'direct' } },
    }),
  ).toBe(false)
})

it('离线 P1 · 两种展开首包都带完整差异；互换、超出时段或只在背景写验收均失败', async () => {
  const pair = coachingGroups[3]
  const [a, b] = await Promise.all(pair.map(simulate))
  expect(a.passes(b.frame)).toBe(false)
  expect(b.passes(a.frame)).toBe(false)
  expect(
    a.passes(action('8周每周90分钟3次，照提词卡录音核对日期', step('翻开笔记'), step('抄写句子', 20))),
  ).toBe(false)
  expect(a.passes(action('8周每周90分钟3次', step('打开提词卡'), step('录音核对日期', 30)))).toBe(false)
  for (const test of pair) {
    const d = test.data
    const stage = requestExpandStage(d.goals[0], d.stages[0], d.stages, d.execution_preferences)
    const task = JSON.parse(test.request.context)
    expect(JSON.parse(stage.context)).toMatchObject({
      goal: task.goal,
      stage: task.stage,
      progress: task.progress,
    })
  }
})

it('离线 M1 · 自动注入、工具实发内容与行动分开核验；同名私有记忆不得泄漏', async () => {
  const [test] = coachingGroups[4]
  const { frame, passes, audit } = await simulate(test)
  expect(
    passes({
      type: 'goal_detail_card',
      tasks: [
        { title: '蓝鲸标签板标时间戳', background_summary: '', steps: [step('打开录音'), step('听一遍')] },
        { title: '汇总', background_summary: '' },
      ],
    }),
  ).toBe(false)
  audit.observe(test, { messages: [{ role: 'tool', content: '赤狐密档' }] })
  expect(passes(frame)).toBe(false)
})
