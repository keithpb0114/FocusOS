import type { StepSession } from './entities'

export function toLocalDateString(ms = Date.now()) {
  const d = new Date(ms)
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
}

export function shouldAutoSettleRecovery(checkpoint: number, now = Date.now()) {
  return toLocalDateString(checkpoint) !== toLocalDateString(now) || now - checkpoint > 4 * 3600_000
}

// Anchor the monotonic duration at the original wall time; never bill a wall-clock jump.
export function splitSessionAcrossMidnight(
  micro_step_id: string,
  start: number,
  seconds: number,
): StepSession[] {
  const end = start + seconds * 1000
  const sessions: StepSession[] = []
  let cursor = start,
    billed = 0
  do {
    const midnight = new Date(cursor)
    midnight.setHours(24, 0, 0, 0)
    const until = Math.min(end, midnight.getTime())
    const cumulative = Math.floor((until - start) / 1000)
    sessions.push({
      id: crypto.randomUUID(),
      micro_step_id,
      local_date: toLocalDateString(cursor),
      started_at: cursor,
      ended_at: until,
      duration_sec: cumulative - billed,
      carried_from_split: false,
      deducted_for_distraction: false,
    })
    billed = cumulative
    cursor = until
  } while (cursor < end)
  return sessions
}
