import { afterEach, expect, it, vi } from 'vitest'
import { detectRuntime } from './runtime'
import { BrowserMockBridge } from './desktopBridge'
import { BrowserPlaintextStore } from './secretStore'

afterEach(() => vi.unstubAllGlobals())

it('根据 Tauri 注入标记选择运行态', () => {
  expect(detectRuntime()).toBe('browser')
  vi.stubGlobal('isTauri', true)
  expect(detectRuntime()).toBe('tauri')
})

it('浏览器只模拟窗口操作，退出时丢弃记录', async () => {
  const bridge = new BrowserMockBridge()
  const start = await bridge.getMonotonicMs()
  await bridge.showFocusPill()
  expect(bridge.pillVisible).toBe(true)
  await bridge.hideFocusPill()
  expect(bridge.pillVisible).toBe(false)
  expect((await bridge.restoreWorkWindow()).ok).toBe(false)
  expect((await bridge.captureLastWorkWindow()).ok).toBe(true)
  expect((await bridge.restoreWorkWindow()).ok).toBe(true)
  await bridge.exitApp()
  expect((await bridge.restoreWorkWindow()).ok).toBe(false)
  expect(await bridge.getMonotonicMs()).toBeGreaterThanOrEqual(start)
})

it('浏览器凭据按明文读写与清除', async () => {
  const values = new Map<string, string>()
  const store = new BrowserPlaintextStore({
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  })
  expect(store.isEncrypted).toBe(false)
  await store.set('test-only')
  expect([...values.values()]).toEqual(['test-only'])
  expect(await store.get()).toBe('test-only')
  await store.clear()
  expect(await store.get()).toBeNull()
})
