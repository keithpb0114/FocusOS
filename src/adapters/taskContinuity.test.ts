import { expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { BrowserStorageAdapter, SqliteStorageAdapter, emptyData } from './storageAdapter'
import { BrowserContextBridge } from './contextBridge'
import type { Task, TaskDialogueMessage } from '../domain/entities'
import {
  effectiveProgressState,
  isEligibleHomeTask,
  selectHomeCandidates,
  taskContinuationSnapshot,
} from '../domain/taskContinuity'
import { taskSnapshot } from '../domain/planHealth'
import { splitSessionAcrossMidnight } from '../domain/time'
import { exportData, parseBackup } from '../orchestrator/dataPortability'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
const steps = (...ids: string[]) => ids.map((id) => ({ id, title: id, est_minutes: 4 }))
const pair = (i: number): TaskDialogueMessage[] => [
  { id: `u${i}`, role: 'user', created_at: i, content: '问题 C:\\Users\\Alice\\private' },
  { id: `r${i}`, role: 'assistant', created_at: i, content: '答'.repeat(610) },
]
const plan = { id: 't', title: '项目', background_summary: '', is_today_focus: false, steps: steps('a', 'b') }
const timer = {
  id: 'current' as const,
  micro_step_id: 'a',
  started_at_wall: 1,
  started_at_mono: 1,
  accumulated_sec: 0,
  last_checkpoint_wall: 1,
  guard_enabled: false,
}
async function setup(titles: string[] = []) {
  let value = ''
  const restart = () =>
    new BrowserStorageAdapter({
      getItem: () => value,
      setItem: (_, v) => {
        value = v
      },
    })
  const db = restart()
  await db.write('commit_w1_single_task', { ...plan, outline: titles.map((title) => ({ title })) })
  const task = async () => (await restart().load()).tasks[0]
  const base = async () => {
    const d = await db.load()
    return { id: 't', now: 500, base_snapshot: taskContinuationSnapshot(d, d.tasks[0]) }
  }
  return { db, task, base }
}

it('末步结算、收工跨日、删除进行中末步与重启、追加预算和历史排序', async () => {
  const { db, task, base } = await setup(['下一段', '收尾'])
  await db.write('upsert_active_timer', timer)
  await db.write('settle_timer_sessions', {
    micro_step_id: 'a',
    sessions: splitSessionAcrossMidnight('a', 1, 61),
    completed_at: 61001,
  })
  await db.write('change', { kind: 'complete', id: 'b', at: 62000 })
  expect(await task()).toMatchObject({
    status: 'active',
    progress_state: 'segment_done',
    last_engaged_at: 62000,
    plan_revision: 3,
  })
  await db.write('snooze_task_for_today', { id: 't', snoozed_date: '2026-01-01' })
  const d = await db.load()
  expect(selectHomeCandidates(d, '2026-01-01', 62000)).toMatchObject({
    activeCandidates: [],
    snoozedToday: [{ kind: 'needs_continuation' }],
  })
  expect(selectHomeCandidates(d, '2026-01-02', 62000).activeCandidates).toHaveLength(1)
  const append = {
    ...(await base()),
    kind: 'append_segment' as const,
    steps: steps('c', 'd'),
    messages: pair(0),
  }
  await db.write('commit_continue_task', append)
  await expect(db.write('commit_continue_task', append)).rejects.toThrow()
  expect(await task()).toMatchObject({
    expected_total_min: 10,
    last_progress_effective_sec: 61,
    replan_baseline_at: 500,
    last_progress_at: 500,
    snoozed_date: null,
    outline: [{ status: 'in_progress' }, { status: 'planned' }],
  })
  for (const id of ['c', 'd']) await db.write('change', { kind: 'delete', id })
  expect(await task()).toMatchObject({
    progress_state: 'segment_done',
    outline: [{ status: 'planned' }, { status: 'planned' }],
  })
  await db.write('commit_continue_task', {
    ...(await base()),
    kind: 'append_segment',
    steps: steps('e', 'f'),
  })
  expect((await db.load()).micro_steps.map((s) => s.sort_order)).toEqual([0, 1, 2, 3, 4, 5])
  for (const id of ['e', 'f']) await db.write('change', { kind: 'complete', id, at: 64000 })
  const outline = (await task()).outline!
  expect(outline[0].status).toBe('done')
  const update = { ...(await base()), kind: 'update_outline' as const }
  await expect(db.write('commit_continue_task', { ...update, outline: outline.slice(1) })).rejects.toThrow()
  outline[1].status = 'skipped'
  await db.write('commit_continue_task', { ...update, outline })
  expect(await task()).toMatchObject({ status: 'completed', progress_state: 'completed' })
  await expect(
    db.write('commit_continue_task', {
      ...(await base()),
      kind: 'update_outline',
      outline: outline.slice(0, 1),
    }),
  ).rejects.toThrow()
  outline[1].status = 'planned'
  await db.write('commit_continue_task', {
    ...(await base()),
    kind: 'update_outline',
    outline,
    restore_ids: [outline[1].id],
  })
  expect((await task()).progress_state).toBe('segment_done')
  await db.write('change', { kind: 'add', id: 't', step: steps('g')[0] })
  await db.write('commit_continue_task', { ...(await base()), kind: 'finish_task' })
  expect(await task()).toMatchObject({
    status: 'completed',
    outline: [{ status: 'done' }, { status: 'skipped' }],
  })
  expect((await db.load()).step_sessions[0].duration_sec).toBe(61)
})

it('旧记录可推导完成，但删除末步显式 active 优先，删光可恢复，手动新增恢复完成任务', async () => {
  const { db, task } = await setup()
  await db.write('change', { kind: 'complete', id: 'a', at: 10 })
  await db.write('change', { kind: 'delete', id: 'b' })
  const d = await db.load()
  expect(effectiveProgressState({ ...d.tasks[0], progress_state: undefined }, d.micro_steps)).toBe(
    'completed',
  )
  expect(selectHomeCandidates(d, '', 30).activeCandidates[0].kind).toBe('needs_continuation')
  await db.write('change', { kind: 'delete', id: 'a' })
  expect((await task()).progress_state).toBe('active')
  await db.write('change', { kind: 'add', id: 't', step: steps('c')[0] })
  await db.write('change', { kind: 'complete', id: 'c', at: 20 })
  expect((await task()).status).toBe('completed')
  await db.write('change', { kind: 'add', id: 't', step: steps('d')[0] })
  expect(await task()).toMatchObject({ progress_state: 'active', status: 'active', plan_revision: 6 })
})

it('开表非心跳、零秒暂停和全额扣时均使快照过期；重评、W2、标题和背景递增版本', async () => {
  const { db, task, base } = await setup()
  let revision = 0
  for (const seconds of [0, 60]) {
    const stale = { ...(await base()), kind: 'adjust_remaining' as const, steps: steps('x', 'y') }
    await db.write('upsert_active_timer', timer)
    await db.write('upsert_active_timer', timer)
    expect((await task()).plan_revision).toBe(++revision)
    await expect(
      db.write('commit_continue_task', { ...(await base()), kind: 'finish_task' }),
    ).rejects.toThrow()
    const sessions = splitSessionAcrossMidnight('a', 1, seconds)
    sessions[0].deducted_for_distraction = !!seconds
    await db.write('settle_timer_sessions', { micro_step_id: 'a', sessions })
    expect((await task()).plan_revision).toBe(++revision)
    await expect(db.write('commit_continue_task', stale)).rejects.toThrow()
  }
  await db.write('change', { kind: 'step_title', id: 'a', title: '修改' })
  await db.write('change', { kind: 'task_title', id: 't', title: '新标题' })
  await db.write('change', { kind: 'task_background', id: 't', title: '新背景' })
  await db.write('commit_w2_split', { id: 'a', steps: steps('x', 'y') })
  const d = await db.load()
  await db.write('acknowledge_plan_review', {
    id: 't',
    entity: 'task',
    now: 50,
    expected_baseline_at: d.tasks[0].replan_baseline_at!,
  })
  await db.write('commit_replan_task', {
    id: 't',
    now: 60,
    base_snapshot: taskSnapshot(await db.load(), await task()),
    steps: steps('r', 's'),
  })
  expect((await task()).plan_revision).toBe(revision + 6)
  await db.write('commit_continue_task', {
    ...(await base()),
    kind: 'adjust_remaining',
    steps: steps('e', 'f'),
  })
  expect(await task()).toMatchObject({
    expected_total_min: 8,
    last_progress_effective_sec: 0,
    last_progress_splits: 1,
    replan_baseline_splits: 1,
  })
  expect((await db.load()).step_sessions).toHaveLength(2)
})

it('任务对话先递归检查再裁剪、保留四轮、比较后回滚，两轨拒绝敏感输入', async () => {
  const { db, task, base } = await setup()
  const sqlite = new SqliteStorageAdapter()
  for (const adapter of [db, sqlite]) {
    const messages = pair(0)
    messages[1].content += ' password=abc'
    await expect(adapter.write('save_task_messages', { id: 't', messages })).rejects.toThrow(/敏感凭据/)
    await expect(
      adapter.write('commit_continue_task', { ...(await base()), kind: 'finish_task', messages }),
    ).rejects.toThrow(/敏感凭据/)
  }
  expect(invoke).not.toHaveBeenCalled()
  for (let i = 0; i < 5; i++) await db.write('save_task_messages', { id: 't', messages: pair(i) })
  const expected_messages = (await task()).task_messages!
  expect(expected_messages).toHaveLength(8)
  expect(expected_messages[0].id).toBe('u1')
  expect(expected_messages[1].content).toHaveLength(600)
  expect(JSON.stringify(expected_messages)).not.toContain('Alice')
  const rollback = { id: 't', expected_messages, messages: [], restore: true as const }
  await db.write('save_task_messages', rollback)
  await expect(db.write('save_task_messages', rollback)).rejects.toThrow()
  expect((await task()).task_messages).toEqual([])
  await sqlite.write('save_task_messages', rollback)
  expect(invoke).toHaveBeenCalledWith('db_change', {
    payload: { kind: 'save_task_messages', payload: rollback },
  })
})

it('轮廓与对话的备份往返、跨字段校验、确认外部完成与无凭据泄露', async () => {
  const { db, task, base } = await setup(['下一段'])
  const outline = (await task()).outline!
  const update = { ...(await base()), kind: 'update_outline' as const }
  await expect(
    db.write('commit_continue_task', { ...update, outline: [...outline, ...outline] }),
  ).rejects.toThrow()
  await expect(
    db.write('commit_continue_task', { ...(await base()), kind: 'append_segment', steps: steps('c', 'd') }),
  ).rejects.toThrow()
  outline[0].status = 'done'
  await expect(db.write('commit_continue_task', { ...update, outline })).rejects.toThrow()
  await db.write('commit_continue_task', {
    ...update,
    outline,
    external_done_ids: [outline[0].id],
    messages: pair(1),
  })
  const data = await db.load()
  data.tasks[0].goal_note = '打开 D:/private/work'
  data.tasks[0].last_adjustment_note = 'data:image/png;base64,YWJj'
  const text = exportData(data)
  expect(text).not.toMatch(/private|Alice|base64|YWJj/)
  const backup = parseBackup(text)
  await db.write('import_data', backup)
  expect(await task()).toMatchObject({
    outline,
    goal_note: '打开 [本机路径]',
    last_adjustment_note: '[图片]',
    plan_revision: 1,
  })
  const bad = JSON.parse(text)
  bad.tasks[0].task_messages[0].unknown = { password: 'secret' }
  expect(() => parseBackup(JSON.stringify(bad))).toThrow(/敏感凭据/)
  await expect(db.write('import_data', bad)).rejects.toThrow(/敏感凭据/)
  const sqlite = new SqliteStorageAdapter()
  const finish = { ...(await base()), kind: 'finish_task' as const }
  await sqlite.write('commit_continue_task', finish)
  expect(invoke).toHaveBeenLastCalledWith('db_change', {
    payload: { kind: 'commit_continue_task', payload: finish },
  })
  const snooze = { id: 't', snoozed_date: null }
  await sqlite.write('snooze_task_for_today', snooze)
  expect(invoke).toHaveBeenLastCalledWith('db_change', {
    payload: { kind: 'snooze_task_for_today', payload: snooze },
  })
})

it('多任务共享、编辑和重连保留，导入过滤无效关联且不恢复授权，删任务仅解绑', async () => {
  const { db } = await setup()
  const bridge = new BrowserContextBridge()
  const [m, temp] = await bridge.registerFiles([new File(['text'], 'a.txt'), new File(['tmp'], 'b.txt')])
  await db.write('upsert_library_material', { id: m.id, linked_task_ids: ['t', 't'] })
  await db.write('commit_w1_single_task', {
    ...plan,
    id: 't2',
    steps: steps('c', 'd'),
    linked_material_ids: [m.id, m.id, temp.id],
  })
  await db.write('upsert_library_material', { id: m.id, name: '新名字' })
  const [replacement] = await bridge.registerFiles([new File(['new'], 'new.txt')])
  await db.write('upsert_library_material', { id: m.id, source_id: replacement.id })
  const data = await db.load()
  expect(data.material_library).toMatchObject([{ linked_task_ids: ['t', 't2'], availability: 'ready' }])
  const backup = JSON.parse(exportData(data))
  backup.tasks.push({ ...backup.tasks[0], id: 'deleted', is_deleted: true })
  backup.material_library[0].linked_task_ids.push('deleted', 'missing', 't2')
  const parsed = parseBackup(JSON.stringify(backup))
  expect(parsed.material_library![0].linked_task_ids).toEqual(['t', 't2'])
  await db.write('import_data', backup)
  await expect(bridge.readExcerpt(m.id)).rejects.toThrow()
  await db.write('change', { kind: 'delete_parent', parent: 'task', id: 't' })
  expect((await db.load()).material_library).toMatchObject([
    { linked_task_ids: ['t2'], availability: 'missing' },
  ])
})

it('首页归属、展开态、按任务计算三天中断、同分可执行优先，pending_split 禁止续推', async () => {
  const d = emptyData()
  const t: Task = { ...plan, goal_id: 'g', stage_id: 's', status: 'active' }
  d.goals.push({ id: 'g', title: '目标', background_summary: '', status: 'active', created_at: 0 })
  d.stages.push({ id: 's', title: '阶段', goal_id: 'g', status: 'unexpanded', sort_order: 0 })
  expect(isEligibleHomeTask(t, d)).toBe(false)
  d.stages[0].status = 'completed'
  expect(isEligibleHomeTask(t, d)).toBe(false)
  d.stages[0].status = 'active'
  expect(isEligibleHomeTask(t, d)).toBe(true)
  expect(isEligibleHomeTask({ ...t, goal_id: null }, d)).toBe(false)
  d.stages[0].goal_id = 'other'
  expect(isEligibleHomeTask(t, d)).toBe(false)
  const { db, base } = await setup()
  await db.write('commit_w1_single_task', { ...plan, id: 'pending', steps: [] })
  const data = await db.load()
  const pending = data.tasks[1]
  await expect(
    db.write('commit_continue_task', {
      ...(await base()),
      id: 'pending',
      base_snapshot: taskContinuationSnapshot(data, pending),
      kind: 'finish_task',
    }),
  ).rejects.toThrow()
  data.tasks.reverse()
  data.step_sessions = splitSessionAcrossMidnight('a', 50, 0)
  pending.last_engaged_at = 50
  const now = 50 + 3 * 86400_000
  expect(selectHomeCandidates(data, '', now).activeCandidates.map((c) => c.kind)).toEqual([
    'executable',
    'needs_continuation',
  ])
  pending.last_engaged_at = now
  expect(selectHomeCandidates(data, '', now).activeCandidates.map((c) => c.longInterrupted)).toEqual([
    false,
    true,
  ])
})
