import { afterEach, expect, it, vi } from 'vitest'
import { BrowserStorageAdapter, emptyData } from '../adapters/storageAdapter'
import { exportData } from './dataPortability'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function workspace() {
  vi.resetModules()
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  })
  const { useWorkspace } = await import('./useFocusStore')
  const { bridge } = await import('./windowSync')
  return { state: useWorkspace.getState, set: useWorkspace.setState, w: useWorkspace.getState(), bridge }
}

it('空库仅初始化自动引导一次，导入与清空不重弹，手动重看切回此刻', async () => {
  const { state, w } = await workspace()
  await w.init()
  expect(state().tourOpen).toBe(true)
  await w.closeTour()
  await w.init()
  await w.clear()
  await w.restore(exportData(emptyData()))
  expect(state().tourOpen).toBe(false)
  expect(state().data.settings.onboarding_completed).toBe(false)
  w.navigate('目标清单')
  w.setSettingsOpen(true)
  expect(w.openTour()).toBe(true)
  expect(state()).toMatchObject({ tourOpen: true, page: '今日焦点', tab: 'focus', settingsOpen: false, error: '' })
})

it('旧库即使未完成引导也不打断，工作流、恢复和空闲暂停拒绝重看且保留编辑', async () => {
  const { state, set, w } = await workspace()
  await new BrowserStorageAdapter().write('quick_start', {
    task_id: 'task', step_id: 'step', title: '写摘要', est_minutes: 3,
  })
  await w.init()
  expect(state().ready).toBe(true)
  expect(state().tourOpen).toBe(false)
  w.setSettingsOpen(true)
  for (const busy of [{ loading: true }, { source: 'step' }, { waiting: true }, { guardState: 'idle_paused' }] as const) {
    set(busy)
    expect(w.openTour()).toBe(false)
    expect(state()).toMatchObject({ ...busy, settingsOpen: true, tourOpen: false })
    expect(state().error).toBeTruthy()
    set({ loading: false, source: '', waiting: false, guardState: 'off' })
  }
})

it('休息到期弹出拉回卡，自动关闭引导但不标记完成', async () => {
  const { state, w, bridge } = await workspace()
  const { simulate, sendCard } = await import('./windowSync')
  const clock = vi.spyOn(bridge, 'getMonotonicMs').mockResolvedValue(0)
  await w.init()
  await w.closeTour()
  await w.configure({ guard_enabled_default: true })
  await w.quickStart('写摘要')
  clock.mockResolvedValue(60000)
  await simulate('distraction')
  await w.tick()
  await sendCard({ token: state().card!.token, action: 'rest' })
  await w.tick()
  expect(w.openTour()).toBe(true)
  clock.mockResolvedValue(360000)
  await w.tick()
  expect(state().card?.mode).toBe('resume')
  expect(state().tourOpen).toBe(false)
  expect(state().data.settings.onboarding_completed).toBe(false)
  expect(w.openTour()).toBe(false)
})

it('写入失败保留引导和错误，重试成功才关闭；已完成时不重复写入', async () => {
  const { state, w } = await workspace()
  await w.init()
  const write = vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => { throw Error('写入失败') })
  await w.closeTour(true)
  expect(state().tourOpen).toBe(true)
  expect(state().error).toContain('写入失败')
  expect(state().data.settings.onboarding_completed).toBe(false)
  await w.closeTour(true)
  expect(state().tourOpen).toBe(false)
  const data = await new BrowserStorageAdapter().load()
  expect(data.settings.onboarding_completed).toBe(true)
  expect(data.tasks).toHaveLength(0)
  expect(w.openTour()).toBe(true)
  write.mockClear()
  await w.closeTour(true)
  expect(write).not.toHaveBeenCalled()
})

it('最大化状态初始化、订阅与卸载，迟到的订阅也立即释放', async () => {
  const { state, w, bridge } = await workspace()
  const off = vi.fn()
  vi.spyOn(bridge, 'isWindowMaximized').mockResolvedValue(true)
  const listen = vi.spyOn(bridge, 'onWindowMaximizedChange').mockResolvedValue(off)
  await w.init()
  await w.init()
  expect(listen).toHaveBeenCalledOnce()
  expect(state().windowMaximized).toBe(true)
  const change = listen.mock.calls[0][0]
  change(false)
  expect(state().windowMaximized).toBe(false)
  w.dispose()
  change(true)
  expect(state().windowMaximized).toBe(false)
  expect(off).toHaveBeenCalledOnce()
  listen.mockImplementationOnce(async () => {
    w.dispose()
    return off
  })
  await w.init()
  expect(off).toHaveBeenCalledTimes(2)
})
