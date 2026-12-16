import { it, expect, vi } from 'vitest'
import { BrowserMockBridge } from '../adapters/desktopBridge'
import { BrowserStorageAdapter } from '../adapters/storageAdapter'
import { migrateLegacyKey } from '../adapters/secretStore'
import { DistractionGuardController } from './distractionGuardController'
import { TimerService } from './timerService'
import { exportData, parseBackup } from './dataPortability'
import { confirmDraft } from './confirmGateways'

async function setup() {
  let value = '',
    mono = 0
  const db = new BrowserStorageAdapter({
    getItem: () => value,
    setItem: (_, v) => {
      value = v
    },
  })
  const bridge = new BrowserMockBridge()
  bridge.getMonotonicMs = async () => mono
  const timer = new TimerService(db, bridge, () => new Date(2026, 1, 1, 23, 59, 30).getTime() + mono)
  const guard = new DistractionGuardController(timer, bridge)
  const id = 'first'
  await db.write('commit_w1_long_term_goal', {
    goal_id: 'goal', title: '论文', background_summary: '', created_at: Date.now(),
    stage_id: 'draft',
    stages: [{ id: 'draft', title: '初稿' }, { id: 'review', title: '审稿' }],
    tasks: [
      {
        id: 'write', title: '写作', background_summary: '', is_today_focus: true,
        steps: [
          { id, title: '整理提纲', est_minutes: 5 },
          { id: 'second', title: '写摘要', est_minutes: 5 },
        ],
      },
      { id: 'edit', title: '修订', background_summary: '', is_today_focus: false, steps: [] },
    ],
  })
  const sync = async () => guard.sync(await db.load())
  await timer.start(id)
  await sync()
  expect(bridge.watch).toBeNull()
  await db.write('save_settings', { guard_enabled_default: true })
  await sync()
  const detect = async () => {
    mono = 60000
    const event = {
      token: bridge.watch!.token,
      end: mono,
      seconds: 50,
      ranges: [
        [0, 25000],
        [35000, 60000],
      ] as [number, number][],
      hit: { matched_target: 'bilibili', match_type: 'keyword' as const },
    }
    await guard.detected(await db.load(), event)
    await guard.detected(await db.load(), event)
    expect(guard.state).toBe('pullback_open')
    expect((await db.load()).step_sessions).toHaveLength(0)
    mono += 9000
    await timer.tick()
    expect(timer.seconds).toBe(60)
  }
  async function choose(choice: Parameters<typeof guard.choose>[1]) {
    await guard.choose(await db.load(), choice)
    await sync()
  }
  return {
    db,
    guard,
    bridge,
    timer,
    id,
    detect,
    choose,
    sync,
    advance: (ms: number) => {
      mono += ms
    },
  }
}
it('A：按真实区间扣时，跨午夜保留中间工作，恢复窗口和计时', async () => {
  const { db, guard, bridge, detect, choose, timer, id } = await setup()
  const restore = vi.spyOn(bridge, 'restoreWorkWindow')
  await detect()
  await choose('restore')
  const rows = (await db.load()).step_sessions
  expect(rows.map((r) => [r.duration_sec, r.deducted_for_distraction])).toEqual([
    [25, true],
    [5, false],
    [5, false],
    [25, true],
  ])
  expect(restore).toHaveBeenCalledOnce()
  expect(guard.state).toBe('watching')
  expect(timer.current?.micro_step_id).toBe(id)
  expect(timer.seconds).toBe(0)
})
it.each(['failed', 'rejected'])('切窗 %s 后解锁，重复选择不重扣，重新启用护航', async (kind) => {
  const { db, guard, bridge, detect, timer, id, sync } = await setup()
  const restore = vi.spyOn(bridge, 'restoreWorkWindow')
  if (kind === 'failed') restore.mockResolvedValueOnce({ ok: false, message: '' })
  else restore.mockRejectedValueOnce(new Error('切窗失败'))
  await detect()
  expect(guard.locked).toBe(true)
  const notice = await guard.choose(await db.load(), 'restore')
  expect(notice).toContain('请手动切回')
  expect(guard.locked).toBe(false)
  expect(guard.card).toBeNull()
  expect(timer.current?.micro_step_id).toBe(id)
  const data = await db.load()
  await guard.choose(data, 'restore')
  expect((await db.load()).step_sessions).toEqual(data.step_sessions)
  expect(restore).toHaveBeenCalledOnce()
  await sync()
  expect(guard.state).toBe('watching')
})

it('B：先扣时，W2 显式确认后才替换并重挂流水和活跃表', async () => {
  const { db, guard, timer, id, detect, choose } = await setup()
  await detect()
  await choose('stuck')
  expect(guard.state).toBe('w2_splitting')
  expect(timer.current).toBeNull()
  expect((await db.load()).micro_steps[0].id).toBe(id)
  const first = await confirmDraft(
    db,
    timer,
    {
      source: id,
      mode: 'standard',
      card: {
        type: 'split_card',
        steps: [
          { title: '打开文档', est_minutes: 2 },
          { title: '写下标题', est_minutes: 3 },
        ],
      },
    },
    'start',
    true,
  )
  const d = await db.load()
  expect(d.step_sessions.every((r) => r.micro_step_id === first && r.carried_from_split)).toBe(true)
  expect(d.step_sessions[0].deducted_for_distraction).toBe(true)
  expect(d.active_timer_state?.micro_step_id).toBe(first)
})
it('C：休眠 300 秒，提示后才允许恢复', async () => {
  const { guard, db, timer, advance, choose, detect, bridge } = await setup()
  await detect()
  await choose('rest')
  expect(guard.state).toBe('snoozed')
  expect(bridge.watch).toBeNull()
  expect((await db.load()).step_sessions[0].deducted_for_distraction).toBe(true)
  advance(299999)
  await guard.tick(await db.load())
  expect(guard.card).toBeNull()
  advance(1)
  await guard.tick(await db.load())
  expect(guard.card?.message).toContain('休息结束')
  expect(timer.current).toBeNull()
  await choose('resume')
  expect(guard.state).toBe('watching')
})
it('D：不扣时，记一次误报，关键词白名单仅本步有效', async () => {
  const { db, bridge, detect, choose, sync, timer } = await setup()
  await detect()
  await choose('allow')
  const d = await db.load()
  expect(d.settings.false_positive_count).toBe(1)
  expect(d.step_sessions.some((r) => r.deducted_for_distraction)).toBe(false)
  expect(d.step_sessions.reduce((n, r) => n + r.duration_sec, 0)).toBe(60)
  expect(bridge.watch?.distraction_keywords).not.toContain('bilibili')
  await timer.start(d.micro_steps[1].id)
  await sync()
  expect(bridge.watch?.distraction_keywords).toContain('bilibili')
  await timer.pause()
  await sync()
  expect(bridge.watch).toBeNull()
})
it.each([
  [false, 0], [true, 0], [false, 5], [true, 5],
] as const)('采样组合：走神 %s，离开暂停 %i 分钟', async (enabled, minutes) => {
  const { db, guard, timer, bridge, sync } = await setup()
  await db.write('save_settings', { guard_enabled_default: enabled, idle_pause_min: minutes })
  await sync()
  expect(timer.current?.guard_enabled).toBe(enabled)
  expect(guard.state).toBe(enabled || minutes ? 'watching' : 'off')
  if (enabled || minutes)
    expect(bridge.watch).toMatchObject({ watch_distraction: enabled, idle_pause_sec: minutes * 60 })
  else expect(bridge.watch).toBeNull()
})

it('默认不接受空闲事件；改阈值重启采样，过期事件无效', async () => {
  const { guard, timer, db, bridge, sync } = await setup()
  const initial = bridge.watch!.token
  await bridge.simulate('idle')
  await guard.idle({ token: initial, end: 180000, seconds: 180 })
  expect(bridge.watch?.token).toBe(initial)
  expect(timer.current).not.toBeNull()
  await db.write('save_settings', { idle_pause_min: 1 })
  await sync()
  const token = bridge.watch!.token
  expect(token).not.toBe(initial)
  await db.write('save_settings', { idle_pause_min: 2 })
  await sync()
  expect(bridge.watch!.token).not.toBe(token)
  await guard.idle({ token, end: 60000, seconds: 60 })
  expect(guard.state).toBe('watching')
})

it('仅离开暂停拒绝走神，模拟空闲后等待归来并手动继续', async () => {
  const { guard, timer, db, bridge, sync, advance, choose } = await setup()
  await db.write('save_settings', { guard_enabled_default: false, idle_pause_min: 5 })
  await sync()
  const token = bridge.watch!.token
  await bridge.simulate('distraction')
  await guard.detected(await db.load(), {
    token, end: 60000, seconds: 60, ranges: [[0, 60000]],
    hit: { matched_target: 'bilibili', match_type: 'keyword' },
  })
  expect(bridge.watch?.token).toBe(token)
  expect(guard.state).toBe('watching')
  advance(320000)
  const idle = vi.fn()
  await bridge.on('guard:idle_detected', idle)
  await bridge.simulate('idle')
  expect(idle).toHaveBeenCalledWith({ token, end: 320000, seconds: 300 })
  const pause = vi.spyOn(bridge, 'pauseWatch')
  await guard.idle(idle.mock.calls[0][0])
  await sync()
  expect(pause).toHaveBeenCalledWith(token, 300000)
  expect(bridge.waiting).toBe(token)
  expect(guard.state).toBe('idle_paused')
  const data = await db.load()
  await bridge.on<number>('guard:user_returned', (t) => guard.returned(data, t))
  await bridge.simulate('returned')
  expect(guard.card?.mode).toBe('resume')
  expect(timer.current).toBeNull()
  await choose('resume')
  expect(timer.current?.micro_step_id).toBe('first')
  expect(bridge.watch?.watch_distraction).toBe(false)
})

async function idlePaused() {
  const ctx = await setup()
  const { guard, db, bridge, sync, advance } = ctx
  await db.write('save_settings', { idle_pause_min: 1 })
  await sync()
  const token = bridge.watch!.token
  advance(82000)
  await guard.idle({ token, end: 82000, seconds: 62 })
  await sync()
  expect((await db.load()).step_sessions[0].duration_sec).toBe(20)
  return { ...ctx, token }
}

it('关闭走神保留等待及归来卡；关闭离开暂停清卡且不恢复', async () => {
  const { guard, db, bridge, sync, timer, token } = await idlePaused()
  await db.write('save_settings', { guard_enabled_default: false })
  await sync()
  expect(bridge.waiting).toBe(token)
  guard.returned(await db.load(), token)
  await sync()
  expect(guard.card?.mode).toBe('resume')
  await db.write('save_settings', { idle_pause_min: 0 })
  await sync()
  expect(guard.state).toBe('off')
  expect(bridge.waiting).toBeUndefined()
  expect(guard.card).toBeNull()
  expect(timer.current).toBeNull()
})

it.each(['关闭', '切步', '完成', '删除'])('等待归来时%s使旧 token 失效', async (action) => {
  const { guard, db, timer, bridge, token } = await idlePaused()
  if (action === '切步') await timer.start('second')
  const data = await db.load()
  const step = data.micro_steps.find((s) => s.id === 'first')!
  if (action === '关闭') data.settings.idle_pause_min = 0
  if (action === '完成') step.status = 'completed'
  if (action === '删除') step.is_deleted = true
  await guard.sync(data)
  guard.returned(data, token)
  expect(bridge.waiting).toBeUndefined()
  expect(guard.card).toBeNull()
  if (action === '切步') {
    expect(timer.current?.micro_step_id).toBe('second')
    expect(bridge.watch!.token).not.toBe(token)
  } else {
    expect(guard.state).toBe('off')
    expect(timer.current).toBeNull()
  }
})

it.each(['cancel', 'resume'] as const)('空闲排除 180 秒，包括检查点；归来等待 %s', async (choice) => {
  const { guard, timer, advance, choose, db, bridge, sync } = await setup()
  await db.write('save_settings', { idle_pause_min: 3 })
  await sync()
  advance(200000)
  await timer.tick()
  const token = bridge.watch!.token
  await guard.idle({ token, end: 200000, seconds: 180 })
  await sync()
  expect(guard.state).toBe('idle_paused')
  expect(guard.card).toBeNull()
  expect((await db.load()).step_sessions[0].duration_sec).toBe(20)
  guard.returned(await db.load(), token)
  expect(guard.card?.message).toContain('欢迎回来')
  expect(timer.current).toBeNull()
  await choose(choice)
  expect(guard.state).toBe(choice === 'resume' ? 'watching' : 'off')
})
it('备份保留自定义分钟数，旧格式默认关闭，非法值在解析时拒绝', async () => {
  const { db } = await setup()
  await db.write('save_settings', { idle_pause_min: 120 })
  const json = exportData(await db.load())
  expect(parseBackup(json).settings.idle_pause_min).toBe(120)
  const obj = JSON.parse(json)
  delete obj.settings.idle_pause_min
  expect(parseBackup(JSON.stringify(obj)).settings.idle_pause_min).toBe(0)
  for (const minutes of [-1, 121, 1.5, null, '5', true]) {
    obj.settings.idle_pause_min = minutes
    expect(() => parseBackup(JSON.stringify(obj))).toThrow()
  }
})

it('长期目标和备份：排除 Key 与日志，导入强置披露、校验关联', async () => {
  const { db } = await setup()
  await db.write('save_settings', { api_key: 'never-export', disclosure_accepted: true, onboarding_completed: true })
  const d = await db.load()
  expect(d.goals).toHaveLength(1)
  expect(d.tasks.every((t) => d.goals.some((g) => g.id === t.goal_id))).toBe(true)
  expect(d.settings.onboarding_completed).toBe(true)
  const text = exportData(d, 9)
  expect(text).not.toMatch(/api_key|never-export|debug_logs|active_timer_state/)
  const obj = JSON.parse(text)
  expect(obj.settings.disclosure_accepted).toBe(false)
  obj.settings.api_key = 'injected'
  obj.settings.disclosure_accepted = true
  await db.write('import_data', parseBackup(JSON.stringify(obj)))
  expect(await db.load()).toMatchObject({
    settings: { disclosure_accepted: false, api_key: null, onboarding_completed: true },
    active_timer_state: null,
    step_sessions: [{ duration_sec: 9 }],
  })
  obj.micro_steps[0].task_id = 'missing'
  expect(() => parseBackup(JSON.stringify(obj))).toThrow()
})
it('旧凭据仅在迁移成功后清除', async () => {
  const { db } = await setup()
  await db.write('save_settings', { api_key: 'legacy' })
  const store = {
    isEncrypted: true,
    get: async () => null,
    set: vi.fn().mockRejectedValueOnce(Error('fail')).mockResolvedValue(undefined),
    clear: vi.fn(),
  }
  await expect(migrateLegacyKey(db, store)).rejects.toThrow()
  expect((await db.load()).settings.api_key).toBe('legacy')
  await migrateLegacyKey(db, store)
  expect(store.set).toHaveBeenCalledWith('legacy')
  expect((await db.load()).settings.api_key).toBeNull()
})
