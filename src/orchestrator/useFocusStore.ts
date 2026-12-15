import { create } from 'zustand'
import { BrowserMockBridge, TauriDesktopBridge, type DesktopBridge } from '../adapters/desktopBridge'
import { detectRuntime } from '../adapters/runtime'

interface FocusState {
  runtime: ReturnType<typeof detectRuntime>
  monotonicMs: number | null
  previewVisible: boolean
  message: string
  busy: boolean
  readClock(): Promise<void>
  showFocusPill(): Promise<void>
  hideFocusPill(): Promise<void>
  captureLastWorkWindow(delayMs?: number): Promise<void>
  restoreWorkWindow(): Promise<void>
  exitApp(): Promise<void>
}

export function createFocusStore(bridge: DesktopBridge, runtime: FocusState['runtime']) {
  return create<FocusState>((set, get) => {
    async function run(action: () => Promise<Partial<FocusState>>) {
      if (get().busy) return
      set({ busy: true })
      try {
        set(await action())
      } catch (error) {
        set({ message: String(error) })
      } finally {
        set({ busy: false })
      }
    }

    return {
      runtime, monotonicMs: null, previewVisible: false, message: '等待操作', busy: false,
      readClock: () => run(async () => ({
        monotonicMs: await bridge.getMonotonicMs(), message: '已读取单调时钟',
      })),
      showFocusPill: () => run(async () => {
        await bridge.showFocusPill()
        return { previewVisible: runtime === 'browser', message: '已显示微条' }
      }),
      hideFocusPill: () => run(async () => {
        await bridge.hideFocusPill()
        return { previewVisible: false, message: '已隐藏微条' }
      }),
      captureLastWorkWindow: (delayMs = 0) => run(async () => {
        if (delayMs) {
          set({ message: '请现在切到工作窗口…' })
          await new Promise(resolve => setTimeout(resolve, delayMs))
        }
        const result = await bridge.captureLastWorkWindow()
        return { message: result.message }
      }),
      restoreWorkWindow: () => run(async () => {
        const result = await bridge.restoreWorkWindow()
        return { message: result.message }
      }),
      exitApp: () => run(async () => {
        await bridge.exitApp()
        return { previewVisible: false }
      }),
    }
  })
}

const runtime = detectRuntime()
export const useFocusStore = createFocusStore(
  runtime === 'tauri' ? new TauriDesktopBridge() : new BrowserMockBridge(), runtime,
)
