import { expect, it, vi } from 'vitest'
import { BrowserStorageAdapter, emptyData, SqliteStorageAdapter } from './storageAdapter'
import { invoke } from '@tauri-apps/api/core'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

function browser() {
  const old = JSON.parse(JSON.stringify(emptyData()))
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
