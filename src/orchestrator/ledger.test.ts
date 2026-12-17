import { it, expect } from 'vitest'
import { BrowserStorageAdapter } from '../adapters/storageAdapter'
import { DesktopPlaintextStore } from '../adapters/secretStore'
import { shouldAutoSettleRecovery, splitSessionAcrossMidnight } from '../domain/time'
import { confirmDraft, type Draft } from './confirmGateways'
import { exportData, parseBackup } from './dataPortability'
import { TimerService } from './timerService'

const start = new Date(2026, 0, 10, 23, 59, 50).getTime()
function setup(wall = start) {
  let snapshot: string | null = null,
    mono = 0
  const db = new BrowserStorageAdapter({
    getItem: () => snapshot,
    setItem: (_, s) => {
      snapshot = s
    },
  })
  const timer = () => new TimerService(db, { getMonotonicMs: async () => mono }, () => wall)
  const draft: Draft = {
    mode: 'standard',
    card: {
      type: 'action_card',
      title: '写报告',
      background_summary: '',
      steps: [
        { title: '打开文档', est_minutes: 5 },
        { title: '写下大纲', est_minutes: 6 },
      ],
    },
  }
  return {
    db,
    draft,
    timer,
    advance: (ms: number, delta = ms) => {
      mono += ms
      wall += delta
    },
  }
}
it('记忆失败不回滚已确认计划，手调允许六步和2–60分钟，元信息不进入业务实体', async () => {
  const { db, timer, draft } = setup()
  if (draft.card.type !== 'action_card') throw Error()
  draft.mode = 'ultra_light'
  draft.card.steps = [2, 60, 2, 3, 4, 5].map((est_minutes) => ({ title: '试跑', est_minutes }))
  draft.card.meta = { fp_lens: { essence: '不会落入任务' } }
  draft.card.memory_note = { scope: 'coping', topic: '报告', difficulty: '启动', effective_strategy: '试跑' }
  const write = db.write.bind(db)
  let attempts = 0
  db.write = async (...args) => {
    if (args[0] === 'upsert_ai_memory') {
      attempts++
      expect(draft.committed).toBe(true)
      throw Error('记忆不可用')
    }
    await write(...args)
  }
  const first = await confirmDraft(db, timer(), draft)
  await confirmDraft(db, timer(), draft)
  const data = await db.load()
  expect(first).toBe(data.micro_steps[0].id)
  expect(attempts).toBe(1)
  expect(data.micro_steps).toHaveLength(6)
  expect(data.tasks).toHaveLength(1)
  expect(JSON.stringify(data)).not.toMatch(/memory_note|fp_lens|不会落入任务/)
})
it('本地午夜切分、恢复窗口以最后检查点为准', () => {
  const parts = splitSessionAcrossMidnight('s', start, 26)
  expect(parts.map((s) => [s.local_date, s.duration_sec])).toEqual([
    ['2026-01-10', 10],
    ['2026-01-11', 16],
  ])
  expect(parts[0].ended_at).toEqual(parts[1].started_at)
  expect(shouldAutoSettleRecovery(start, start + 11000)).toBe(true)
  const noon = new Date(2026, 0, 1, 12).getTime()
  expect(shouldAutoSettleRecovery(noon, noon + 14400000)).toBe(false)
  expect(shouldAutoSettleRecovery(noon, noon + 14400001)).toBe(true)
})
it('确认防并发与事后重放；回拨不倒退，切换自动结算', async () => {
  const { db, timer, draft, advance } = setup(start - 3600000),
    t = timer()
  await Promise.all([confirmDraft(db, t, draft, 'start'), confirmDraft(db, t, draft, 'start')])
  await confirmDraft(db, t, draft, 'start')
  expect(draft.committed).toBe(true)
  expect((await db.load()).tasks).toHaveLength(1)
  advance(14000, -60000)
  await t.tick()
  expect(t.seconds).toBe(14)
  expect((await db.load()).active_timer_state?.accumulated_sec).toBe(0)
  advance(1000)
  await t.tick()
  expect((await db.load()).active_timer_state?.accumulated_sec).toBe(15)
  const other = (await db.load()).micro_steps[1].id
  await t.start(other)
  const d = await db.load()
  expect(d.step_sessions[0].duration_sec).toBe(15)
  expect(d.active_timer_state?.micro_step_id).toBe(other)
  expect(d.micro_steps.map((s) => s.status)).toEqual(['paused', 'running'])
})
it('重启只取检查点，等待期间不计时；跨日自动入账', async () => {
  const { db, timer, draft, advance } = setup(start - 60000),
    t = timer()
  await confirmDraft(db, t, draft, 'start')
  advance(15000)
  await t.tick()
  advance(10000)
  const resumed = timer()
  await resumed.recover()
  expect(resumed.waiting).toBe(true)
  advance(10000)
  await resumed.tick()
  expect(resumed.seconds).toBe(15)
  await resumed.start(resumed.current!.micro_step_id)
  advance(18000)
  await resumed.tick()
  advance(60000)
  const next = timer()
  await next.recover()
  expect(next.current).toBeNull()
  expect((await db.load()).step_sessions.map((x) => x.duration_sec)).toEqual([15, 18])
})
it('W2 原位替换和计时切换；回滚与删光步骤不倒扣账本', async () => {
  const { db, timer, draft, advance } = setup(),
    t = timer()
  const source = await confirmDraft(db, t, draft, 'start')
  advance(26000)
  await t.tick()
  const before = await db.load()
  const duplicate = { id: 'duplicate', title: '新建文档', est_minutes: 3 }
  await expect(t.split({ id: source!, steps: [duplicate, duplicate] })).rejects.toThrow()
  expect(await db.load()).toEqual(before)
  expect(t.current?.micro_step_id).toBe(source)
  const split: Draft = {
    mode: 'standard',
    source,
    card: { type: 'split_card', steps: [duplicate, duplicate], background_patch: '补充' },
  }
  await Promise.all([confirmDraft(db, t, split), confirmDraft(db, t, split)])
  const d = await db.load(),
    first = d.micro_steps[0]
  expect(d.active_timer_state).toMatchObject({ micro_step_id: first.id, started_at_mono: 26000 })
  expect(d.micro_steps.map((s) => s.stuck_count)).toEqual([1, 1, 0])
  expect(d.step_sessions.map((s) => s.duration_sec)).toEqual([10, 16])
  expect(d.step_sessions.every((s) => s.micro_step_id === first.id && s.carried_from_split)).toBe(true)
  advance(7000)
  await t.pause()
  for (const s of d.micro_steps) await db.write('change', { kind: 'delete', id: s.id })
  const rows = (await db.load()).step_sessions
  expect(rows.every((r) => r.micro_step_id === d.micro_steps[1].id)).toBe(true)
  expect(rows.reduce((n, r) => n + r.duration_sec, 0)).toBe(33)
})
it('删除 B1 只重挂到同组 B2，删光该组后不转移给 A 或 C', async () => {
  const { db, timer, advance } = setup()
  const t = timer()
  const step = (id: string) => ({ id, title: '写下' + id, est_minutes: 5 })
  await db.write('commit_w1_single_task', {
    id: 'task',
    title: '写报告',
    background_summary: '',
    is_today_focus: true,
    steps: ['A', 'B', 'C'].map(step),
  })
  await t.start('B')
  advance(8000)
  await t.pause()
  await t.split({ id: 'B', steps: [step('B1'), step('B2')] })
  const backup = parseBackup(exportData(await db.load()))
  expect(backup.step_sessions[0].micro_step_id).toBe('B1')
  expect(backup.micro_steps.map((s) => s.split_group_id)).toEqual([null, 'B', 'B', null])
  await db.write('import_data', backup)
  for (const id of ['B1', 'B2']) {
    await db.write('change', { kind: 'delete', id })
    expect((await db.load()).step_sessions).toMatchObject([{ micro_step_id: 'B2', duration_sec: 8 }])
  }
})
it('清空业务保留设置与最近五十条日志', async () => {
  const { db, timer, draft } = setup(),
    t = timer(),
    secrets = new DesktopPlaintextStore(db)
  await secrets.set('test')
  await db.write('save_settings', { disclosure_accepted: true })
  await confirmDraft(db, t, draft, 'start')
  for (let i = 0; i < 51; i++)
    await db.write('append_debug_log', {
      id: String(i),
      created_at: i,
      workflow: 'W2',
      attempt: 1,
      result: 'ok',
      api_ms: 0,
      local_ms: 0,
    })
  await t.clear()
  expect(await db.load()).toMatchObject({
    tasks: [],
    micro_steps: [],
    active_timer_state: null,
    settings: { api_key: 'test', disclosure_accepted: true },
  })
  expect((await db.load()).debug_logs).toHaveLength(50)
  expect(secrets.isEncrypted).toBe(false)
  await secrets.clear()
  expect(await secrets.get()).toBeNull()
})
