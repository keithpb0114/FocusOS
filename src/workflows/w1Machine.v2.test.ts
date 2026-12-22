import { expect, it } from 'vitest'
import type { ThoughtMessage } from '../domain/entities'
import { ALL_GOAL_SLOTS } from '../domain/widgets'
import {
  answerCoachW1, beginW1, discussSkeletonW1, pickW1, refineW1, requestThoughtChat,
  requestW1, switchFlow, withMeta, type Skeleton, type W1,
} from './index'

const skeleton: Skeleton = {
  type: 'skeleton_card', title: '粤语', background_summary: '上岗', horizon: '八周',
  recommended_stage_index: 0, stages: [{ title: '听力', rhythm: '每天一小时' }, { title: '对练' }],
}
const start = () => beginW1('long_term_goal', '粤语', 'standard', 'v2', '入职交接')
const allowed = (flow: W1, skip = false) => requestW1(flow, skip).allowed

it('逐一覆盖五槽，0–4 轮由模型选择澄清或出图，跳过或第5轮强制出图', () => {
  expect(beginW1('long_term_goal', '默认协议').protocol).toBe('v2')
  expect(beginW1('long_term_goal', '旧协议', 'standard', 'v1').protocol).toBe('v1')
  let s = start()
  for (const missing of ALL_GOAL_SLOTS) {
    const keys = ALL_GOAL_SLOTS.filter((key) => key !== missing)
    const three = Object.fromEntries(keys.slice(0, 3).map((key) => [key, '已确认']))
    const partial = withMeta(s, {
      type: 'coach_turn', reply: '看看场景', can_generate_plan: true,
      analysis: { essence: '上岗', filled_slots: three },
    })
    expect(partial.knownSlots).toEqual(three)
    expect(allowed(partial)).toEqual(['coach_turn', 'skeleton_card'])
    const four = answerCoachW1(partial, '确认', { [keys[3]]: '第四项' })
    expect(allowed(four)).toEqual(['coach_turn', 'skeleton_card'])
    expect(allowed(answerCoachW1(four, '确认', { [missing]: '第五项' }))).toEqual(['coach_turn', 'skeleton_card'])
  }
  for (let i = 0; i < 5; i++) {
    expect(s.diagnosisTurns).toBe(i)
    expect(allowed(s)).toEqual(['coach_turn', 'skeleton_card'])
    expect(allowed(s, true)).toEqual(['skeleton_card'])
    s = answerCoachW1(s, '还不确定')
  }
  expect(s.diagnosisTurns).toBe(5)
  expect(allowed(s)).toEqual(['skeleton_card'])
})

it('槽位、结构化取舍、交接上下文和事实胶囊随请求传递；对话有界且切换清空诊断', () => {
  let s = withMeta(start(), {
    type: 'coach_turn', reply: '最近一次呢？', known_facts: ['八周', '初学'],
    analysis: { essence: '入职', known_facts: ['八周'], filled_slots: { horizon: '八周' } },
  })
  const payload = { domain_scene: ['站会', '交接'], weekly_budget: 7, route: '先保日期', horizon: '六周' }
  s = answerCoachW1(s, '改成六周', payload)
  expect(s.knownSlots).toEqual({ domain_scene: '["站会","交接"]', weekly_budget: '7', horizon: '六周' })
  expect(s.transcript.slice(-2)).toEqual([
    { role: 'assistant', text: '最近一次呢？' }, { role: 'user', text: '改成六周' },
  ])
  expect(s.knownFacts).toEqual(['八周', '初学'])
  const ctx = JSON.parse(requestW1(s).context)
  expect(ctx).toMatchObject({ handoffSource: '入职交接', knownSlots: s.knownSlots, transcript: s.transcript })
  expect(JSON.parse(ctx.history.at(-1)).structuredPayload).toEqual(payload)
  for (let i = 0; i < 15; i++) s = withMeta(s, { type: 'coach_turn', reply: String(i), known_facts: [String(i)] })
  expect(s.transcript).toHaveLength(12)
  expect(s.transcript[0].text).toBe('3')
  expect(s.knownFacts).toHaveLength(8)
  expect(s.knownFacts.at(-1)).toBe('14')
  s = discussSkeletonW1({ ...s, refineHistory: ['旧意见'] }, skeleton, '再改')
  for (const next of [switchFlow(s, 'single_task'), pickW1(s, '试讲')]) {
    expect(next).toMatchObject({
      stage: 'diagnosing', protocol: 'v2', diagnosisTurns: 0, knownSlots: {}, knownFacts: [],
      skeletonHistory: [], refineHistory: [],
    })
    expect(next.pendingSkeleton).toBeUndefined()
    expect(next.skeleton).toBeUndefined()
  }
})

it('路线图讨论只允许一次取舍，用户答复必回骨架；显式确认才细化', () => {
  const edited = structuredClone(skeleton)
  let s = withMeta(start(), skeleton)
  for (const msg of ['一', '二', '三', '四']) s = discussSkeletonW1(s, edited, msg)
  edited.stages[0].title = '外部改动'
  expect(s.skeletonHistory).toEqual(['二', '三', '四'])
  expect(s.pendingSkeleton).toEqual(skeleton)
  expect(allowed(s)).toEqual(['skeleton_card', 'coach_turn'])
  s = withMeta(s, { type: 'coach_turn', reply: '日期和范围想保哪个？' })
  expect(s.stage).toBe('discussing_skeleton')
  s = answerCoachW1(s, '保日期', { route: 'deadline' })
  expect(allowed(s)).toEqual(['skeleton_card'])
  expect(JSON.parse(requestW1(s).context).pendingSkeleton).toEqual(skeleton)
  s = withMeta(s, { ...skeleton, title: '新版' })
  expect(s.pendingSkeleton).toBeUndefined()
  expect(allowed(s)).not.toContain('goal_detail_card')
  s = refineW1({ ...s, refineHistory: ['旧意见'] }, edited)
  expect(s).toMatchObject({ stage: 'detailing', refineHistory: [], skeletonHistory: [], skeleton: edited })
  expect(s.pendingSkeleton).toBeUndefined()
  expect(allowed(s)).toEqual(['goal_detail_card', 'coach_turn'])
  expect(allowed(s, true)).toEqual(['goal_detail_card'])
  s = answerCoachW1(s, '口语优先')
  expect(allowed(s)).toEqual(['goal_detail_card', 'coach_turn'])
  expect(allowed(answerCoachW1(s, '先练站会'))).toEqual(['goal_detail_card'])
})

it('单任务最多三次诊断，显式跳过优先，旧式问题也进入对话', () => {
  let s = beginW1('single_task', '写稿', 'standard', 'v2')
  expect(allowed(s, true)).toEqual(['action_card'])
  for (let i = 0; i < 3; i++) {
    expect(allowed(s)).toEqual(['action_card', 'coach_turn'])
    s = answerCoachW1(s, '可以投入90分钟')
  }
  expect(allowed(s)).toEqual(['action_card'])
  expect(requestW1(s).explicitBudgetMin).toBe(90)
  expect(withMeta(s, { type: 'question', question: '写给谁？', options: ['甲', '乙'] }).transcript.at(-1))
    .toEqual({ role: 'assistant', text: '写给谁？' })
})

it('CHAT 仅取最近20条，不传本地 ID 和时间；递归检查嵌套交接背景', () => {
  const messages: ThoughtMessage[] = Array.from({ length: 24 }, (_, i) => ({
    id: 'local-' + i, role: 'user', content: String(i), created_at: 1,
  }))
  const request = () => requestThoughtChat(messages, { step_mode: 'standard', resistance: {}, habits: [] }, [])
  const spec = request()
  expect(spec).toMatchObject({ workflow: 'CHAT', allowed: ['thought_reply'] })
  const recent = JSON.parse(spec.context).messages
  expect(recent).toHaveLength(20)
  expect(recent[0]).toEqual({ role: 'user', content: '4' })
  messages[23].handoff_proposal = {
    target_mode: 'single_task', title: '稿', reason: '收敛', summary: '提纲', carried_context: '密码：禁止外发',
  }
  expect(request).toThrow(/敏感凭据/)
})
