import { expect, it, vi } from 'vitest'
import { BrowserMockBridge } from '../adapters/desktopBridge'
import { createFocusStore, useWorkspace } from './useFocusStore'
import { bridge, simulate, sendCard } from './windowSync'
import { TimerService } from './timerService'

it('快速开始串行防重，拉回失败提示六秒、仅结算一次且护航可重启', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 1, 1, 10))
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
  })
  const post = vi.fn()
  vi.stubGlobal('fetch', post)
  let mono = 0
  vi.spyOn(bridge, 'getMonotonicMs').mockImplementation(async () => mono)
  const restore = vi.spyOn(bridge, 'restoreWorkWindow')
    .mockResolvedValueOnce({ ok: false, message: '请手动切回' })
    .mockRejectedValueOnce(new Error('restore failed'))
  const deduct = vi.spyOn(TimerService.prototype, 'deduct')
  try {
    const state = useWorkspace.getState
    const w = state()
    await w.init()
    w.navigate('设置中心')
    expect(state().settingsOpen).toBe(true)
    w.setSettingsOpen(false)
    expect(state().settingsOpen).toBe(false)
    await w.configure({ guard_enabled_default: true })
    await w.quickStart('  ')
    useWorkspace.setState({ loading: true })
    await w.quickStart('加载中')
    useWorkspace.setState({ loading: false })
    expect(state().data.tasks).toHaveLength(0)
    await Promise.all([w.quickStart(' 写标题 '), w.quickStart('重复')])
    expect(post).not.toHaveBeenCalled()
    expect(state().data.tasks).toHaveLength(1)
    expect(state().data.micro_steps).toHaveLength(1)
    const { id } = state().data.micro_steps[0]
    expect(state().data.micro_steps[0]).toMatchObject({ title: '写标题', est_minutes: 3, status: 'running' })
    expect(state().pill?.id).toBe(id)
    let rounds = 0
    for (const notice of ['请手动切回', '未能切回工作窗口，请手动切回，计时已继续']) {
      mono += 60000
      await simulate('distraction')
      await w.tick()
      const token = state().card!.token
      await sendCard({ token, action: 'restore' })
      await w.tick()
      expect(state().error).toBe(notice)
      expect(state().pill).toMatchObject({ id, notice })
      expect(state().card).toBeNull()
      expect(state().guardState).toBe('watching')
      expect(state().data.active_timer_state?.micro_step_id).toBe(id)
      expect(restore).toHaveBeenCalledTimes(++rounds)
      expect(deduct).toHaveBeenCalledTimes(rounds)
      expect(state().data.step_sessions.map((s) => s.duration_sec)).toEqual(
        Array(rounds).fill([15, 45]).flat(),
      )
      await vi.advanceTimersByTimeAsync(6000)
      await w.tick()
      expect(state().pill?.notice).toBeUndefined()
      expect(vi.getTimerCount()).toBe(0)
    }
    await w.pause()
    expect(state().data.active_timer_state).toBeNull()
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})

it('经 bridge 调度微条、时钟、记录、切回和退出', async () => {
  const bridge = new BrowserMockBridge()
  vi.spyOn(bridge, 'getMonotonicMs').mockResolvedValue(42)
  const store = createFocusStore(bridge, 'browser')
  const actions = store.getState()
  await actions.readClock()
  expect(store.getState().monotonicMs).toBe(42)
  await actions.showFocusPill()
  expect(bridge.pillVisible && store.getState().previewVisible).toBe(true)
  await actions.hideFocusPill()
  expect(bridge.pillVisible || store.getState().previewVisible).toBe(false)
  await actions.captureLastWorkWindow()
  await actions.restoreWorkWindow()
  expect(store.getState().message).toContain('已切回')
  await actions.exitApp()
  expect((await bridge.restoreWorkWindow()).ok).toBe(false)
})

it('延迟到切窗后才记录，调用失败后允许重试', async () => {
  vi.useFakeTimers()
  try {
    const bridge = new BrowserMockBridge()
    const capture = vi.spyOn(bridge, 'captureLastWorkWindow').mockRejectedValueOnce('记录失败')
    const store = createFocusStore(bridge, 'tauri')
    const pending = store.getState().captureLastWorkWindow(3000)
    expect(capture).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(3000)
    await pending
    expect(store.getState()).toMatchObject({ busy: false, message: '记录失败' })
    await store.getState().captureLastWorkWindow()
    expect(capture).toHaveBeenCalledTimes(2)
  } finally {
    vi.useRealTimers()
  }
})
