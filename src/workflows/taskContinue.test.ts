import { describe, expect, it, vi } from 'vitest'
import { resolveStepBounds, type DataState, type Task } from '../domain/entities'
import { validateFrame } from './frameValidator'
import { requestTaskContinue } from './taskContinue'
import { requestHomeTriage } from './homeTriage'
import { selectHomeCandidates } from '../domain/taskContinuity'

const steps = [
  { title: '打开工程', est_minutes: 3 },
  { title: '运行示例', est_minutes: 12 },
]
const summary = '从示例开始'
const outline = [{ title: '验证消息', status: 'planned' }]
const task: Task = {
  id: 'private-id',
  goal_id: null,
  stage_id: null,
  status: 'active',
  title: '工程',
  background_summary: '不传给轻梳理',
  is_today_focus: true,
  goal_note: '查看 C:\\Users\\Alice\\file',
  last_engaged_at: 0,
  task_messages: Array.from({ length: 10 }, (_, i) => ({
    id: `private-msg-${i}`,
    role: i % 2 ? 'assistant' : 'user',
    content: '内容' + i,
    created_at: 123456789,
  })),
}
const data = {
  tasks: [task, { ...task, id: 'private-other', title: '另一件' }],
  micro_steps: [],
  step_sessions: [],
  material_library: [],
  execution_preferences: { step_mode: 'standard' },
} as unknown as DataState
const reply = (proposal: unknown) => ({
  type: 'task_continue_reply',
  reply: '好的',
  suggestions: [],
  proposal,
})

describe('TASK_CONTINUE', () => {
  it('严格判别、嵌套步数/整数分钟/用户节奏、先查凭据，禁止伪造字段', () => {
    const bounds = resolveStepBounds({ step_preset: 'custom', step_min_min: 10, step_max_min: 20 })
    const parse = (p: unknown) => validateFrame(reply(p), 'standard', { stepBounds: bounds })
    for (const p of [
      null,
      { kind: 'finish_task', summary },
      { kind: 'update_outline', summary, outline },
      { kind: 'append_segment', summary, steps },
      { kind: 'adjust_remaining', summary, steps, outline },
    ])
      expect(parse(p).type).toBe('task_continue_reply')
    for (const p of [
      { kind: 'finish_task', summary, steps },
      { kind: 'finish_task', summary, outline },
      { kind: 'update_outline', summary, outline, steps },
      { kind: 'update_outline', summary, outline: [] },
      { kind: 'append_segment', steps },
      { kind: 'adjust_remaining', summary, steps: [steps[0]] },
      ...[1, 2.5, 9, 21, 61].map((est_minutes) => ({
        kind: 'append_segment',
        summary,
        steps: [steps[0], { title: '写字', est_minutes }],
      })),
    ])
      expect(() => parse(p)).toThrow()
    expect(() => validateFrame({ ...reply(null), extra: { password: 'abcd' } })).toThrow(/敏感凭据/)
    expect(() =>
      validateFrame({ type: 'action_card', title: '小事', steps, outline: Array(9).fill({ title: '多余' }) }),
    ).toThrow()
  })
  it('仅发白名单、最近四轮去掉消息 ID 时间戳、按任务计算中断', () => {
    const spec = requestTaskContinue(data, task, '现在只有15分钟', 3 * 86400_000)
    expect(spec.context).toContain('"idle_days":3')
    expect(spec.context).not.toMatch(/private-|123456789|内容0|内容1|Alice/)
    expect(spec.context).toContain('内容2')
    expect(() => requestTaskContinue(data, { ...task, status: 'pending_split' }, '开始')).toThrow()
    expect(() => requestTaskContinue(data, task, 'a'.repeat(700) + ' password=abc')).toThrow(/敏感凭据/)
  })
})
const candidates = selectHomeCandidates(data, '', 0).activeCandidates
const response = (id: string | null, reason = '更适合') => ({
  choices: [{ message: { content: JSON.stringify({ recommended_candidate_id: id, reason }) } }],
})
const options = (post: (key: string, body: unknown, signal?: AbortSignal) => Promise<unknown>) => ({
  http: { post },
  getKey: async () => 'test',
  isDisclosureAccepted: async () => true,
})
it('HOME_TRIAGE 不携工具、正文、真实 ID、路径或记忆；未知/当前句柄、超长理由、坏格式无修复', async () => {
  const post = vi.fn().mockResolvedValueOnce(response('c2'))
  const run = () => requestHomeTriage(candidates, 5, options(post), new AbortController().signal, () => true)
  expect(await run()).toEqual({ taskId: 'private-other', reason: '更适合' })
  const body = post.mock.calls[0][1]
  expect(JSON.stringify(body)).not.toMatch(/private-|不传给轻梳理|Alice|内容|tools/)
  expect(JSON.parse(body.messages[1].content)).toMatchObject({
    current_primary_id: 'c1',
    today_effective_min: 5,
  })
  for (const bad of [response('c1'), response('c3'), response('c2', '长'.repeat(81)), {}]) {
    post.mockResolvedValueOnce(bad)
    await expect(run()).rejects.toThrow()
  }
  expect(post).toHaveBeenCalledTimes(5)
  const denied = { ...options(post), isDisclosureAccepted: async () => false }
  await expect(
    requestHomeTriage(candidates, 0, denied, new AbortController().signal, () => true),
  ).rejects.toThrow()
  expect(post).toHaveBeenCalledTimes(5)
})
it('25秒包含等凭据与不响应 abort 的 HTTP；超时后不得外发', async () => {
  vi.useFakeTimers()
  try {
    const post = vi.fn(() => new Promise(() => {}))
    let resolve!: (key: string) => void
    const wait = new Promise<string>((done) => {
      resolve = done
    })
    const run = (client: ReturnType<typeof options>) =>
      requestHomeTriage(candidates, 0, client, new AbortController().signal, () => true)
    const slow = expect(run({ ...options(post), getKey: () => wait })).rejects.toThrow(/超时/)
    await vi.advanceTimersByTimeAsync(25000)
    await slow
    resolve('test')
    await vi.advanceTimersByTimeAsync(1)
    expect(post).not.toHaveBeenCalled()
    const hung = expect(run(options(post))).rejects.toThrow(/超时/)
    await vi.advanceTimersByTimeAsync(25000)
    await hung
    expect(post).toHaveBeenCalledOnce()
  } finally {
    vi.useRealTimers()
  }
})
