import type { AiMemoryEntry, ExecutionPreferences, ThoughtMessage, ThreadStance } from '../domain/entities'
import { hasSensitiveCredential, redactContext } from '../domain/memoryPrivacy'
import { assembleThoughtChat } from './prompts'
import type { RequestSpec } from './schemas'

export function requestThoughtChat(
  messages: ThoughtMessage[],
  prefs: ExecutionPreferences,
  memories: AiMemoryEntry[],
  stance?: ThreadStance | null,
): RequestSpec {
  if (hasSensitiveCredential([messages, stance])) throw new Error('聊天包含敏感凭据，请移除后再发送')
  // Previous explanations are for display only, never recycle them as evidence.
  const recent = messages.slice(-20).map(({ role, content, widgets, handoff_proposal }) => ({
    role, content, widgets, handoff_proposal,
  }))
  return {
    workflow: 'CHAT',
    allowed: ['thought_reply'],
    mode: prefs.step_mode,
    ...assembleThoughtChat(prefs, memories, recent.filter((m) => m.role === 'user').slice(-3).map((m) => m.content).join(' ')),
    context: JSON.stringify({ messages: recent, thread_stance: stance ? {
      mode: stance.mode, note: stance.note && redactContext(stance.note).slice(0, 80),
    } : undefined }),
  }
}
