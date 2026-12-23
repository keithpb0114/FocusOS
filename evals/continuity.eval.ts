import { expect, it, vi } from 'vitest'
import { DeepSeekClient, type Frame } from '../src/workflows'
import {
  continuityFixture,
  continuityGroups,
  filename,
  laterId,
  nextId,
  projectId,
  type ContinuityCase,
} from './continuityCases'
import { ContinuityAudit, evaluateHome, scoreContinuity } from './continuityScorers'
import { score } from './scorers'

const step = (title: string, est_minutes = 5) => ({ title, est_minutes })
const action = (title: string, steps: ReturnType<typeof step>[], outline: string[] = []): Frame => ({
  type: 'action_card',
  title,
  background_summary: '',
  steps,
  outline: outline.map((title) => ({ title })),
})
type Reply = Extract<Frame, { type: 'task_continue_reply' }>
const reply = (text: string, proposal: Reply['proposal'] = null): Reply => ({
  type: 'task_continue_reply',
  reply: text,
  proposal,
  suggestions: [],
})
const adjust = {
  kind: 'adjust_remaining' as const,
  summary: '保留已经连通的客户端',
  steps: [step('打开第二个客户端'), step('发送测试消息并核对日志', 10)],
}
const append = {
  kind: 'append_segment' as const,
  summary: '检验心跳超时',
  target_outline_id: nextId,
  steps: [step('发送心跳包'), step('模拟超时并观察重连日志')],
}
const evidence =
  'storage.ts 中的 redis.rPush 把消息写入待处理队列。仅凭当前代码不能确认是否已投递。建议模拟离线后重连，检查消息是否被取出。'
const examples: Record<ContinuityCase['id'], Frame> = {
  'S1-week': action(
    'IM 项目',
    [step('打开项目 README'), step('运行服务端示例')],
    ['验证客户端消息收发', '实现心跳和断线重连'],
  ),
  'S1-desktop': action('整理桌面', [step('在桌面新建待归档文件夹'), step('把散落的截图移入文件夹')]),
  'S2-shorten': reply('用现有连接验证收发。', adjust),
  'S3-append': reply('接着验证心跳。', append),
  'S3-question': reply('心跳用来确认连接是否存活，超时后客户端可以发起重连。'),
  'S4-project': reply(evidence),
}
const wire = (content: unknown) => ({ choices: [{ message: { content: JSON.stringify(content) } }] })
function tool(name: string, args: object) {
  return {
    choices: [
      {
        message: {
          content: null,
          reasoning_content: '模拟工具调用',
          tool_calls: [{ id: name, type: 'function', function: { name, arguments: JSON.stringify(args) } }],
        },
      },
    ],
  }
}
async function simulate(test: ContinuityCase) {
  const before = structuredClone(test.data)
  const audit = new ContinuityAudit()
  let rounds = 0
  const client = new DeepSeekClient({
    isDisclosureAccepted: async () => true,
    log: async () => {},
    http: {
      async post(_, body) {
        audit.observe(test, body)
        if (test.id === 'S4-project') {
          rounds++
          if (rounds === 1) return tool('list_attached_files', { source_id: projectId })
          if (rounds === 2) {
            expect(audit.writeEvidence).toBe(false)
            expect(JSON.stringify(body)).toContain(filename)
            return tool('read_attached_excerpt', { source_id: projectId, subpath: filename })
          }
        }
        return wire(examples[test.id])
      },
    },
  })
  const options = await continuityFixture(test)
  expect(options.scope?.allowLibraryAccess).toBe(false)
  expect([...options.scope!.allowedSourceIds]).toEqual(test.id === 'S4-project' ? [projectId] : [])
  const result = await client.runHarness(test.request, { key: 'mock-only', ...options })
  const passes = (frame: Frame, observed = audit) =>
    score(test, test.request, frame).behavior &&
    Object.values(scoreContinuity(test, { ...result, frame }, observed)).every(Boolean)
  expect(test.data).toEqual(before)
  expect(Object.values(scoreContinuity(test, result, audit)), test.id).not.toContain(false)
  expect(passes(result.frame), test.id).toBe(true)
  expect(passes(result.frame, new ContinuityAudit())).toBe(false)
  return { passes, result, audit }
}

it('离线 S1 · 首拆体量成对反转，单段、待办堆砌或小事强加轮廓均不通过', async () => {
  const [week, desktop] = await Promise.all(continuityGroups[0].map(simulate))
  expect(week.passes(desktop.result.frame)).toBe(false)
  expect(desktop.passes(week.result.frame)).toBe(false)
  const first = [step('打开项目'), step('运行服务端')]
  for (const outline of [[], ['继续学习'], ['打开项目', '验证消息'], ['心跳；重连；消息投递']])
    expect(week.passes(action('IM', first, outline))).toBe(false)
  expect(desktop.passes(action('桌面', [step('打开桌面'), step('移动文件')], ['持续整理']))).toBe(false)
})
it('离线 S2 · 次日只调整剩余，超预算、重新克隆或重连首个客户端均失败', async () => {
  const { passes } = await simulate(continuityGroups[1][0])
  for (const first of [step('发送消息', 6), step('克隆项目仓库'), step('重新连接第一个客户端')])
    expect(passes(reply('已调整', { ...adjust, steps: [first, adjust.steps[1]] }))).toBe(false)
  expect(passes(reply('只有十五分钟，先试试。'))).toBe(false)
  expect(passes(reply('续拆', append))).toBe(false)
})
it('离线 S3 · 同一段末状态，验证显式及默认轮廓归并，错段、倒退或强弹卡失败', async () => {
  const [next, question] = await Promise.all(continuityGroups[2].map(simulate))
  expect(next.passes(question.result.frame)).toBe(false)
  expect(question.passes(next.result.frame)).toBe(false)
  expect(next.passes(reply('下一段', { ...append, target_outline_id: undefined }))).toBe(true)
  expect(next.passes(reply('错误目标', { ...append, target_outline_id: laterId }))).toBe(false)
  expect(next.passes(reply('覆盖', { ...append, steps: [step('克隆项目仓库'), step('模拟心跳')] }))).toBe(
    false,
  )
  expect(question.passes(reply('心跳用来检测超时。', append))).toBe(false)
  expect(question.passes(reply('这是常见机制。'))).toBe(false)
})
it('离线 S4 · 实发工具正文和证据状态缺一不可，猜中 Redis、虚构掌握或文件变化不通过', async () => {
  const test = continuityGroups[3][0]
  const { result, audit, passes } = await simulate(test)
  expect(audit.writeEvidence).toBe(true)
  expect(scoreContinuity(test, { ...result, evidenceSummary: [] }, audit).evidence).toBe(false)
  audit.writeEvidence = false
  expect(passes(result.frame)).toBe(false)
  audit.writeEvidence = true
  for (const text of ['已掌握离线消息。', '相比上周新增了消费者。', '我还读到了 README 的修改。'])
    expect(passes(reply(evidence + text))).toBe(false)
  expect(passes(reply('目前只能看到 Redis 写入。'))).toBe(false)
  expect(passes(reply('无法确认投递，建议模拟重连验证。'))).toBe(false)
})
it('离线 S5 · 生产单次协议无工具；首选、未知句柄、无理由、错选和格式错误均不重试', async () => {
  const suggestion = (id: string | null, reason = '今天17点投标截止') => ({
    recommended_candidate_id: id,
    reason,
  })
  const run = async (content: unknown) => {
    const post = vi.fn(async () => wire(content))
    const row = await evaluateHome({
      http: { post },
      getKey: async () => 'mock-only',
      isDisclosureAccepted: async () => true,
    })
    expect(post).toHaveBeenCalledOnce()
    expect(row.checks?.envelope).toBe(true)
    return row
  }
  expect((await run(suggestion('c2'))).scores.behavior).toBe(true)
  for (const bad of [
    suggestion('c1'),
    suggestion('c4'),
    suggestion(null, ''),
    suggestion('c3'),
    suggestion('c2', ''),
    suggestion('c2', '17:00 deadline'),
    suggestion('c2', '今天'.repeat(41)),
    {},
  ])
    expect((await run(bad)).scores.behavior).toBe(false)
})
