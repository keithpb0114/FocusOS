import { describe, it, expect, vi } from 'vitest'
import { validateFrame } from './frameValidator'
import { DeepSeekClient, answerW1, beginW1, pickW1, requestW1, requestW2, reasons } from './index'

const action = {
  type: 'action_card',
  title: '写报告',
  steps: [
    { title: '打开文档', est_minutes: 5 },
    { title: '写下标题', est_minutes: 10 },
  ],
}
const card = (minutes: number, type = 'action_card', title = '新建文档') => ({
  ...action,
  type,
  steps: [0, 1].map(() => ({ title, est_minutes: minutes })),
})
const question = { type: 'question', question: '手上有材料吗？', options: ['有', '还没有'] }
describe('确定性帧契约', () => {
  it('限制单问长度、选项、语气和隐私承诺', () => {
    expect(validateFrame(question)).toEqual(question)
    for (const reply of ['实现本地数据加密存储模块', '评估安全加密方案', '怕别人说我不努力'])
      expect(validateFrame({ type: 'thought_reply', reply })).toMatchObject({ reply })
    for (const q of [
      '字'.repeat(81),
      '有材料吗？时间呢？',
      '想写什么，计划多久？',
      '你必须努力',
      '会加密存储',
      '你不努力',
      '你根本不努力，怪不得总是失败',
      '你太不努力',
      '我会用加密存储技术保护你的隐私',
      '请放心，安全加密方案保护你的隐私',
      '你的数据已采用加密存储技术',
      '我会为你安全加密保存',
    ])
      expect(() => validateFrame({ ...question, question: q })).toThrow()
    for (const options of [['有'], ['有', '无', '三', '四', '五'], ['字'.repeat(21), '无']])
      expect(() => validateFrame({ ...question, options })).toThrow()
  })
  it('限制步数、时长与具体动词', () => {
    expect(validateFrame(action).type).toBe('action_card')
    expect(validateFrame(card(3), 'ultra_light').type).toBe('action_card')
    for (const n of [1, 16, 61]) expect(() => validateFrame(card(n))).toThrow()
    for (const n of [2, 5]) expect(validateFrame(card(n, 'split_card')).type).toBe('split_card')
    for (const n of [1, 6]) expect(() => validateFrame(card(n, 'split_card'))).toThrow()
    expect(() =>
      validateFrame({ ...card(3, 'split_card'), steps: [...action.steps, ...action.steps] }),
    ).toThrow()
    for (const verb of '推进 研究 处理 完善 准备 思考 优化 搞定 了解 学习 随意'.split(' '))
      expect(() => validateFrame(card(5, 'action_card', verb + '报告'))).toThrow(/物理动词/)
  })
  it('v1 兼容：过滤虚词，限制倾倒和单任务问数，携带上下文', () => {
    expect(validateFrame({ type: 'brain_dump_pick', items: ['随便', '没有了。', '寄信'] })).toEqual({
      type: 'brain_dump_pick',
      items: ['寄信'],
    })
    const dump = answerW1(beginW1('brain_dump', '信和书', 'standard', 'v1'), '还有吗', '没有了')
    expect(requestW1(dump).allowed).toEqual(['brain_dump_pick'])
    const task = pickW1(dump, '寄信')
    expect(requestW1(task).context).toContain('信和书')
    expect(requestW1(task, true).allowed).toEqual(['action_card'])
    expect(requestW1(answerW1(answerW1(task, 'a', 'b'), 'c', 'd')).allowed).toEqual(['action_card'])
  })
  it('任何一次卡住均可空原因拆细或自然说明', () => {
    const task = {
      id: 't',
      goal_id: null,
      stage_id: null,
      title: '文档',
      background_summary: '背景',
      status: 'active' as const,
      is_today_focus: true,
    }
    const step = {
      id: 'a',
      title: '写下标题',
      est_minutes: 5,
      task_id: 't',
      stuck_count: 0,
      status: 'todo' as const,
      sort_order: 0,
      is_deleted: false,
    }
    expect(requestW2(task, step)?.allowed).toEqual(['split_card'])
    step.stuck_count++
    expect(requestW2(task, step).allowed).toEqual(['split_card'])
    expect(reasons).toHaveLength(4)
    expect(requestW2(task, step, reasons[0])?.context).toContain(reasons[0])
  })
})
const response = (content: string) => ({ choices: [{ message: { content } }] })
const spec = requestW1(beginW1('single_task', '写报告'))
function setup() {
  const post = vi.fn().mockResolvedValue(response('bad'))
  const log = vi.fn().mockResolvedValue(undefined)
  const guard = vi.fn().mockResolvedValue(true)
  const client = new DeepSeekClient({ http: { post }, log, isDisclosureAccepted: guard })
  return { post, log, guard, run: () => client.run(spec, 'key') }
}
it('未同意零外发；首次失败后撤回不再外发', async () => {
  const { post, guard, run } = setup()
  guard.mockResolvedValueOnce(false)
  await expect(run()).rejects.toThrow(/披露/)
  expect(post).not.toHaveBeenCalled()
  guard.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
  await expect(run()).rejects.toThrow(/披露/)
  expect(post).toHaveBeenCalledTimes(1)
})
it('外发逐轮解包嵌套 JSON：首轮凭据零外发，模型返回凭据不再纠偏外发', async () => {
  const secret = JSON.stringify({ password: 'example-only' })
  const encodedKey = '{"pass\\u0077ord":"example-only"}'
  for (const text of [secret, encodedKey, JSON.stringify([secret]), JSON.stringify({ payload: JSON.stringify([encodedKey]) })]) {
    const post = vi.fn()
    const client = new DeepSeekClient({ http: { post }, isDisclosureAccepted: async () => true, log: vi.fn() })
    const request = requestW1(beginW1('single_task', text))
    await expect(client.run(request, 'key')).rejects.toThrow(/敏感凭据/)
    await expect(client.run({ ...spec, prompt: JSON.stringify([text]) }, 'key')).rejects.toThrow(/敏感凭据/)
    expect(post).not.toHaveBeenCalled()
  }
  const { post, guard, log, run } = setup()
  post.mockResolvedValueOnce(response(JSON.stringify({ type: 'invalid', nested: [encodedKey] })))
  await expect(run()).rejects.toThrow(/敏感凭据/)
  expect(guard).toHaveBeenCalledTimes(2)
  expect(post).toHaveBeenCalledOnce()
  expect(JSON.stringify(log.mock.calls)).not.toContain('example-only')
})
it('携带具体质检错误修复一次并分开记录开销', async () => {
  const { post, log, run } = setup()
  post
    .mockResolvedValueOnce(response(JSON.stringify(card(1))))
    .mockResolvedValueOnce(response(JSON.stringify(action)))
  expect((await run()).type).toBe('action_card')
  expect(post.mock.calls[1][1].messages.at(-1).content).toContain('分钟')
  expect(log).toHaveBeenCalledTimes(2)
  expect(log.mock.calls[1][0]).toMatchObject({
    attempt: 2,
    local_ms: expect.any(Number),
    api_ms: expect.any(Number),
    result: '通过',
  })
})
it('两次解析失败即停止；HTTP 故障不触发格式重试', async () => {
  const { post, run } = setup()
  await expect(run()).rejects.toThrow(/JSON/)
  expect(post).toHaveBeenCalledTimes(2)
  post.mockRejectedValueOnce(new Error('offline'))
  await expect(run()).rejects.toThrow('offline')
  expect(post).toHaveBeenCalledTimes(3)
})
