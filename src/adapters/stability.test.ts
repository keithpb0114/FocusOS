import { afterEach, expect, it, vi } from 'vitest'
import { fetch as desktopFetch } from '@tauri-apps/plugin-http'
import { TauriHttpAdapter, ViteProxyHttpAdapter } from './httpAdapter'
import { BrowserStorageAdapter, emptyData } from './storageAdapter'

vi.mock('@tauri-apps/plugin-http', () => ({ fetch: vi.fn() }))

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it.each([TauriHttpAdapter, ViteProxyHttpAdapter])('%s 超时释放挂起请求，外部取消保留原始原因', async (Adapter) => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', desktopFetch)
  const send = vi.mocked(desktopFetch).mockImplementation(() => new Promise(() => {}))
  const adapter = new Adapter()
  const controller = new AbortController()
  const pending = expect(adapter.post('key', {}, controller.signal)).rejects.toThrow('AI 请求超时，请稍后重试')
  const signal = send.mock.calls[0][1]!.signal!
  await vi.advanceTimersByTimeAsync(44_999)
  expect(signal.aborted).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  await pending
  expect(signal.aborted).toBe(true)
  expect(controller.signal.aborted).toBe(false)
  const cancelled = adapter.post('key', {}, controller.signal)
  controller.abort(new Error('用户取消'))
  await expect(cancelled).rejects.toThrow('用户取消')
  expect(vi.getTimerCount()).toBe(0)
  send.mockResolvedValueOnce(Response.json({ ok: true }))
  await expect(adapter.post('key', {})).resolves.toEqual({ ok: true })
  expect(vi.getTimerCount()).toBe(0)
})

it('损坏缓存回退完整基线，清空、导入不依赖旧缓存', async () => {
  for (const broken of ['{', 'null', '[]', '0', '"abc"', '{"tasks":{},"settings":null,"ai_memories":1}', '{"ai_memories":[null],"micro_steps":[null]}']) {
    let raw = broken
    const db = new BrowserStorageAdapter({ getItem: () => raw, setItem: (_, v) => { raw = v } })
    expect(await db.load()).toEqual(emptyData())
    await db.write('clear_business_data')
    expect(JSON.parse(raw)).toEqual(emptyData())
    raw = broken
    const data = emptyData()
    data.settings.theme = 'dark'
    await db.write('import_data', { ...data, settings: { ...data.settings, disclosure_accepted: false } })
    expect((await db.load()).settings.theme).toBe('dark')
  }
  const db = new BrowserStorageAdapter({
    getItem: () => JSON.stringify({
      settings: { theme: 'dark', distraction_keywords: null, disclosure_accepted: 'false' },
      execution_preferences: { habits: ['先写标题'] },
    }),
    setItem: vi.fn(),
  })
  const baseline = emptyData()
  baseline.settings.theme = 'dark'
  baseline.execution_preferences.habits = ['先写标题']
  expect(await db.load()).toEqual(baseline)
})
