import { invoke } from '@tauri-apps/api/core'

import { emit, listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'

export interface WatchConfig {
  token: number
  distraction_keywords: string[]
  distraction_processes: string[]
  guard_grace_sec: number
  watch_distraction: boolean
  idle_pause_sec: number
}
export interface Detection {
  token: number
  end: number
  seconds: number
  ranges: [number, number][]
  hit: { matched_target: string; match_type: 'keyword' | 'process' }
}
export interface WindowResult {
  ok: boolean
  message: string
}

export interface DesktopBridge {
  minimizeWindow(): Promise<void>
  toggleMaximizeWindow(): Promise<void>
  isWindowMaximized(): Promise<boolean>
  onWindowMaximizedChange(fn: (maximized: boolean) => void): Promise<() => void>
  hideMainWindow(): Promise<void>
  showFocusPill(): Promise<void>
  hideFocusPill(): Promise<void>
  resizePill(height: number): Promise<void>
  captureLastWorkWindow(): Promise<WindowResult>
  restoreWorkWindow(): Promise<WindowResult>
  getMonotonicMs(): Promise<number>
  exitApp(): Promise<void>
  on<T>(name: string, fn: (value: T) => void): Promise<() => void>
  send(name: string, data?: unknown): Promise<void>
  startWatch(config: WatchConfig): Promise<void>
  stopWatch(): Promise<void>
  pauseWatch(waitToken?: number, thresholdMs?: number): Promise<void>
  setCard(visible: boolean, editing: boolean): Promise<void>
  notify(message: string): Promise<void>
  openMain(): Promise<void>
  tray(running: boolean): Promise<void>
  processes(): Promise<string[]>
  snap(): Promise<() => void>
}

export class TauriDesktopBridge implements DesktopBridge {
  minimizeWindow() {
    return getCurrentWindow().minimize()
  }
  toggleMaximizeWindow() {
    return getCurrentWindow().toggleMaximize()
  }
  isWindowMaximized() {
    return getCurrentWindow().isMaximized()
  }
  async onWindowMaximizedChange(fn: (maximized: boolean) => void) {
    const win = getCurrentWindow()
    let revision = 0
    const off = await win.onResized(async () => {
      const current = ++revision
      const maximized = await win.isMaximized()
      if (current === revision) fn(maximized)
    })
    return () => {
      revision++
      off()
    }
  }
  hideMainWindow() {
    return getCurrentWindow().hide()
  }
  on<T>(name: string, fn: (value: T) => void) {
    return listen<T>(name, (e) => fn(e.payload))
  }
  send(name: string, data?: unknown) {
    return emit(name, data)
  }
  startWatch(config: WatchConfig) {
    return invoke<void>('start_foreground_watch', { config })
  }
  stopWatch() {
    return invoke<void>('stop_foreground_watch')
  }
  pauseWatch(waitToken?: number, thresholdMs?: number) {
    return invoke<void>('pause_distraction_watch', { waitToken, thresholdMs })
  }
  setCard(visible: boolean, editing: boolean) {
    return invoke<void>('set_pullback_card', { visible, editing })
  }
  notify(message: string) {
    return invoke<void>('send_fallback_notification', { message })
  }
  openMain() {
    return invoke<void>('open_main')
  }
  tray(running: boolean) {
    return invoke<void>('update_tray', { running })
  }
  processes() {
    return invoke<string[]>('list_running_processes')
  }
  async snap() {
    let timer: ReturnType<typeof setTimeout>
    const off = await getCurrentWindow().onMoved(() => {
      clearTimeout(timer)
      timer = setTimeout(() => invoke('snap_pill'), 180)
    })
    return () => {
      clearTimeout(timer)
      off()
    }
  }
  resizePill(height: number) {
    return invoke<void>('resize_focus_pill', { height })
  }
  showFocusPill() {
    return invoke<void>('show_focus_pill')
  }
  hideFocusPill() {
    return invoke<void>('hide_focus_pill')
  }
  captureLastWorkWindow() {
    return invoke<WindowResult>('capture_last_work_window')
  }
  restoreWorkWindow() {
    return invoke<WindowResult>('restore_work_window')
  }
  getMonotonicMs() {
    return invoke<number>('get_monotonic_ms')
  }
  exitApp() {
    return invoke<void>('exit_app')
  }
}

export class BrowserMockBridge implements DesktopBridge {
  async minimizeWindow() {}
  async toggleMaximizeWindow() {}
  async isWindowMaximized() {
    return false
  }
  async onWindowMaximizedChange(_fn: (maximized: boolean) => void) {
    return () => {}
  }
  async hideMainWindow() {}
  pillVisible = false
  cardVisible = false
  editing = false
  running = false
  mainVisible = true
  notification = ''
  watch: WatchConfig | null = null
  waiting?: number
  private listeners = new Map<string, Set<(data: unknown) => void>>()
  async on<T>(name: string, fn: (value: T) => void) {
    const handlers = this.listeners.get(name) ?? new Set()
    handlers.add(fn as (v: unknown) => void)
    this.listeners.set(name, handlers)
    return () => {
      handlers.delete(fn as (v: unknown) => void)
    }
  }
  async send(name: string, data?: unknown) {
    this.listeners.get(name)?.forEach((fn) => fn(data))
  }
  async startWatch(config: WatchConfig) {
    this.watch = config
    this.waiting = undefined
  }
  async stopWatch() {
    this.watch = null
    this.waiting = undefined
  }
  async pauseWatch(waitToken?: number, thresholdMs?: number) {
    this.watch = null
    this.waiting = thresholdMs !== undefined && thresholdMs > 0 ? waitToken : undefined
  }
  async setCard(visible: boolean, editing: boolean) {
    this.cardVisible = visible
    this.editing = editing
  }
  async notify(message: string) {
    this.notification = message
  }
  async openMain() {
    this.mainVisible = true
  }
  async tray(running: boolean) {
    this.running = running
  }
  async processes() {
    return ['chrome.exe', 'douyin.exe', 'notepad.exe']
  }
  async snap() {
    return () => {}
  }
  async simulate(kind: 'idle' | 'returned' | 'distraction') {
    if (kind === 'returned') {
      if (this.waiting === undefined) return
      const token = this.waiting
      this.waiting = undefined
      return this.send('guard:user_returned', token)
    }
    const c = this.watch
    if (!c) return
    const end = await this.getMonotonicMs(),
      token = c.token,
      seconds = c.guard_grace_sec
    if (kind === 'idle') {
      if (c.idle_pause_sec <= 0) return
      await this.pauseWatch(token, c.idle_pause_sec * 1000)
      return this.send('guard:idle_detected', { token, seconds: c.idle_pause_sec, end })
    }
    if (!c.watch_distraction) return
    const matched_target = c.distraction_keywords[0] ?? c.distraction_processes[0]
    if (!matched_target) return
    await this.pauseWatch()
    return this.send('guard:distraction_detected', {
      token,
      end,
      seconds,
      ranges: [[end - seconds * 1000, end]],
      hit: { matched_target, match_type: c.distraction_keywords.length ? 'keyword' : 'process' },
    })
  }
  private captured = false

  pillHeight = 64
  async resizePill(height: number) {
    this.pillHeight = Math.max(64, Math.min(132, height))
  }
  async showFocusPill() {
    this.pillVisible = true
  }
  async hideFocusPill() {
    this.pillVisible = false
  }
  async captureLastWorkWindow() {
    this.captured = true
    return { ok: true, message: '模拟：已记录工作窗口' }
  }
  async restoreWorkWindow() {
    return { ok: this.captured, message: this.captured ? '模拟：已切回工作窗口' : '请先记录工作窗口' }
  }
  async getMonotonicMs() {
    return Math.floor(performance.now())
  }
  async exitApp() {
    this.pillVisible = false
    this.captured = false
  }
}
