import { expect, it } from 'vitest'
import {
  beginW1,
  correctBelief,
  pickW1,
  requestW1,
  switchFlow,
  withMeta,
} from './w1Machine'
import { requestExpandStage, requestExpandTask } from './w2Machine'
import { requestThoughtChat } from './thoughtChat'
import { assembleCoach, assembleThoughtChat } from './prompts'
import { guideBodies } from './skills/guides'
import { COGNITIVE_TAGS } from '../domain/entities'

const prefs = { step_mode: 'standard' as const, resistance: {}, habits: [] }
const full = '粤语零基础，每周90分钟，8周后要独立主持站会'
it('长期目标诊断不按本地槽位拦截；交接、切换和更正不改变可选帧', () => {
  for (const s of [
    beginW1('long_term_goal', full),
    beginW1('long_term_goal', '粤语', 'standard', 'v2', '零基础，每周90分钟，8周'),
  ]) {
    const spec = requestW1(s)
    expect(spec.allowed).toEqual(['coach_turn', 'skeleton_card'])
    expect(spec.prompt).toContain('硬冲突优先用 coach_turn')
    expect(spec.prompt).toContain('缺至少两槽时必须先用 coach_turn')
    expect(spec.prompt).toContain('仅缺非关键一项')
    expect(JSON.parse(spec.context)).toMatchObject({ knownSlots: {}, beliefs: [] })
  }
  const s = beginW1('long_term_goal', full)
  for (const other of [
    beginW1('long_term_goal', '粤语', 'standard', 'v2', '香港上岗｜八周｜初学'),
    beginW1('long_term_goal', '粤语零基础，每周90分钟'),
    beginW1('long_term_goal', '粤语，每周能投入90分钟，周期8周'),
    switchFlow(beginW1('single_task', full), 'long_term_goal'),
    pickW1(beginW1('brain_dump', full), full, 'long_term_goal'),
    withMeta(s, { type: 'coach_turn', reply: '再看看' }),
    correctBelief(s, 'weekly_budget'),
    correctBelief(s, 'horizon', '12周'),
  ])
    expect(requestW1(other).allowed).toEqual(['coach_turn', 'skeleton_card'])
})
it('D1 已知材料直接排序，缺数据时只问关键缺口；锁定任务只预载一个领域', () => {
  const spec = requestW1(beginW1('single_task', '明早汇报，数据齐全，今晚只有半小时，帮我排顺序'))
  expect(spec.allowed).toEqual(['action_card', 'coach_turn'])
  expect(spec.prompt).toContain('首步接触已有材料')
  const unclear = requestW1(beginW1('single_task', '明早要汇报，今晚有半小时'))
  expect(unclear.allowed).toContain('coach_turn')
  expect(unclear.prompt).toContain('单问一个问题')
  expect(unclear.prompt).toContain('缺数据先取数')
  const task = assembleCoach('single_task', ['action_card'], 'standard', prefs, [], undefined, 'engineering')
  expect(task.preloadedGuideTopics).toContain('playbook_engineering')
  expect(task.prompt).toContain(guideBodies.playbook_engineering)
  expect(task.prompt).not.toContain(guideBodies.playbook_creation)
  const chat = assembleThoughtChat()
  for (const name of [
    'first_principles',
    ...Object.keys(guideBodies).filter((k) => k.startsWith('playbook_')),
  ])
    expect(chat.prompt).not.toContain(guideBodies[name])
  expect(COGNITIVE_TAGS).toHaveLength(6)
  for (const key of [
    'action_resistance',
    'motivational_interview',
    'gradual_start',
    'evaluation_anxiety',
    'choice_overload',
    'interruption_recovery',
  ])
    expect(guideBodies[key]).toContain('“')
})
it('P1 同名目标初始展开即区分时间、节奏、成果与进展，旧字段未知', () => {
  const base = {
    id: 'a',
    title: '粤语',
    status: 'active' as const,
    created_at: 42,
    background_summary: '工作',
  }
  const stage = { id: 's', goal_id: 'a', title: '站会', status: 'active' as const, sort_order: 0 }
  const old = JSON.parse(requestExpandStage(base, stage, [stage], prefs).context)
  expect(old.goal).toMatchObject({ weekly_budget_min: null, horizon: null, feasibility_note: null })
  expect(old.stage).toMatchObject({ timeframe: null, milestone: null, rhythm: null })
  for (const [budget, horizon] of [
    [90, '8周'],
    [600, '12周'],
  ] as const) {
    const goal = { ...base, weekly_budget_min: budget, horizon, feasibility_note: '留一周' }
    const selected = { ...stage, timeframe: horizon, milestone: '复述' + budget, rhythm: '每周' + budget }
    const task = {
      id: 't',
      title: '练习',
      goal_id: 'a',
      stage_id: 's',
      status: 'pending_split' as const,
      background_summary: '',
      is_today_focus: false,
    }
    const extra = {
      stages: [selected, { ...stage, goal_id: 'other' }, { ...stage, is_deleted: true }],
      completed_tasks: ['入门'],
      recent_completed_steps: [{ title: '听录音', completed_at: 100 }],
      effective_total_sec: 60,
    }
    for (const req of [
      requestExpandStage(goal, selected, extra.stages, prefs, [], extra),
      requestExpandTask(goal, selected, task, prefs, [], extra),
    ]) {
      const context = JSON.parse(req.context)
      expect(context.goal).toMatchObject({
        horizon,
        weekly_budget_min: budget,
        created_at: 42,
        feasibility_note: '留一周',
      })
      expect(context.stage).toMatchObject({
        timeframe: horizon,
        milestone: selected.milestone,
        rhythm: selected.rhythm,
        status: 'active',
      })
      expect(context.progress).toEqual([context.stage])
      expect(context).toMatchObject({
        completed_tasks: ['入门'],
        effective_total_sec: 60,
        recent_completed_steps: extra.recent_completed_steps,
      })
    }
  }
})
it('C1 独立意愿跨窗口生效，外发不带本地标识、版本、来源和时间', () => {
  const messages = Array.from({ length: 40 }, (_, i) => ({
    role: 'user' as const,
    id: `id-${i}`,
    created_at: i,
    content: i ? `话题${i}` : '先听我说',
  }))
  const { context } = requestThoughtChat(messages, prefs, [], {
    mode: 'listen',
    note: '不建议',
    source: 'user',
    revision: 3,
    updated_at: 9,
  })
  expect(JSON.parse(context).messages).toHaveLength(20)
  expect(JSON.parse(context).thread_stance).toEqual({ mode: 'listen', note: '不建议' })
  expect(context).not.toMatch(/id-|created_at|updated_at|source|revision|先听我说/)
})
