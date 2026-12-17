import { expect, it, vi } from 'vitest'
import { BrowserStorageAdapter, emptyData, SqliteStorageAdapter } from './storageAdapter'
import { invoke } from '@tauri-apps/api/core'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

function browser() {
  const old = JSON.parse(JSON.stringify(emptyData()))
  delete old.ai_memories
  delete old.settings.theme
  delete old.settings.idle_pause_min
  let value = JSON.stringify(old)
  return new BrowserStorageAdapter({
    getItem: () => value,
    setItem: (_, v) => { value = v },
  })
}

it('旧缓存与旧备份关闭离开暂停，部分更新保留分钟数，非法值不写入', async () => {
  const db = browser()
  expect((await db.load()).settings.idle_pause_min).toBe(0)
  await db.write('save_settings', { idle_pause_min: 120 })
  await db.write('save_settings', { theme: 'dark' })
  const before = await db.load()
  expect(before.settings.idle_pause_min).toBe(120)
  const backup = JSON.parse(JSON.stringify(before))
  for (const minutes of [-1, 121, 1.5, null, '5', true]) {
    backup.settings.idle_pause_min = minutes
    await expect(db.write('save_settings', backup.settings)).rejects.toThrow()
    await expect(db.write('import_data', backup)).rejects.toThrow()
    expect(await db.load()).toEqual(before)
  }
  delete backup.settings.idle_pause_min
  await db.write('import_data', backup)
  expect((await db.load()).settings.idle_pause_min).toBe(0)
})

it('旧缓存和旧备份恢复浅色；部分更新保留主题，非法主题拒绝写入', async () => {
  const db = browser()
  expect((await db.load()).settings.theme).toBe('light')
  await db.write('save_settings', { theme: 'dark' })
  await db.write('save_settings', { guard_grace_sec: 30 })
  const before = await db.load()
  expect(before.settings.theme).toBe('dark')
  const backup = JSON.parse(JSON.stringify(before))
  for (const theme of ['blue', null, 1]) {
    backup.settings.theme = theme
    await expect(db.write('save_settings', backup.settings)).rejects.toThrow()
    await expect(db.write('import_data', backup)).rejects.toThrow()
    expect(await db.load()).toEqual(before)
  }
  delete backup.settings.theme
  await db.write('import_data', backup)
  expect((await db.load()).settings.theme).toBe('light')
})

it('快速开始双轨独立命令，步骤冲突回滚整个任务，W1 仍拒绝单步', async () => {
  const db = browser()
  const payload = { title: ' 写标题 ', task_id: 't', step_id: 's', est_minutes: 1 }
  await new SqliteStorageAdapter().write('quick_start', payload)
  expect(invoke).toHaveBeenCalledWith('db_quick_start', { payload })
  await db.write('quick_start', payload)
  const before = await db.load()
  expect(before.tasks).toEqual([expect.objectContaining({
    id: 't', title: '写标题', status: 'active', background_summary: '',
    is_today_focus: true, goal_id: null, stage_id: null,
  })])
  expect(before.micro_steps).toEqual([expect.objectContaining({ id: 's', task_id: 't', title: '写标题' })])
  const next = { ...payload, task_id: 'new', step_id: 'new-step' }
  for (const patch of [{ step_id: 's' }, { title: ' ' }, { est_minutes: 0 }, { est_minutes: 16 }, { est_minutes: 1.5 }]) {
    await expect(db.write('quick_start', { ...next, ...patch })).rejects.toThrow()
  }
  await expect(db.write('commit_w1_single_task', {
    id: 'single', title: '写标题', background_summary: '', is_today_focus: true,
    steps: [{ id: 'only', title: '写标题', est_minutes: 3 }],
  })).rejects.toThrow()
  expect(await db.load()).toEqual(before)
})

it('旧缓存补齐记忆，双轨命令一致；按主题去重、按组加权、按效果淘汰', async () => {
  const db = browser()
  const memories = async () => (await db.load()).ai_memories
  expect(await memories()).toEqual([])
  const m = {
    id: 'a',
    scope: 'coping' as const,
    goal_id: null,
    source_split_group_id: 's',
    topic: ' A B ',
    difficulty: '难',
    effective_strategy: '先写一行',
    cognitive_tag: null,
    use_count: 1,
    created_at: 1,
    updated_at: 1,
  }
  await new SqliteStorageAdapter().write('upsert_ai_memory', m)
  expect(invoke).toHaveBeenCalledWith('db_change', { payload: { kind: 'upsert_ai_memory', payload: m } })
  await db.write('upsert_ai_memory', m)
  await db.write('upsert_ai_memory', { ...m, id: 'b', topic: 'ab', updated_at: 2 })
  expect(await memories()).toMatchObject([{ id: 'a', use_count: 2, updated_at: 2 }])
  await db.write('upsert_ai_memory', { ...m, effective_strategy: '手改' })
  await db.write('upsert_ai_memory', { ...m, id: 'parallel', source_split_group_id: 'other' })
  await db.write('boost_ai_memory_by_split_group', { split_group_id: 'other', at: 2 })
  expect(await memories()).toHaveLength(2)
  await db.write('delete_ai_memory', { id: 'parallel' })
  await db.write('upsert_ai_memory', { ...m, scope: 'reflection', id: 'r', source_split_group_id: 'other' })
  await db.write('boost_ai_memory_by_split_group', { split_group_id: 's', at: 3 })
  expect(await memories()).toMatchObject([{ use_count: 3, effective_strategy: '手改' }, { use_count: 1 }])
  await db.write('upsert_ai_memory', { ...m, scope: 'goal', id: 'g', goal_id: 'g' })
  await db.write('clear_business_data')
  expect(await memories()).toHaveLength(2)
  await db.write('clear_ai_memories', { scope: 'reflection' })
  for (let n = 1; n <= 51; n++)
    await db.write('upsert_ai_memory', { ...m, id: String(n), topic: String(n), updated_at: n })
  const top = await memories()
  expect(top).toHaveLength(50)
  expect(top[0].id).toBe('a')
  expect(top.at(-1)?.id).toBe('3')
  await db.write('delete_ai_memory', { id: 'a' })
  expect(await memories()).toHaveLength(49)
  await db.write('clear_ai_memories', {})
  expect(await memories()).toEqual([])
})
