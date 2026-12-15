import type { DesktopBridge } from '../adapters/desktopBridge'
import type { StorageAdapter } from '../adapters/storageAdapter'
import type { ActiveTimerState, Settlement, Split } from '../domain/entities'
import { shouldAutoSettleRecovery, splitSessionAcrossMidnight } from '../domain/time'

export function elapsedSeconds(timer: ActiveTimerState, mono: number) {
  return Math.max(timer.accumulated_sec, Math.floor((mono - timer.started_at_mono) / 1000))
}
function fresh(micro_step_id: string, mono: number, wall: number): ActiveTimerState {
  return {
    id: 'current',
    micro_step_id,
    started_at_mono: mono,
    started_at_wall: wall,
    accumulated_sec: 0,
    last_checkpoint_wall: wall,
    guard_enabled: false,
  }
}
function settlement(t: ActiveTimerState, seconds: number, completed_at?: number): Settlement {
  return {
    micro_step_id: t.micro_step_id,
    sessions: splitSessionAcrossMidnight(t.micro_step_id, t.started_at_wall, seconds),
    completed_at,
  }
}

// The store serializes all lease mutations, including checkpoint ticks.
export class TimerService {
  current: ActiveTimerState | null = null
  waiting = false
  seconds = 0
  constructor(
    private db: StorageAdapter,
    private bridge: Pick<DesktopBridge, 'getMonotonicMs'>,
    private now = Date.now,
  ) {}
  private adopt(timer: ActiveTimerState | null, waiting = false) {
    this.current = timer
    this.waiting = waiting
    this.seconds = timer?.accumulated_sec ?? 0
  }
  async recover() {
    const t = (await this.db.load()).active_timer_state
    this.adopt(t, !!t)
    if (t && shouldAutoSettleRecovery(t.last_checkpoint_wall, this.now())) await this.pause()
  }
  async tick() {
    const t = this.current
    if (!t || this.waiting) return
    this.seconds = elapsedSeconds(t, await this.bridge.getMonotonicMs())
    if (this.seconds - t.accumulated_sec >= 15) {
      const updated = { ...t, accumulated_sec: this.seconds, last_checkpoint_wall: this.now() }
      await this.db.write('upsert_active_timer', updated)
      this.current = updated
    }
  }
  async start(id: string) {
    if (this.current?.micro_step_id === id && !this.waiting) return
    if (this.current) await this.pause()
    const t = fresh(id, await this.bridge.getMonotonicMs(), this.now())
    await this.db.write('upsert_active_timer', t)
    this.adopt(t)
  }
  async setGuard(enabled: boolean) {
    if (!this.current || this.current.guard_enabled === enabled) return
    const next = { ...this.current, guard_enabled: enabled }
    await this.db.write('upsert_active_timer', next)
    this.current = next
  }
  async freeze(end: number) {
    const t = this.current!
    const frozen = {
      ...t,
      guard_enabled: false,
      accumulated_sec: elapsedSeconds(t, end),
      last_checkpoint_wall: this.now(),
    }
    await this.db.write('upsert_active_timer', frozen)
    this.adopt(frozen, true)
  }
  async idle(end: number, seconds: number) {
    const t = this.current!
    const valid = Math.max(0, elapsedSeconds(t, end) - seconds)
    await this.db.write('settle_timer_sessions', { ...settlement(t, valid), idle_sec: seconds })
    this.adopt(null)
  }
  async deduct(ranges: [number, number][]) {
    const t = this.current!,
      total = t.accumulated_sec
    const seg = settlement(t, total)
    let cursor = 0
    const sessions: Settlement['sessions'] = []
    function append(until: number, deducted: boolean) {
      const stop = Math.min(until, total)
      if (stop <= cursor) return
      const rows = splitSessionAcrossMidnight(
        t.micro_step_id,
        t.started_at_wall + cursor * 1000,
        stop - cursor,
      )
      for (const row of rows) row.deducted_for_distraction = deducted
      sessions.push(...rows)
      cursor = stop
    }
    for (const [a, b] of ranges) {
      append(Math.floor((a - t.started_at_mono) / 1000), false)
      append(Math.floor((b - t.started_at_mono) / 1000), true)
    }
    append(total, false)
    if (sessions.length) seg.sessions = sessions
    await this.db.write('settle_timer_sessions', seg)
    this.adopt(null)
  }
  async allowDistraction() {
    const t = this.current!
    await this.db.write('settle_timer_sessions', {
      ...settlement(t, t.accumulated_sec),
      false_positive: true,
    })
    this.adopt(null)
  }
  async pause(complete = false) {
    const t = this.current
    if (!t) return
    const seconds = this.waiting ? t.accumulated_sec : elapsedSeconds(t, await this.bridge.getMonotonicMs())
    await this.db.write('settle_timer_sessions', settlement(t, seconds, complete ? this.now() : undefined))
    this.adopt(null)
  }
  async split(p: Split, resumePaused = false) {
    if (resumePaused && !this.current) {
      const timer = fresh(p.steps[0].id, await this.bridge.getMonotonicMs(), this.now())
      await this.db.write('commit_w2_split', { ...p, timer })
      this.adopt(timer)
      return
    }
    const t = this.current
    if (t?.micro_step_id !== p.id) return this.db.write('commit_w2_split', p)
    if (this.waiting) throw new Error('请先继续或暂停上次计时')
    const mono = await this.bridge.getMonotonicMs()
    const timer = fresh(p.steps[0].id, mono, this.now())
    await this.db.write('commit_w2_split', {
      ...p,
      settlement: settlement(t, elapsedSeconds(t, mono)),
      timer,
    })
    this.adopt(timer)
  }
  async clear() {
    await this.db.write('clear_business_data')
    this.adopt(null)
  }
}
