import { expect, it, vi } from 'vitest'
import { BrowserMockBridge } from '../adapters/desktopBridge'
import { createFocusStore } from './useFocusStore'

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
