import { expect, it } from 'vitest'
import { validateFrame } from './frameValidator'
import { replaceBeliefs } from './schemas'
import { assembleCoach, assembleThoughtChat, assembleReplan } from './prompts'

const react_step = { observation: '看到材料', thought: '先从入口验证', action_label: '试跑' }
const stage = { title: '第一周', timeframe: '周三', milestone: '样稿', rhythm: '每天一行' }
const steps = [
  { title: '打开报告', est_minutes: 2 },
  { title: '抄写摘要', est_minutes: 60 },
]
const map = {
  kind: 'thought_map',
  title: '想法',
  center: '今天',
  branches: [
    { kind: 'worry', label: '截止日' },
    { kind: 'outlet', label: '问同事' },
  ],
}
const meter = {
  kind: 'resistance_meter',
  title: '先试试',
  level: 8,
  blocker_name: '空白',
  reframe: '不用交稿',
  tiny_options: steps.map((s) => ({ ...s, est_minutes: 3 })),
}
it('新思绪积木仅限聊天单轮一个，嵌套长度、分钟及分类校验', () => {
  for (const widget of [map, meter]) {
    const frame = { type: 'thought_reply', reply: '慢慢来', react_step, widgets: [widget] }
    expect(validateFrame(frame)).toEqual(frame)
    expect(() => validateFrame({ ...frame, type: 'coach_turn' })).toThrow()
    expect(() => validateFrame({ ...frame, widgets: [widget, widget] })).toThrow()
  }
  for (const widget of [
    { ...map, branches: map.branches.slice(1) },
    { ...map, branches: [...map.branches, { kind: 'script', label: '新' }] },
    { ...meter, tiny_options: steps },
    { ...meter, level: 11 },
    { ...meter, tiny_options: [] },
  ])
    expect(() => validateFrame({ type: 'thought_reply', reply: '一起来', widgets: [widget] })).toThrow()
  expect(assembleThoughtChat().prompt).toContain('resistance_meter')
  expect(assembleCoach('single_task', ['coach_turn'], 'standard').prompt).not.toContain('thought_map')
})
it('黑板过滤占位事实、去重全量替换，用户更正优先，积木优先于重复按钮', () => {
  const belief = { key: 'current_level', label: '程度', value: '入门' }
  const f = validateFrame({
    type: 'coach_turn',
    reply: '我了解了',
    react_step,
    widgets: [
      { kind: 'chip_matrix', title: '选项', groups: [{ id: 'g', label: '时段', options: ['上午', '晚上'] }] },
    ],
    quick_replies: ['上午'],
    beliefs: [
      belief,
      { ...belief, value: '能独立跑通' },
      { key: 'budget', label: '时间', value: '暂无法确认' },
    ],
    known_facts: ['未说明偏好', '已经开始'],
    analysis: { essence: '起步', filled_slots: { horizon: '不确定多久', weekly_budget: '未知' } },
  })
  expect(f).not.toHaveProperty('quick_replies')
  expect(f).toMatchObject({
    beliefs: [{ ...belief, value: '能独立跑通' }],
    known_facts: ['已经开始'],
    analysis: { filled_slots: {} },
  })
  expect(
    replaceBeliefs(
      [
        { ...belief, key: 'old' },
        { ...belief, source: 'user' },
      ],
      [{ ...belief, value: '初次' }],
    ),
  ).toEqual({
    beliefs: [{ ...belief, source: 'user' }],
    knownFacts: ['程度：入门'],
  })
})
it('重评区分调整与保持，保持须理由，无需替换数组；周预算不越界', () => {
  for (const type of ['replan_task_card', 'replan_skeleton_card']) {
    const adjust = type === 'replan_task_card' ? { steps } : { stages: [stage], weekly_budget_min: 10080 }
    expect(validateFrame({ type, react_step, ...adjust })).toMatchObject({
      recommendation: 'adjust',
      react_step,
    })
    expect(validateFrame({ type, recommendation: 'keep_current', keep_reason: '原路线适合' })).toMatchObject({
      recommendation: 'keep_current',
    })
    for (const payload of [
      {},
      { recommendation: 'keep_current' },
      { recommendation: 'keep_current', keep_reason: ' ' },
      { recommendation: 'adjust', keep_reason: '不调整' },
    ]) {
      expect(() => validateFrame({ type, ...payload })).toThrow()
    }
    expect(assembleReplan(type === 'replan_task_card' ? 'task' : 'goal').prompt).toContain('keep_current')
  }
  const skeleton = {
    type: 'skeleton_card',
    title: '目标',
    background_summary: '',
    stages: [stage, stage],
    recommended_stage_index: 0,
  }
  expect(validateFrame({ ...skeleton, weekly_budget_min: 1 })).toMatchObject({ weekly_budget_min: 1 })
  for (const weekly_budget_min of [0, 10081, 10.5])
    expect(() => validateFrame({ ...skeleton, weekly_budget_min })).toThrow()
  for (const invalid of [
    steps.slice(1),
    steps.map((s) => ({ ...s, est_minutes: 61 })),
    Array(7).fill(steps[0]),
  ])
    expect(() => validateFrame({ type: 'replan_task_card', steps: invalid })).toThrow()
})
