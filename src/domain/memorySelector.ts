import type { AiMemoryEntry, Goal, MemoryScope } from './entities'
import { hasSensitiveCredential } from './memoryPrivacy'

function tokens(value: string) {
  const result = new Set<string>()
  for (const word of value
    .normalize('NFKC')
    .toLowerCase()
    .match(/[\p{Script=Han}]+|[a-z0-9]+/gu) ?? []) {
    result.add(word)
    if (/\p{Script=Han}/u.test(word))
      for (let i = 1; i < word.length; i++) result.add(word.slice(i - 1, i + 1))
  }
  return result
}
function allowed(m: AiMemoryEntry) {
  return (
    (m.scope === 'goal'
      ? !!m.goal_id
      : (m.scope === 'reflection' || m.scope === 'coping') && m.goal_id === null) &&
    !hasSensitiveCredential(m)
  )
}
export function selectRelevantMemories(
  memories: readonly AiMemoryEntry[],
  options: {
    scope?: MemoryScope
    goalId?: string
    queryText?: string
    now?: number
    limit?: number
  },
) {
  const { scope, goalId, queryText = '', now = Date.now(), limit = 5 } = options
  const query = tokens(queryText)
  const overlap = (value: string) => [...tokens(value)].filter((t) => query.has(t)).length
  return memories
    .filter(
      (m) => (!scope || m.scope === scope) && (m.scope !== 'goal' || m.goal_id === goalId) && allowed(m),
    )
    .map((m) => ({
      m,
      relevance: 3 * overlap(m.topic) + overlap(m.difficulty) + overlap(m.effective_strategy),
      rank: Math.log1p(m.use_count) - Math.max(0, now - m.updated_at) / (14 * 86400_000),
    }))
    .sort((a, b) => b.relevance - a.relevance || b.rank - a.rank || b.m.updated_at - a.m.updated_at)
    .slice(0, limit)
    .map(({ m }) => m)
}
export function selectMemoriesForConsolidation(
  memories: readonly AiMemoryEntry[],
  goals: readonly Goal[],
) {
  const active = new Set(goals.filter((g) => !g.is_deleted && g.status === 'active').map((g) => g.id))
  return memories
    .filter((m) => allowed(m) && (!m.goal_id || active.has(m.goal_id)))
    .sort((a, b) => (a.goal_id ?? '').localeCompare(b.goal_id ?? ''))
}
// Don't leave a second plaintext copy of deleted memories in a pending proposal.
export async function memoryFingerprints(memories: AiMemoryEntry[]) {
  const encoder = new TextEncoder()
  const entries = await Promise.all(
    memories.map(async (m) => {
      const content = JSON.stringify([
        m.scope,
        m.goal_id,
        m.topic,
        m.difficulty,
        m.effective_strategy,
        m.cognitive_tag,
        m.updated_at,
      ])
      const digest = await crypto.subtle.digest('SHA-256', encoder.encode(content))
      return [
        m.id,
        Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join(''),
      ] as const
    }),
  )
  return Object.fromEntries(entries)
}
