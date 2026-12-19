import { afterEach, expect, it, vi } from 'vitest'
import { BrowserStorageAdapter } from './storageAdapter'
import { goalFacts, goalSnapshot, planHealth, taskFacts, taskSnapshot, WEEK } from '../domain/planHealth'
import { exportData, parseBackup } from '../orchestrator/dataPortability'

const steps = (...ids: string[]) => ids.map((id) => ({ id, title: id, est_minutes: 5 }))
const stage = (id: string) => ({ id, title: id })
const plan = {
  id: 't',
  title: '文档',
  background_summary: '背景',
  is_today_focus: true,
  steps: steps('a', 'b'),
}
const timer = {
  id: 'current' as const,
  micro_step_id: 'a',
  started_at_mono: 1,
  started_at_wall: 1,
  last_checkpoint_wall: 1,
  guard_enabled: false,
  accumulated_sec: 0,
}
const session = (seconds: number, ended_at: number, id = 's') => ({
  id,
  micro_step_id: 'a',
  local_date: '2026-01-01',
  started_at: ended_at - seconds * 1000,
  ended_at,
  duration_sec: seconds,
  carried_from_split: false,
  deducted_for_distraction: false,
})
async function setup() {
  let value = ''
  const db = new BrowserStorageAdapter({
    getItem: () => value,
    setItem: (_, v) => {
      value = v
    },
  })
  vi.useFakeTimers()
  vi.setSystemTime(WEEK)
  await db.write('commit_w1_long_term_goal', {
    goal_id: 'g',
    stage_id: 'one',
    title: '论文',
    background_summary: '',
    created_at: WEEK,
    stages: [stage('one'), stage('two')],
    tasks: [plan, { ...plan, id: 'u', steps: [], is_today_focus: false }],
    weekly_budget_min: 100,
  })
  return db
}
afterEach(() => {
  vi.useRealTimers()
})

it('AC-04 周预算观察期、零投入、复核、推进和达标结算清零', async () => {
  const db = await setup()
  let d = await db.load()
  expect(d.tasks[0]).toMatchObject({ expected_total_min: 10, replan_baseline_at: WEEK })
  expect(d.tasks[1]).toMatchObject({ expected_total_min: null, replan_baseline_at: null })
  await db.write('commit_expand_task', { ...plan, id: 'u', steps: steps('u1', 'u2') })
  expect((await db.load()).tasks[1].expected_total_min).toBe(10)
  for (const [i, now] of [2 * WEEK, 2 * WEEK + 1].entries()) {
    const g = d.goals[0]
    expect(goalFacts(d, g, now).hasGoalNewStallEvidence).toBe(false)
    expect(planHealth(d, now).map((s) => s.kind)).toEqual(i ? [] : ['goal_input_low'])
    await db.write('commit_replan_goal', {
      id: g.id,
      base_snapshot: goalSnapshot(d, g),
      now,
      weekly_budget_min: 100 + i,
      stages: [stage('new' + i)],
    })
    d = await db.load()
    expect(d.goals[0].stalled_replan_streak).toBe(0)
  }
  const now = 4 * WEEK
  vi.setSystemTime(now)
  d.tasks[0].stalled_replan_streak = 2
  d.goals[0].stalled_replan_streak = 2
  d.step_sessions = [session(10, now - 100000)]
  expect(planHealth(d, now).find((s) => s.entity === 'goal')?.kind).toBe('suggest_thought')
  await db.write('import_data', parseBackup(exportData(d)))
  await db.write('upsert_active_timer', timer)
  expect(planHealth(await db.load(), now)).toEqual([])
  await db.write('settle_timer_sessions', { micro_step_id: 'a', sessions: [session(3030, now, 'new')] })
  d = await db.load()
  expect(d.goals[0].stalled_replan_streak).toBe(0)
  expect(d.tasks[0].stalled_replan_streak).toBe(2)
  d.goals[0].stalled_replan_streak = 1
  await db.write('import_data', parseBackup(exportData(d)))
  await db.write('change', { kind: 'complete', id: 'b', at: now })
  d = await db.load()
  expect([d.goals[0].stalled_replan_streak, d.tasks[0].stalled_replan_streak]).toEqual([0, 0])
  await db.write('acknowledge_plan_review', { entity: 'task', id: 't', expected_baseline_at: WEEK, now })
  expect((await db.load()).tasks[0]).toMatchObject({ expected_total_min: 56, replan_count: 0 })
  await expect(
    db.write('acknowledge_plan_review', { entity: 'task', id: 't', expected_baseline_at: WEEK, now }),
  ).rejects.toThrow()
})

it('AC-05/09 两代拆细各计一次，失败回滚，复核不重置累计数，账本和已完成步不动', async () => {
  const db = await setup()
  await db.write('upsert_active_timer', timer)
  await db.write('settle_timer_sessions', { micro_step_id: 'a', sessions: [session(121, WEEK + 121000)] })
  await db.write('change', { kind: 'complete', id: 'b', at: WEEK + 122000 })
  for (const [id, x, y] of [
    ['a', 'B', 'C'],
    ['B', 'D', 'E'],
  ]) {
    await expect(db.write('commit_w2_split', { id, steps: steps(x, x) })).rejects.toThrow()
    await db.write('commit_w2_split', { id, steps: steps(x, y) })
    await expect(db.write('commit_w2_split', { id, steps: steps(x, y) })).rejects.toThrow()
  }
  let d = await db.load()
  expect(d.tasks[0].split_event_count).toBe(2)
  expect(planHealth(d, 2 * WEEK).map((s) => s.kind)).toEqual(['task_stuck_repeat', 'goal_input_low'])
  await db.write('acknowledge_plan_review', {
    entity: 'task',
    id: 't',
    expected_baseline_at: WEEK,
    now: 2 * WEEK,
  })
  d = await db.load()
  expect(taskFacts(d, d.tasks[0]).deltaSplits).toBe(0)
  await db.write('commit_replan_task', {
    id: 't',
    now: 3 * WEEK,
    base_snapshot: taskSnapshot(d, d.tasks[0]),
    steps: steps('r1', 'r2'),
  })
  const next = await db.load()
  expect(next.tasks[0]).toMatchObject({
    replan_count: 1,
    split_event_count: 2,
    replan_baseline_splits: 2,
    expected_total_min: 13,
    stalled_replan_streak: 0,
  })
  expect(next.step_sessions).toEqual(d.step_sessions)
  expect(next.micro_steps.filter((s) => !s.is_deleted).map((s) => s.id)).toEqual(['b', 'r1', 'r2'])
  expect(taskFacts(next, next.tasks[0]).total).toBe(121)
})

it('AC-06/09 原地改名、背景、活动计时、结算进展与阶段改名均拦截旧快照', async () => {
  const db = await setup()
  const draft = async () => {
    const d = await db.load()
    return {
      task: { id: 't', now: 2 * WEEK, steps: steps('r', 's'), base_snapshot: taskSnapshot(d, d.tasks[0]) },
      goal: { id: 'g', now: 2 * WEEK, stages: [stage('new')], base_snapshot: goalSnapshot(d, d.goals[0]) },
    }
  }
  for (const change of [
    { kind: 'task_background', id: 't' },
    { kind: 'step_title', id: 'a' },
    { kind: 'stage_title', id: 'two' },
  ] as const) {
    const old = await draft()
    await db.write('change', { ...change, title: '换了' })
    const before = await db.load()
    await expect(
      change.kind === 'stage_title'
        ? db.write('commit_replan_goal', old.goal)
        : db.write('commit_replan_task', old.task),
    ).rejects.toThrow()
    expect(await db.load()).toEqual(before)
  }
  const old = await draft()
  await db.write('upsert_active_timer', timer)
  for (const running of [true, false]) {
    if (!running)
      await db.write('settle_timer_sessions', { micro_step_id: 'a', sessions: [session(90, 2 * WEEK)] })
    const before = await db.load()
    await expect(db.write('commit_replan_task', old.task)).rejects.toThrow()
    await expect(db.write('commit_replan_goal', old.goal)).rejects.toThrow()
    expect(await db.load()).toEqual(before)
  }
})

it('双侧重评只在新增失衡时递增，保持校准不递增，W2 伴随结算达标清零', async () => {
  const db = await setup()
  const now = 2 * WEEK + 1
  vi.setSystemTime(now)
  await db.write('upsert_active_timer', timer)
  await db.write('settle_timer_sessions', { micro_step_id: 'a', sessions: [session(1500, now)] })
  let d = await db.load()
  await db.write('commit_replan_goal', {
    id: 'g',
    now,
    base_snapshot: goalSnapshot(d, d.goals[0]),
    stages: [stage('next')],
  })
  await db.write('commit_replan_task', {
    id: 't',
    now,
    base_snapshot: taskSnapshot(d, d.tasks[0]),
    steps: steps('r', 's'),
  })
  d = await db.load()
  expect(d.tasks[0]).toMatchObject({ expected_total_min: 35, stalled_replan_streak: 1 })
  expect(d.goals[0].stalled_replan_streak).toBe(1)
  await db.write('acknowledge_plan_review', {
    entity: 'goal',
    id: 'g',
    expected_baseline_at: now,
    now: now + 1,
    revised_weekly_budget_min: 10,
  })
  vi.setSystemTime(now + WEEK + 2)
  await db.write('upsert_active_timer', { ...timer, micro_step_id: 'r' })
  await db.write('commit_w2_split', {
    id: 'r',
    steps: steps('x', 'y'),
    timer: { ...timer, micro_step_id: 'x' },
    settlement: { micro_step_id: 'r', sessions: [{ ...session(300, Date.now(), 's2'), micro_step_id: 'r' }] },
  })
  d = await db.load()
  expect(d.goals[0]).toMatchObject({ replan_count: 1, weekly_budget_min: 10, stalled_replan_streak: 0 })
  expect(taskFacts(d, d.tasks[0]).total).toBe(1800)
})

it('旧任务无基准不虚构时间，旧目标回退创建日，任务拆细不影响目标', async () => {
  const d = await (await setup()).load()
  const t = d.tasks[0],
    g = d.goals[0]
  delete t.replan_baseline_at
  delete t.expected_total_min
  delete g.replan_baseline_at
  d.step_sessions = [session(3600, 2 * WEEK)]
  expect(planHealth(d, 2 * WEEK)).toEqual([])
  t.split_event_count = 2
  expect(planHealth(d, 2 * WEEK).map((s) => s.kind)).toEqual(['task_stuck_repeat'])
  t.stalled_replan_streak = 2
  expect(planHealth(d, 2 * WEEK)[0].kind).toBe('suggest_thought')
  t.replan_baseline_splits = 2
  expect(planHealth(d, 2 * WEEK)).toEqual([])
})
