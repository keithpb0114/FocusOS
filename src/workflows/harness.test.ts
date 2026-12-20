import { expect, it, vi } from 'vitest'
import { explicitBudget, validateFrame } from './frameValidator'
import {
  beginW1,
  answerW1,
  requestW1,
  withMeta,
  switchFlow,
  pickW1,
  refineW1,
  refineDraftSpec,
  DeepSeekClient,
  type Frame,
} from './index'
import type { AiMemoryEntry } from '../domain/entities'

const steps = (...minutes: number[]) => minutes.map((est_minutes) => ({ title: '试跑一个样例', est_minutes }))
const action = {
  type: 'action_card' as const,
  title: '验证',
  background_summary: '',
  steps: steps(5, 5),
  meta: { task_type: 'engineering' as const, time_budget_min: 120 },
}
const prefs = { step_mode: 'standard' as const, habits: [], resistance: {} }

it('时间预算仅对有原文证据的常规、非杂事行动卡生效，含边界', () => {
  const spec = (input: string) => requestW1(beginW1('single_task', input))
  for (const input of ['用 2 小时学 harness', '花90分钟写报告', '30分钟写稿', '今晚用4小时'])
    expect(() => validateFrame(action, 'standard', spec(input))).toThrow(/预算/)
  for (const input of [
    '今晚8点前',
    '三天内每天2小时',
    '三天用2小时',
    '看2小时的视频',
    '第一步改为30分钟',
    '2小时后交付',
    '写报告',
    '花29分钟',
    '用241分钟',
    '用10小时',
  ])
    expect(validateFrame(action, 'standard', spec(input))).toEqual(action)
  const ctx = spec('用一小时')
  expect(validateFrame(action, 'ultra_light', ctx)).toEqual(action)
  expect(validateFrame({ ...action, meta: { task_type: 'errand' } }, 'standard', ctx)).toBeTruthy()
  expect(validateFrame({ type: 'split_card', steps: steps(2, 5) }, 'standard', ctx)).toBeTruthy()
  expect(
    validateFrame(
      { type: 'goal_detail_card', tasks: [{ title: '样例', steps: steps(2, 5) }, { title: '发布' }] },
      'standard',
      ctx,
    ),
  ).toBeTruthy()
  for (const total of [42, 75])
    expect(validateFrame({ ...action, steps: steps(15, total - 15) }, 'standard', ctx)).toBeTruthy()
  for (const total of [41, 76])
    expect(() => validateFrame({ ...action, steps: steps(10, 20, total - 30) }, 'standard', ctx)).toThrow(
      /预算/,
    )
  expect(validateFrame({ ...action, steps: steps(2, 60, 60, 60, 60, 60) })).toBeTruthy()
  for (const invalid of [steps(16, 2), steps(2, 61), steps(2, 2, 2, 2, 2, 2, 2)])
    expect(() => validateFrame({ ...action, steps: invalid })).toThrow()
  for (const invalid of [steps(6, 2), steps(2, 16)])
    expect(() => validateFrame({ ...action, steps: invalid }, 'ultra_light')).toThrow()
})

it('模式锁定、澄清与微调只采纳用户时长，切换和点选不继承旧诊断', () => {
  const skeleton = {
    type: 'skeleton_card' as const,
    title: '稿件',
    background_summary: '',
    stages: [{ title: '提纲' }, { title: '样章' }],
    recommended_stage_index: 1,
  }
  const s = {
    ...withMeta(beginW1('single_task', '写作'), action),
    skeleton,
    cognitiveSignal: 'timebox_rhythm' as const,
    refineHistory: ['1', '2', '3', '4'],
  }
  expect(requestW1(answerW1(s, '用2小时？', '不确定')).explicitBudgetMin).toBeUndefined()
  expect(requestW1(answerW1(s, '多久？', '90分钟')).explicitBudgetMin).toBe(90)
  expect(requestW1(s).prompt).toContain('锁定 engineering')
  for (const next of [switchFlow(s, 'long_term_goal'), pickW1(s, '寄信')]) {
    expect(next.history[0]).toBe('写作')
    expect(next.refineHistory).toEqual([])
    for (const field of ['skeleton', 'taskType', 'timeBudgetMin', 'cognitiveSignal'])
      expect(next).not.toHaveProperty(field)
  }
  expect(refineW1(s, skeleton)).toMatchObject({ questions: 0, refineHistory: [] })
  const spec = refineDraftSpec({ flow: s }, action, '总时长改成30分钟', prefs)
  expect(spec.allowed).toEqual(['action_card'])
  expect(spec.explicitBudgetMin).toBe(30)
  expect(JSON.parse(spec.context)).toMatchObject({
    主攻阶段: '样章',
    refineHistory: ['2', '3', '4'],
    currentCard: action,
  })
})

it('遍历同句和跨句时长，排除素材、单步并优先采纳实际投入', () => {
  expect(explicitBudget('写一篇30分钟的演讲稿，今晚用2小时完成')).toBe(120)
  for (const noun of ['演讲稿', '发言稿', '汇报', '报告', '视频', '课程', '会议', '播客', '录音']) {
    expect(explicitBudget('准备30分钟的' + noun)).toBeUndefined()
    expect(explicitBudget(noun + '总时长30分钟，今晚花2小时完成')).toBe(120)
    expect(explicitBudget('准备30分钟的' + noun + '今晚投入90分钟完成')).toBe(90)
  }
  for (const verb of ['用', '花', '投入', '安排', '专注', '抽', '留出'])
    expect(explicitBudget('原计划30分钟，今晚' + verb + '2小时写报告')).toBe(120)
  expect(explicitBudget('最后一步改成30分钟今晚用90分钟完成')).toBe(90)
})

it('素材和单步的时长不触发总预算护栏，微调只认明确的整体时长', () => {
  const flow = beginW1('single_task', '用90分钟写稿')
  const revised = (feedback: string) => refineDraftSpec({ flow }, action, feedback, prefs).explicitBudgetMin
  for (const text of [
    '把最后一步改成30分钟，其他不要动', '第 2 步调成40分钟', '第X步设为30分钟', '首步改为30分钟',
    '这一步延长到30分钟', '每步缩短至30分钟', '单步30分钟', '改成30分钟', '把复盘缩短到30分钟',
    '整理60分钟会议录音', '看90分钟的教学视频', '课程时长为45分钟', '把30分钟播客转成笔记',
    '会议持续60分钟', '这段录音有45分钟',
  ]) {
    expect(explicitBudget(text), text).toBeUndefined()
    expect(revised(text), text).toBe(90)
  }
  expect(revised('写一段30分钟的演讲稿')).toBe(90)
  expect(revised('首步改为3分钟，总预算设为60分钟')).toBe(60)
  expect(revised('整体压缩到45分钟')).toBe(45)
  expect(revised('我现在总共只有30分钟')).toBe(30)
  expect(explicitBudget('看完30分钟的课程，另用1小时30分钟写总结')).toBe(90)
  expect(explicitBudget('用60分钟整理会议录音')).toBe(60)
  for (const duration of ['一个半小时', '1个半小时', '一小时半', '1小时30分', '1小时30分钟'])
    expect(explicitBudget('用' + duration + '写稿'), duration).toBe(90)
  for (const duration of ['两个半小时', '两小时半'])
    expect(explicitBudget(duration)).toBe(150)
})

it('记忆按场景和效果精选，不把其他目标或关联 ID 注入提示', () => {
  const memories: AiMemoryEntry[] = ['reflection', 'coping', 'goal'].flatMap((scope) =>
    [1, 2, 3, 4].map((n) => ({
      id: 'private-id',
      scope: scope as AiMemoryEntry['scope'],
      goal_id: scope === 'goal' ? 'g' : null,
      source_split_group_id: null,
      topic: scope + n,
      difficulty: '空白',
      effective_strategy: '占位',
      cognitive_tag: null,
      use_count: n,
      created_at: n,
      updated_at: n,
    })),
  )
  const single = requestW1(beginW1('single_task', '创建'), false, prefs, memories)
  expect(single.hits).toBe(3)
  expect(single.prompt).not.toMatch(/private-id|reflection4|coping1|goal4/)
  const dump = requestW1(beginW1('brain_dump', '焦虑'), false, prefs, memories)
  expect(dump.hits).toBe(5)
  expect(dump.prompt).toContain('reflection4')
  expect(dump.prompt).not.toMatch(/goal4|coping2/)
  const local = refineDraftSpec(
    {
      flow: null,
      goal: {
        id: 'g',
        title: '论文',
        background_summary: '背景',
        created_at: 0,
        status: 'active',
      },
    },
    action,
    '改',
    prefs,
    [...memories, { ...memories.at(-1)!, goal_id: 'other', topic: '无关主题' }],
  )
  expect(local.hits).toBe(5)
  expect(local.prompt).toContain('goal4')
  expect(local.prompt).not.toMatch(/无关主题|reflection4|coping2/)
})

it('取消透传到底层，迟到响应与重试间隙都不再外发；正常 trace 保持通过', async () => {
  const spec = requestW1(beginW1('single_task', '试跑'))
  const ok = (frame: Frame) => ({ choices: [{ message: { content: JSON.stringify(frame) } }] })
  const log = vi.fn().mockResolvedValue(undefined)
  const post = vi.fn().mockResolvedValue(ok(action))
  const client = new DeepSeekClient({ http: { post }, log, isDisclosureAccepted: async () => true })
  await client.run(spec, 'key')
  expect(log.mock.calls[0][0].result).toBe('通过')
  expect(JSON.parse(log.mock.calls[0][0].trace)).toMatchObject({ task_type: 'engineering', tool_calls: 0 })
  for (const when of ['before', 'during', 'retry']) {
    const abort = new AbortController()
    post.mockClear()
    if (when === 'before') abort.abort()
    if (when === 'during')
      post.mockImplementationOnce(async (_k, _b, signal) => {
        expect(signal.aborted).toBe(false)
        abort.abort()
        expect(signal.aborted).toBe(true)
        return ok(action)
      })
    if (when === 'retry') {
      post.mockResolvedValueOnce({})
      log.mockImplementationOnce(async () => abort.abort())
    }
    await expect(client.run(spec, 'key', abort.signal)).rejects.toThrow('已取消')
    expect(post).toHaveBeenCalledTimes(when === 'before' ? 0 : 1)
    expect(log.mock.calls.at(-1)![0].result).toBe('已取消')
  }
})
