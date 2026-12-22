import { expect, it } from 'vitest'
import { isEphemeralStancePayload } from './threadStance'

it.each(['先听我说', '这次直接给建议', '本轮请直接告诉我该怎么做', '本轮只要结论', '别告诉我该怎么做'])(
  '拦截拟写入记忆或画像的临时意愿：%s', (text) => {
    expect(isEphemeralStancePayload({ effective_strategy: text })).toBe(true)
    expect(isEphemeralStancePayload({ patch: { common_blockers: [text] } })).toBe(true)
  },
)

it('只对照已识别的意愿备注，拦截嵌套引用和摘录，不丢弃独立经验', () => {
  const context = [undefined, { mode: 'listen' as const, note: '这次只想倾诉。' }]
  expect(isEphemeralStancePayload({ patch: { common_blockers: ['用户说：这次只想倾诉'] } }, context)).toBe(true)
  expect(isEphemeralStancePayload({ topic: '只想倾诉' }, context)).toBe(true)
  expect(isEphemeralStancePayload({ effective_strategy: '从标题开始' }, context)).toBe(false)
})

it('线程状态不能升格，长期偏好与具体经验不受影响', () => {
  expect(isEphemeralStancePayload({ mode: 'listen', source: 'model', revision: 0 })).toBe(true)
  expect(isEphemeralStancePayload({ reason: '长期偏好直接建议', patch: { coach_tone: 'direct' } })).toBe(false)
  expect(isEphemeralStancePayload({ effective_strategy: '本次已排除口述，替代方式待确认' })).toBe(false)
})
