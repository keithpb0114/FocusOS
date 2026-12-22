import { expect, it } from 'vitest'
import { ALL_GOAL_SLOTS } from '../domain/widgets'
import { beginW1, answerCoachW1, correctBelief, requestW1, withMeta } from './w1Machine'

it('全量覆写黑板，用户更正与删除五槽、显式预算优先于新输出', () => {
  const belief = (key: string, value: string) => ({ key, label: key, value })
  const coach = { type: 'coach_turn' as const, reply: '收到' }
  let s = withMeta(beginW1('long_term_goal', '用60分钟'), {
    ...coach,
    beliefs: [belief('horizon', '六周'), belief('horizon', '八周'), belief('x', '未知条件')],
  })
  expect(s.beliefs).toHaveLength(1)
  expect(s.knownSlots.horizon).toBe('八周')
  s = withMeta(s, { ...coach, beliefs: [belief('current_level', '入门')] })
  expect(s.knownSlots.horizon).toBeUndefined()
  for (const key of ALL_GOAL_SLOTS) s = correctBelief(s, key, '手动更正')
  s = correctBelief(s, 'time_budget_min', '45分钟')
  s = answerCoachW1(s, '90分钟', { horizon: '别的期限' })
  expect(requestW1(s).explicitBudgetMin).toBe(45)
  expect(s.pendingCorrections).toHaveLength(6)
  const repeat = {
    ...coach,
    beliefs: [...ALL_GOAL_SLOTS.map((k) => belief(k, '猜测')), belief('time_budget_min', '10分钟')],
    meta: { time_budget_min: 10 },
  }
  s = withMeta(s, repeat)
  expect(s.timeBudgetMin).toBe(45)
  for (const key of ALL_GOAL_SLOTS) {
    expect(s.knownSlots[key]).toBe('手动更正')
    s = correctBelief(s, key)
  }
  s = withMeta(correctBelief(s, 'time_budget_min'), repeat)
  expect(s.knownSlots).toEqual({})
  expect(s.knownFacts).toEqual([])
  expect(s.explicitBudgetMin).toBeUndefined()
  expect(s.timeBudgetMin).toBeUndefined()
  expect(requestW1(s).allowed).toEqual(['coach_turn', 'skeleton_card'])
})
