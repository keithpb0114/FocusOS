import type { HarnessActivity, HarnessTraceEntry } from '../workflows'
import type { DesktopBridge, Detection } from '../adapters/desktopBridge'
import type { DataState, Theme } from '../domain/entities'
import type { Draft } from './confirmGateways'
import type { TimerService } from './timerService'

export type GuardState = 'off' | 'watching' | 'pullback_open' | 'w2_splitting' | 'snoozed' | 'idle_paused'
export type Choice = 'restore' | 'stuck' | 'rest' | 'allow' | 'resume' | 'cancel'
export type CardView = CardState & { theme: Theme }
export type CardState = {
  token: number
  id: string
  title: string
  stuck_count: number
  mode: 'choice' | 'split' | 'resume'
  message: string
  reason?: string
  draft?: Draft & { card: Extract<Draft['card'], { type: 'split_card' }> }
  activity?: HarnessActivity
  traceSteps?: HarnessTraceEntry[]
  evidenceWarning?: string
  loading?: boolean
  error?: string
}
export type CardIntent = {
  token: number
  action: Choice | 'ask' | 'confirm' | 'reason'
  reason?: string
  card?: Draft['card']
}
export type PillView = {
  mode: 'running' | 'next_prompt' | 'segment_done' | 'all_done'
  id: string
  title: string
  seconds: number
  theme: Theme
  est_minutes?: number
  completed_title?: string
  notice?: string
}
export type PillIntent = {
  id: string
  action: 'pause' | 'complete' | 'stuck' | 'main' | 'start_next' | 'dismiss_next'
}

export class DistractionGuardController {
  state: GuardState = 'off'
  card: CardState | null = null
  private token = 0
  private configKey = ''
  private watchDistraction = false
  private idlePauseSec = 0
  private id = ''
  private allowed = new Set<string>()
  private pending?: Detection
  private due = 0
  constructor(
    private timer: TimerService,
    private bridge: DesktopBridge,
  ) {}
  get locked() {
    return this.state === 'pullback_open' || this.state === 'w2_splitting'
  }
  private async stop() {
    this.token++
    this.configKey = ''
    this.pending = undefined
    this.state = 'off'
    this.card = null
    await this.bridge.stopWatch()
  }
  async reset() {
    await this.stop()
    this.allowed.clear()
    this.id = ''
  }
  async sync(data: DataState) {
    const current = this.timer.current?.micro_step_id
    const step = data.micro_steps.find((s) => s.id === this.id && !s.is_deleted && s.status !== 'completed')
    if (this.locked) return
    const s = data.settings
    if (this.state === 'snoozed' || this.state === 'idle_paused') {
      const keep = this.state === 'snoozed' ? s.guard_enabled_default : s.idle_pause_min > 0
      if (!current && step && keep) return
      await this.stop()
    }
    if (current && current !== this.id) {
      this.id = current
      this.allowed.clear()
    }
    const running = !!current && !this.timer.waiting
    const watchDistraction = running && s.guard_enabled_default
    const idlePauseSec = running && s.idle_pause_min > 0 ? s.idle_pause_min * 60 : 0
    const needWatch = watchDistraction || idlePauseSec > 0
    await this.timer.setGuard(watchDistraction)
    if (data.active_timer_state) data.active_timer_state.guard_enabled = watchDistraction
    if (!needWatch) {
      if (this.state === 'watching') await this.stop()
      return
    }
    const options = {
      watch_distraction: watchDistraction,
      idle_pause_sec: idlePauseSec,
      distraction_keywords: s.distraction_keywords.filter(
        (k) => !this.allowed.has('keyword:' + k.toLowerCase()),
      ),
      distraction_processes: s.distraction_processes.filter(
        (k) => !this.allowed.has('process:' + k.toLowerCase()),
      ),
      guard_grace_sec: s.guard_grace_sec,
    }
    const configKey = JSON.stringify([current, options])
    if (this.configKey === configKey) return
    await this.bridge.startWatch({ ...options, token: ++this.token })
    this.configKey = configKey
    this.watchDistraction = watchDistraction
    this.idlePauseSec = idlePauseSec
    this.state = 'watching'
  }
  private show(data: DataState, mode: CardView['mode'], message: string) {
    const { id, title, stuck_count } = data.micro_steps.find((s) => s.id === this.id)!
    this.card = { id, title, stuck_count, mode, message, token: ++this.token }
  }
  async detected(data: DataState, event: Detection) {
    if (this.state !== 'watching' || event.token !== this.token || !this.watchDistraction) return
    await this.timer.freeze(event.end)
    this.pending = event
    this.state = 'pullback_open'
    this.show(data, 'choice', '刚才去了 ' + event.hit.matched_target + '，要回到这一步吗？')
  }
  async idle(event: Pick<Detection, 'token' | 'end' | 'seconds'>) {
    if (this.state !== 'watching' || event.token !== this.token || this.idlePauseSec <= 0) return
    await this.timer.idle(event.end, event.seconds)
    this.state = 'idle_paused'
    this.configKey = ''
    await this.bridge.pauseWatch(this.token, this.idlePauseSec * 1000)
  }
  returned(data: DataState, token: number) {
    if (this.state === 'idle_paused' && token === this.token)
      this.show(data, 'resume', '欢迎回来，继续刚才那一步吗？')
  }
  async tick(data: DataState) {
    if (this.state === 'snoozed' && !this.card && (await this.bridge.getMonotonicMs()) >= this.due)
      this.show(data, 'resume', '休息结束，准备好了吗？')
  }
  async split(data: DataState, id: string) {
    if (this.timer.current?.micro_step_id !== id || this.timer.waiting) return
    await this.timer.pause()
    await this.beginSplit(data)
  }
  private async beginSplit(data: DataState) {
    await this.stop()
    this.state = 'w2_splitting'
    this.show(data, 'split', '')
  }
  async choose(data: DataState, choice: Choice): Promise<string | void> {
    let notice: string | undefined
    if (!this.card) return
    const id = this.id
    if (this.state === 'pullback_open') {
      const { ranges, hit } = this.pending!
      if (choice === 'allow') {
        await this.timer.allowDistraction()
        this.allowed.add(hit.match_type + ':' + hit.matched_target.toLowerCase())
      } else if (choice === 'cancel') {
        await this.timer.pause()
        return this.stop()
      } else {
        if (!['restore', 'stuck', 'rest'].includes(choice)) return
        await this.timer.deduct(ranges)
        if (choice === 'stuck') return this.beginSplit(data)
        if (choice === 'rest') {
          await this.stop()
          this.state = 'snoozed'
          this.due = (await this.bridge.getMonotonicMs()) + 300000
          return
        }
        const fallback = '未能切回工作窗口，请手动切回，计时已继续'
        try {
          const result = await this.bridge.restoreWorkWindow()
          if (!result.ok) notice = result.message || fallback
        } catch {
          notice = fallback
        }
      }
    } else if (choice === 'cancel') {
      const resume = this.state === 'w2_splitting'
      await this.stop()
      if (resume) await this.timer.start(id)
      return
    } else if (this.card.mode !== 'resume' || choice !== 'resume') return
    await this.stop()
    await this.timer.start(id)
    return notice
  }
}
