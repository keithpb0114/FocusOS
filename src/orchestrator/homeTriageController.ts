import type { HomeCandidate } from '../domain/taskContinuity'
import { requestHomeTriage, type HomeTriageClient, type HomeSuggestion } from '../workflows'

export interface HomeInput {
  today: string
  candidates: HomeCandidate[]
  todayEffectiveMin: number
}
export function triageFingerprint({ today, candidates }: HomeInput) {
  return JSON.stringify([
    today,
    candidates[0].task.id,
    candidates.map(({ task, progressState, remainingCount }) => [
      task.id,
      task.title,
      task.plan_revision ?? 0,
      task.is_today_focus,
      progressState,
      task.snoozed_date ?? null,
      remainingCount,
    ]),
  ])
}
type RecordState = { status: 'pending' | 'settled' | 'dismissed' | 'aborted' | 'failed'; until?: number }
const cooldown = 300_000

export function homeTriageController(
  input: () => HomeInput | null,
  client: HomeTriageClient,
  publish: (suggestion: HomeSuggestion | null) => void,
) {
  const triageHistory = new Map<string, RecordState>()
  let generation = 0
  let current:
    | {
        key: string
        generation: number
        controller: AbortController
        sent: boolean
        suggestion?: HomeSuggestion
      }
    | undefined
  function remember(key: string, record: RecordState) {
    triageHistory.delete(key)
    triageHistory.set(key, record)
    if (triageHistory.size > 20) triageHistory.delete(triageHistory.keys().next().value!)
  }
  function invalidate() {
    generation++
    const old = current
    current = undefined
    if (!old) return
    if (triageHistory.get(old.key)?.status === 'pending') {
      if (old.sent) remember(old.key, { status: 'aborted', until: Date.now() + cooldown })
      else triageHistory.delete(old.key)
    }
    old.controller.abort()
    if (old.suggestion) publish(null)
  }
  function matches(token: number, key: string) {
    if (generation !== token || current?.key !== key) return false
    const live = input()
    return !!live && triageFingerprint(live) === key
  }
  function sync() {
    const live = input()
    const key = live && triageFingerprint(live)
    if (current && current.key !== key) invalidate()
    if (!live || !key || current) return
    const record = triageHistory.get(key)
    if (record && (record.until == null || record.until > Date.now())) return
    const token = ++generation
    const controller = new AbortController()
    current = { key, generation: token, controller, sent: false }
    remember(key, { status: 'pending' })
    void requestHomeTriage(live.candidates, live.todayEffectiveMin, client, controller.signal, () => {
      if (!matches(token, key)) return false
      current!.sent = true
      return true
    })
      .then((result) => {
        if (!matches(token, key)) {
          if (generation === token) invalidate()
          return
        }
        remember(key, { status: 'settled' })
        if (result) {
          current!.suggestion = result
          publish(result)
        } else current = undefined
      })
      .catch(() => {
        if (generation !== token) return
        remember(key, { status: 'failed', until: Date.now() + cooldown })
        current = undefined
      })
  }
  function take(suggestion: HomeSuggestion, dismiss = false) {
    if (!current || current.suggestion !== suggestion) return null
    const valid = matches(current.generation, current.key)
    if (valid && dismiss) remember(current.key, { status: 'dismissed' })
    invalidate()
    return valid && !dismiss ? suggestion.taskId : null
  }
  return { sync, invalidate, take }
}
