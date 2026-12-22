import { expect, it } from 'vitest'
import { validateFrame } from './frameValidator'
import {
  answerCoachW1,
  answerW1,
  beginW1,
  pickW1,
  refineW1,
  requestW1,
  requestExpandStage,
  requestExpandTask,
  requestW2,
  type Skeleton,
} from './index'

const skeleton: Skeleton = {
  type: 'skeleton_card',
  title: '论文',
  background_summary: '开题',
  stages: [{ title: '材料' }, { title: '初稿' }],
  recommended_stage_index: 1,
}
const prefs = { step_mode: 'ultra_light' as const, resistance: { 普通卡住: 4 }, habits: ['先写标题'] }
it('默认 v2：倾倒选定长期目标，诊断期允许追问或出图，第五轮收敛，明确确认后才能细化', () => {
  let flow = pickW1(beginW1('brain_dump', '论文和寄信', 'ultra_light'), '论文', 'long_term_goal')
  expect(flow.protocol).toBe('v2')
  expect(requestW1(flow, true).allowed).toEqual(['skeleton_card'])
  for (let i = 0; i < 5; i++) {
    expect(requestW1(flow).allowed).toEqual(['coach_turn', 'skeleton_card'])
    flow = answerCoachW1(flow, '已有材料', { current_level: '已有材料' })
  }
  expect(requestW1(flow).allowed).toEqual(['skeleton_card'])
  flow = refineW1(flow, skeleton)
  expect(requestW1(flow).allowed).toEqual(['goal_detail_card', 'coach_turn'])
  const spec = requestW1(answerCoachW1(flow, '三页'), true)
  expect(spec.allowed).toEqual(['goal_detail_card'])
  for (const word of ['论文和寄信', '已有材料', '初稿', '三页']) expect(spec.context).toContain(word)
})
it('显式 v1：倾倒选定长期目标，三问上限与骨架确认后的单问上限独立，可直接出卡', () => {
  let flow = pickW1(beginW1('brain_dump', '论文和寄信', 'ultra_light', 'v1'), '论文', 'long_term_goal')
  expect(requestW1(flow, true).allowed).toEqual(['skeleton_card'])
  for (let i = 0; i < 3; i++) {
    expect(requestW1(flow).allowed).toContain('question')
    flow = answerW1(flow, '基础？', '已有材料')
  }
  expect(requestW1(flow).allowed).toEqual(['skeleton_card'])
  flow = refineW1(flow, skeleton)
  expect(requestW1(flow).allowed).toEqual(['goal_detail_card', 'question'])
  expect(requestW1(flow, true).allowed).toEqual(['goal_detail_card'])
  const spec = requestW1(answerW1(flow, '篇幅？', '三页'))
  expect(spec.allowed).toEqual(['goal_detail_card'])
  for (const word of ['论文和寄信', '已有材料', '初稿', '三页']) expect(spec.context).toContain(word)
})
it('骨架索引、背景、首选任务唯一性及嵌套微步硬质检', () => {
  expect(validateFrame(skeleton)).toEqual(skeleton)
  const steps = [
    { title: '新建文档', est_minutes: 3 },
    { title: '写下标题', est_minutes: 5 },
  ]
  const card = { type: 'goal_detail_card', tasks: [{ title: '初稿', steps }, { title: '修订' }] }
  expect(validateFrame(card, 'ultra_light').type).toBe('goal_detail_card')
  expect(validateFrame(card).type).toBe('goal_detail_card')
  for (const invalid of [
    { ...skeleton, recommended_stage_index: 2 },
    { ...skeleton, background_summary: '字'.repeat(301) },
    { ...skeleton, stages: [{ title: '一' }], recommended_stage_index: 0 },
    { ...card, tasks: [card.tasks[0], card.tasks[0]] },
    { ...card, tasks: [card.tasks[1], card.tasks[1]] },
    ...['研究材料', '写下你必须努力', '写下加密存储'].map((title) => ({
      ...card,
      tasks: [{ title: '写作', steps: [steps[0], { title, est_minutes: 5 }] }, card.tasks[1]],
    })),
  ])
    expect(() => validateFrame(invalid, 'ultra_light')).toThrow()
})
it('W1、W2、局部展开都注入偏好，展开带进度和目标背景', () => {
  const goal = {
    id: 'g',
    title: '目标',
    background_summary: '目标背景',
    created_at: 1,
    status: 'active' as const,
  }
  const stage = { id: 's', title: '准备', goal_id: 'g', status: 'unexpanded' as const, sort_order: 0 }
  const task = {
    id: 't',
    title: '写作',
    goal_id: 'g',
    stage_id: 's',
    status: 'pending_split' as const,
    is_today_focus: false,
    background_summary: '任务背景',
  }
  const step = {
    id: 'm',
    title: '新建文档',
    task_id: 't',
    sort_order: 0,
    is_deleted: false,
    status: 'todo' as const,
    stuck_count: 0,
    est_minutes: 3,
  }
  const stageSpec = requestExpandStage(goal, stage, [stage], prefs)
  const taskSpec = requestExpandTask(goal, stage, task, prefs)
  expect(stageSpec.context).toContain('unexpanded')
  expect(taskSpec.context).toContain('任务背景')
  for (const spec of [
    stageSpec,
    taskSpec,
    requestW2(task, step, '', prefs, goal)!,
    requestW1(beginW1('long_term_goal', '目标背景', 'ultra_light'), false, prefs),
  ]) {
    expect(spec.context).toContain('目标背景')
    for (const word of ['ultra_light', '普通卡住', '先写标题']) expect(spec.prompt).toContain(word)
  }
})
