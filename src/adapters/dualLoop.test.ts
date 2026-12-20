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

async function nestedSplits(db: BrowserStorageAdapter) {
  await db.write('commit_w2_split', { id: 'a', steps: steps('x', 'y') })
  await db.write('commit_w2_split', { id: 'x', steps: steps('u', 'v') })
}

async function adjust(db: BrowserStorageAdapter) {
  const d = await db.load()
  await db.write('commit_replan_task', {
    id: 't',
    now: WEEK + 50000,
    base_snapshot: taskSnapshot(d, d.tasks[0]),
    steps: steps('r', 's'),
  })
  return db.load()
}

it('F1-B 嵌套拆细按成功事务计数，任务重评和删除不倒扣，目标复核另起一轮', async () => {
  const db = await setup()
  const before = await db.load()
  const stale = goalSnapshot(before, before.goals[0])
  await expect(db.write('commit_w2_split', { id: 'a', steps: steps('x', 'x') })).rejects.toThrow()
  await nestedSplits(db)
  await expect(db.write('commit_w2_split', { id: 'x', steps: steps('u', 'v') })).rejects.toThrow()
  const ack = { entity: 'goal' as const, id: 'g', expected_baseline_at: WEEK, now: WEEK + 60000 }
  await expect(db.write('acknowledge_plan_review', { ...ack, base_snapshot: stale })).rejects.toThrow()
  await adjust(db)
  await db.write('change', { kind: 'delete_parent', parent: 'task', id: 't' })
  const d = await db.load()
  expect(goalSnapshot(d, d.goals[0])).toMatchObject({ split_event_count: 2, epoch_split_count: 2 })
  await db.write('acknowledge_plan_review', ack)
  const next = await db.load()
  expect(goalSnapshot(next, next.goals[0])).toMatchObject({ replan_baseline_splits: 2, epoch_split_count: 0 })
})

it('F1-C 旧库与旧备份基准未知，复核后计数并往返新备份', async () => {
  const db = await setup()
  const legacy = await db.load()
  delete legacy.goals[0].split_event_count
  delete legacy.goals[0].replan_baseline_splits
  delete legacy.tasks[0].last_progress_at
  delete legacy.tasks[0].last_progress_splits
  delete legacy.tasks[0].last_progress_effective_sec
  const raw = JSON.stringify(legacy)
  const old = await new BrowserStorageAdapter({ getItem: () => raw, setItem: () => {} }).load()
  expect(old.goals[0].split_event_count).toBeNull()
  await db.write('import_data', parseBackup(raw))
  await db.write('commit_w2_split', { id: 'a', steps: steps('x', 'y') })
  let d = await db.load()
  expect(d.tasks[0].last_progress_at).toBeNull()
  const base = goalSnapshot(d, d.goals[0])
  expect(base.epoch_split_count).toBeNull()
  await db.write('commit_replan_goal', {
    id: 'g',
    base_snapshot: base,
    stages: [stage('next')],
    now: WEEK + 1,
  })
  await db.write('commit_w2_split', { id: 'x', steps: steps('u', 'v') })
  await db.write('change', { kind: 'complete', id: 'b', at: WEEK + 2 })
  await db.write('import_data', parseBackup(exportData(await db.load())))
  d = await db.load()
  expect(goalSnapshot(d, d.goals[0], WEEK + 2)).toMatchObject({
    epoch_split_count: 1,
    split_event_count: 1,
    replan_baseline_splits: 0,
    epoch_completed_step_count: 1,
  })
  expect(d.tasks[0]).toMatchObject({
    last_progress_at: WEEK + 2,
    last_progress_splits: 2,
    last_progress_effective_sec: 0,
  })
})

it('F2-A 完成后不再复用旧拆细，调整保留历史', async () => {
  const db = await setup()
  await nestedSplits(db)
  await db.write('change', { kind: 'complete', id: 'b', at: WEEK + 1 })
  const d = await db.load()
  expect(taskFacts(d, d.tasks[0])).toMatchObject({
    epochSplits: 2,
    splitsSinceProgress: 0,
    hasTaskNewStallEvidence: false,
  })
  expect(planHealth(d, WEEK + 2)).toEqual([])
  const stale = { ...taskSnapshot(d, d.tasks[0]), last_progress_splits: null }
  await expect(
    db.write('commit_replan_task', {
      id: 't',
      base_snapshot: stale,
      now: WEEK + 2,
      steps: steps('r', 's'),
    }),
  ).rejects.toThrow()
  const next = await adjust(db)
  expect(next.tasks[0]).toMatchObject({ split_event_count: 2, stalled_replan_streak: 0 })
})

it('F2-B 暂停不清除新卡顿，恢复后第二次拆细重新提示', async () => {
  const db = await setup()
  await nestedSplits(db)
  await db.write('change', { kind: 'complete', id: 'b', at: WEEK + 1 })
  await db.write('commit_w2_split', { id: 'u', steps: steps('i', 'j') })
  let d = await db.load()
  expect(taskFacts(d, d.tasks[0])).toMatchObject({ splitsSinceProgress: 1, hasTaskNewStallEvidence: true })
  expect(planHealth(d, WEEK + 2)).toEqual([])
  await db.write('commit_w2_split', { id: 'i', steps: steps('k', 'l') })
  await db.write('upsert_active_timer', { ...timer, micro_step_id: 'v' })
  await db.write('settle_timer_sessions', {
    micro_step_id: 'v',
    sessions: [{ ...session(8, WEEK + 9000), micro_step_id: 'v' }],
  })
  d = await db.load()
  expect(taskFacts(d, d.tasks[0])).toMatchObject({ splitsSinceProgress: 2, epochSplits: 4 })
  expect(planHealth(d, WEEK + 9000).map((s) => s.kind)).toEqual(['task_stuck_repeat'])
  expect((await adjust(db)).tasks[0].stalled_replan_streak).toBe(1)
})

it.each([0, 8])('F2-C 计时完成已超预算，新增 %i 秒决定连续失衡，账本不变', async (extra) => {
  const db = await setup()
  await db.write('upsert_active_timer', timer)
  await db.write('settle_timer_sessions', {
    micro_step_id: 'a',
    sessions: [session(1500, WEEK + 9000)],
    completed_at: WEEK + 9000,
  })
  if (extra) {
    await db.write('upsert_active_timer', { ...timer, micro_step_id: 'b' })
    await db.write('settle_timer_sessions', {
      micro_step_id: 'b',
      sessions: [{ ...session(extra, WEEK + 18000, 'more'), micro_step_id: 'b' }],
    })
  }
  const d = await db.load()
  expect(d.tasks[0]).toMatchObject({ last_progress_at: WEEK + 9000, last_progress_effective_sec: 1500 })
  expect(taskFacts(d, d.tasks[0])).toMatchObject({
    effectiveSecSinceProgress: extra,
    hasTaskNewStallEvidence: !!extra,
  })
  expect(planHealth(d, WEEK + 20000)[0].kind).toBe('task_overrun')
  const next = await adjust(db)
  expect(next.tasks[0].stalled_replan_streak).toBe(Number(!!extra))
  expect(next.step_sessions).toEqual(d.step_sessions)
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
