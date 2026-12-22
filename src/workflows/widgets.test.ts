import { expect, it, vi } from 'vitest'
import { ALL_GOAL_SLOTS } from '../domain/widgets'
import type { DebugLogEntry, ExecutionPreferences } from '../domain/entities'
import { DeepSeekClient } from './deepseekClient'
import { validateFrame } from './frameValidator'
import { assemble, assembleCoach, assembleThoughtChat } from './prompts'
import { handoffProposalSchema, interactiveWidgetSchema } from './widgets'
import type { RequestSpec } from './schemas'

const group = { id: 'current_level', label: '起点', options: ['初学', '日常交流'] }
const chips = { kind: 'chip_matrix', title: '场景', groups: [group] }
const slider = { id: 'weekly_budget', label: '周投入', min: 0, max: 7, step: 0.5, default_value: 1, unit: '小时' }
const sliders = { kind: 'slider_group', title: '时间', sliders: [slider] }
const option = { id: 'a', title: '先保入职', summary: '缩范围', commitment: '每天一小时', outcome: '能报进度' }
const cards = { kind: 'tradeoff_cards', title: '取舍', options: [option, { ...option, id: 'b' }] }
const day = { label: '工作日', focus: '复述交接', duration: '30分钟' }
const week = { kind: 'weekly_rhythm', title: '首周', days: [day, { ...day, label: '周末' }] }
const proposal = { target_mode: 'long_term_goal', title: '粤语', summary: '上岗', carried_context: '两个月', reason: '需持续练习' }
const analysis = { essence: '上岗', filled_slots: { horizon: '两个月' }, time_math: '60天 × 1小时' }
const coach = { type: 'coach_turn', reply: '哪种场景最常见？', analysis }
const chat = { type: 'thought_reply', reply: '我们先聊聊。', handoff_proposal: proposal }
const skeleton = {
  type: 'skeleton_card', title: '上岗', background_summary: '香港', horizon: '两个月',
  feasibility_note: '约60小时', recommended_stage_index: 0, analysis, weekly_rhythm: week,
  stages: [{ title: '交接', timeframe: '第一周', milestone: '听懂日期', rhythm: '每天练习' }, { title: '复述' }],
}

it('积木校验组内唯一性、数量、滑块区间和步长', () => {
  for (const w of [chips, sliders, cards, week]) expect(interactiveWidgetSchema.parse(w)).toEqual(w)
  for (const w of [
    { ...chips, groups: [group, { ...group, id: ' current_level ' }] },
    { ...chips, groups: [{ ...group, options: ['单一'] }] },
    { ...sliders, sliders: [slider, slider] }, { ...cards, options: [option, option] },
    { ...week, days: [day] }, { ...week, days: Array(8).fill(day) },
    { ...cards, options: [option, { ...option, id: 'b', risk: '长'.repeat(61) }] },
    ...[{ min: 7 }, { min: 8 }, { step: 0 }, { step: -1 }, { default_value: -1 }, { default_value: 8 }]
      .map((patch) => ({ ...sliders, sliders: [{ ...slider, ...patch }] })),
  ]) expect(interactiveWidgetSchema.safeParse(w).success).toBe(false)
  for (const default_value of [0, 7])
    expect(interactiveWidgetSchema.safeParse({ ...sliders, sliders: [{ ...slider, default_value }] }).success).toBe(true)
  for (const patch of [{ target_mode: 'brain_dump' }, { carried_context: '长'.repeat(601) }, { reason: '' }])
    expect(handoffProposalSchema.safeParse({ ...proposal, ...patch }).success).toBe(false)
})

it('新帧不走步骤分支，限制积木子集、槽位与所有嵌套文案', () => {
  for (const f of [coach, chat, skeleton, { ...coach, widgets: [sliders] }, { ...chat, widgets: [cards] }])
    expect(validateFrame(f)).toEqual(f)
  for (const f of [
    { ...coach, widgets: [week] }, { ...coach, widgets: [chips, sliders] },
    { ...chat, widgets: [sliders] }, { ...chat, widgets: [week] }, { ...chat, widgets: [chips, cards] },
    { ...skeleton, weekly_rhythm: chips }, { ...skeleton, horizon: '长'.repeat(41) },
    { ...chat, reply: '长'.repeat(401) }, { ...coach, known_facts: Array(7).fill('事实') },
    { ...coach, widgets: [{ ...chips, title: '你必须做' }] },
    { ...chat, handoff_proposal: { ...proposal, reason: '加密存储' } },
    { ...skeleton, analysis: { ...analysis, reality_check: '你怎么又' } },
  ]) expect(() => validateFrame(f)).toThrow()
})

it('单任务与聊天不要求目标槽位，过滤多余键和空值，展开仍带目标记忆', () => {
  const filled_slots = { other: '错误', horizon: '八周', current_level: ' ', domain_scene: null, success_bar: undefined }
  for (const frame of [coach, chat]) {
    expect(validateFrame({ ...frame, analysis: { ...analysis, filled_slots } })).toMatchObject({
      analysis: { filled_slots: { horizon: '八周' } },
    })
  }
  const memory = { id: 'm', scope: 'goal' as const, topic: '试讲经验', difficulty: '', effective_strategy: '先写',
    source_split_group_id: null, goal_id: 'g', cognitive_tag: null, use_count: 1, created_at: 1, updated_at: 1 }
  const { prompt } = assemble('action_card', false, 'standard', undefined, [memory], 'g')
  expect(prompt).toContain('眼前的事')
  expect(prompt).toContain('试讲经验')
  expect(prompt).toContain('scope:"goal"')
  for (const text of [prompt, assembleThoughtChat().prompt, assembleCoach('single_task', ['coach_turn'], 'standard').prompt])
    expect(text).not.toContain('filled_slots')
  expect(assemble('skeleton_card', false, 'standard').prompt).toContain(ALL_GOAL_SLOTS.join('、'))
})

it('三模式按需组装静态前缀，动态偏好和记忆在尾部，旧版不切换协议', () => {
  const prefs: ExecutionPreferences = { step_mode: 'standard', habits: ['习惯甲'], resistance: {} }
  const memory = { id: 'm', scope: 'coping' as const, topic: '经验甲', difficulty: '', effective_strategy: '先写',
    source_split_group_id: null, goal_id: null, cognitive_tag: null, use_count: 1, created_at: 1, updated_at: 1 }
  const variants = (personal: boolean) => {
    const p = personal ? prefs : undefined
    const m = personal ? [memory] : []
    return [
      assembleCoach('long_term_goal', ['coach_turn', 'skeleton_card'], 'standard', p, m),
      assembleCoach('single_task', ['action_card', 'coach_turn'], 'standard', p, m),
      assembleThoughtChat(p, m),
      ...(['skeleton_card', 'action_card', 'brain_dump_pick'] as const).map((type) => assemble(type, true, 'standard', p, m)),
    ]
  }
  const plain = variants(false)
  variants(true).forEach(({ prompt, hits }, i) => {
    const length = prompt.match(/\p{Script=Han}/gu)!.length
    expect(prompt).toContain('consult_cognitive_guide')
    expect(prompt).not.toContain('【教练的四步诊断】')
    expect(length).toBeLessThanOrEqual(4500)
    expect(prompt.split('历史记忆和执行偏好')[0]).toBe(plain[i].prompt.split('历史记忆和执行偏好')[0])
    expect(prompt.indexOf('习惯甲')).toBeGreaterThan(prompt.length - 200)
    expect(prompt).toContain('经验甲')
    expect(hits).toBe(1)
    expect(prompt).not.toContain('2 个月从粤语初学者到香港专业工作')
    if (i >= 3) expect(prompt).not.toMatch(/coach_turn|thought_reply/)
  })
  for (const slot of ALL_GOAL_SLOTS) expect(plain[0].prompt).toContain(slot)
  expect(plain[0].prompt).toContain('weekly_rhythm')
  expect(plain[2].prompt).toContain('handoff_proposal')
})

it('CHAT 每次外发前验证同意与凭据，日志只保留统计信息', async () => {
  const logs: DebugLogEntry[] = []
  const post = vi.fn()
  const consent = vi.fn(async () => true)
  const client = new DeepSeekClient({ http: { post }, isDisclosureAccepted: consent, log: async (entry) => { logs.push(entry) } })
  const spec: RequestSpec = {
    workflow: 'CHAT', ...assembleThoughtChat(), context: '我担心入职', mode: 'standard', allowed: ['thought_reply'],
  }
  const response = (frame: unknown) => ({ choices: [{ message: { content: JSON.stringify(frame) } }] })
  consent.mockResolvedValueOnce(false)
  await expect(client.run(spec, 'key')).rejects.toThrow(/披露/)
  await expect(client.run({ ...spec, context: JSON.stringify({ messages: [{ content: 'sk-unsafe' }] }) }, 'key')).rejects.toThrow(/敏感/)
  expect(post).not.toHaveBeenCalled()
  post.mockResolvedValueOnce(response({ ...chat, analysis }))
  await client.run(spec, 'key')
  expect(logs[0].workflow).toBe('CHAT')
  expect(JSON.parse(logs[0].trace!)).toMatchObject({ node:'thought_reply', tool_calls:0 })
  expect(logs[0].trace).not.toMatch(/analysis|上岗|filled_slots/)
  for (const extra of [
    { analysis: { ...analysis, filled_slots: { current_level: 'sk-unsafe' } } },
    { meta: { fp_lens: { essence: '密码：unsafe' } } }, { analysis: { essence: 'literal-key' } },
  ]) {
    post.mockResolvedValueOnce(response({ ...chat, ...extra }))
    await client.run(spec, 'literal-key')
    expect(logs.at(-1)?.trace).not.toMatch(/analysis|sk-unsafe|literal-key|密码/)
  }
  consent.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
  post.mockResolvedValueOnce(response({}))
  await expect(client.run(spec, 'key')).rejects.toThrow(/披露/)
  expect(post).toHaveBeenCalledTimes(5)
})
