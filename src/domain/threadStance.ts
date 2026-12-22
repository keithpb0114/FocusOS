import { z } from 'zod'
import { hasSensitiveCredential, redactContext } from './memoryPrivacy'
import type { ThoughtThread, ThreadStance } from './entities'

export const stanceInput = z.object({
  mode: z.enum(['listen', 'advise', 'balanced']),
  note: z.string().max(80).optional(),
})
export const storedStance = stanceInput
  .extend({
    source: z.enum(['user', 'model']),
    revision: z.int().nonnegative(),
    updated_at: z.int().nonnegative(),
  })
  .strict()
  .refine((value) => !hasSensitiveCredential(value))
export function validThreadStance(thread: Pick<ThoughtThread, 'stance' | 'stance_revision'>) {
  const revision = thread.stance_revision === undefined ? 0 : thread.stance_revision
  return (
    Number.isSafeInteger(revision) &&
    revision >= 0 &&
    (thread.stance == null ||
      (storedStance.safeParse(thread.stance).success && thread.stance.revision === revision))
  )
}
export function makeStance(
  input: z.infer<typeof stanceInput>,
  source: ThreadStance['source'],
  revision: number,
): ThreadStance {
  const { mode, note } = stanceInput.parse(input)
  if (hasSensitiveCredential(input)) throw new Error('交流意愿不能包含敏感凭据')
  return {
    mode,
    ...(note && { note: redactContext(note).slice(0, 80) }),
    source,
    revision,
    updated_at: Date.now(),
  }
}

// Only screen proposed memory/profile writes. Never infer or update a thread's mode here.
export type StanceContext = readonly (Pick<ThreadStance, 'mode' | 'note'> | null | undefined)[]
export function isEphemeralStancePayload(payload: unknown, stanceContext: StanceContext = []): boolean {
  if (!payload) return false
  const compact = (value: string) => value.normalize('NFKC').replace(/[\s\p{P}]/gu, '')
  const notes = stanceContext.map((s) => compact(s?.note ?? '')).filter(Boolean)
  function repeatsNote(value: unknown): boolean {
    if (typeof value !== 'string') return !!value && typeof value === 'object' && Object.values(value).some(repeatsNote)
    const field = compact(value)
    return notes.some(note => field.includes(note) || (field.length >= 4 && note.includes(field)))
  }
  if (notes.length && repeatsNote(payload)) return true
  const text = JSON.stringify(payload).replace(/\s/g, '')
  if (/thread_stance|"mode":"(?:listen|advise|balanced)"|先听我|听我说完|别给建议|暂不给建议|别安排任务|别告诉我该怎么做/.test(text)) return true
  return /本轮|这轮|这次|本次|今天|当前|暂时|临时|本线程/.test(text) &&
    /倾听|听我说|建议|结论|支招|安排任务|告诉我该怎么做/.test(text)
}
