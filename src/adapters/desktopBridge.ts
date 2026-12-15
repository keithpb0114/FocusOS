import { invoke } from '@tauri-apps/api/core'

export interface WindowResult {
  ok: boolean
  message: string
}

export interface DesktopBridge {
  showFocusPill(): Promise<void>
  hideFocusPill(): Promise<void>
  captureLastWorkWindow(): Promise<WindowResult>
  restoreWorkWindow(): Promise<WindowResult>
  getMonotonicMs(): Promise<number>
  exitApp(): Promise<void>
}

export class TauriDesktopBridge implements DesktopBridge {
  showFocusPill() { return invoke<void>('show_focus_pill') }
  hideFocusPill() { return invoke<void>('hide_focus_pill') }
  captureLastWorkWindow() { return invoke<WindowResult>('capture_last_work_window') }
  restoreWorkWindow() { return invoke<WindowResult>('restore_work_window') }
  getMonotonicMs() { return invoke<number>('get_monotonic_ms') }
  exitApp() { return invoke<void>('exit_app') }
}

export class BrowserMockBridge implements DesktopBridge {
  pillVisible = false
  private captured = false

  async showFocusPill() { this.pillVisible = true }
  async hideFocusPill() { this.pillVisible = false }
  async captureLastWorkWindow() {
    this.captured = true
    return { ok: true, message: '模拟：已记录工作窗口' }
  }
  async restoreWorkWindow() {
    return { ok: this.captured, message: this.captured ? '模拟：已切回工作窗口' : '请先记录工作窗口' }
  }
  async getMonotonicMs() { return Math.floor(performance.now()) }
  async exitApp() {
    this.pillVisible = false
    this.captured = false
  }
}
