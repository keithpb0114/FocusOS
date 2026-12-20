import { expect, it } from 'vitest'
import { resolveStepBounds } from '../domain/entities'
import { validateFrame } from './frameValidator'
import { assemble } from './prompts'
import { consolidationCardSchema } from './schemas'

const card = (a: number, b: number) => ({
  type: 'action_card', title: '记录', steps: [
    { title: '打开笔记', est_minutes: a }, { title: '写下标题', est_minutes: b },
  ],
})

it('未指定节奏仍兼容旧帧；旧偏好映射与三预设约束一致', () => {
  expect(validateFrame(card(15, 60)).type).toBe('action_card')
  expect(resolveStepBounds().preset).toBe('pomodoro')
  expect(resolveStepBounds({ step_mode: 'ultra_light' }).preset).toBe('light')
  for (const [step_preset, suggestedMin, max, firstMax] of [
    ['light', 5, 15, 5], ['pomodoro', 15, 30, 10], ['deep', 30, 50, 15],
  ] as const) {
    const spec = assemble('action_card', false, 'standard', { step_mode: 'standard', step_preset, habits: [], resistance: {} })
    expect(spec.stepBounds).toMatchObject({ min: 2, suggestedMin, max, firstMax })
    expect(spec.prompt).toContain(`建议单步${suggestedMin}–${max}`)
    expect(validateFrame(card(firstMax, max), 'standard', spec).type).toBe('action_card')
    expect(() => validateFrame(card(firstMax + 1, max), 'standard', spec)).toThrow()
    expect(() => validateFrame(card(2, max + 1), 'standard', spec)).toThrow()
  }
})

it('自定义区间钳制，上限覆盖旧模式，只有首步允许低于下限，重评也校验', () => {
  const custom = (step_min_min: number, step_max_min: number) =>
    resolveStepBounds({ step_preset: 'custom', step_min_min, step_max_min })
  expect(custom(-3, 72)).toMatchObject({ subsequentMin: 2, max: 60, firstMax: 15 })
  expect(custom(20, 4)).toMatchObject({ subsequentMin: 4, max: 4, firstMax: 4 })
  expect(validateFrame(card(9, 12), 'ultra_light', { stepBounds: custom(9, 12) }).type).toBe('action_card')
  const context = { stepBounds: custom(25, 40) }
  expect(validateFrame(card(2, 25), 'standard', context).type).toBe('action_card')
  expect(custom(15, 40).firstMax).toBe(15)
  expect(context.stepBounds.firstMax).toBe(40)
  for (const type of ['action_card', 'replan_task_card']) {
    for (const first of [16, 40])
      expect(validateFrame({ ...card(first, 25), type }, 'standard', context).type).toBe(type)
    for (const input of [card(41, 25), card(2, 24), card(2, 41)])
      expect(() => validateFrame({ ...input, type }, 'standard', context)).toThrow()
  }
})

it('仅当节奏与预算区间相交时强制预算，仍严格检查单步范围', () => {
  const pomodoro = resolveStepBounds()
  const custom = resolveStepBounds({ step_preset: 'custom', step_min_min: 45, step_max_min: 50 })
  const check = (input: ReturnType<typeof card>, explicitBudgetMin: number, stepBounds = pomodoro) =>
    validateFrame(input, 'standard', { explicitBudgetMin, stepBounds })
  const full = card(10, 30)
  full.steps.push(...Array(4).fill(full.steps[1]))
  expect(check(full, 240).type).toBe('action_card')
  expect(check(card(2, 45), 30, custom).type).toBe('action_card')
  expect(() => check(card(2, 44), 30, custom)).toThrow(/第2步/)
  expect(() => check(card(10, 30), 90)).toThrow(/预算/)
  expect(() => check(full, 90)).toThrow(/预算/)
  expect(check({ ...card(3, 30), steps: [...card(3, 30).steps, full.steps[1]] }, 90).type).toBe('action_card')
  expect(() => check(card(10, 30), 228)).toThrow(/预算/)
  expect(check(card(10, 30), 229).type).toBe('action_card')
})

it('画像卡点与记忆提炼有明确数量和长度上限', () => {
  const base = { type: 'consolidation_card', summary: '归纳', has_changes: true }
  const note = { scope: 'reflection', topic: '写作', difficulty: '卡住', effective_strategy: '先记录' }
  const valid = (n: number, s = '卡点') => consolidationCardSchema.safeParse({
    ...base, profile_patch: { common_blockers: Array(n).fill(s) },
  }).success
  expect(valid(6)).toBe(true)
  expect(valid(7)).toBe(false)
  expect(valid(1, '字'.repeat(25))).toBe(false)
  expect(consolidationCardSchema.safeParse({ ...base, memory_ops: { remove_ids: [], upsert: Array(11).fill(note) } }).success).toBe(false)
})
