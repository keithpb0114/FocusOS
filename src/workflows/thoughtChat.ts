import type { AiMemoryEntry, ExecutionPreferences, ThoughtMessage } from '../domain/entities'
import { hasSensitiveCredential } from '../domain/memoryPrivacy'
import { assembleThoughtChat } from './prompts'
import type { RequestSpec } from './schemas'

export function requestThoughtChat(
  messages: ThoughtMessage[],
  prefs: ExecutionPreferences,
  memories: AiMemoryEntry[],
): RequestSpec {
  if (hasSensitiveCredential(messages)) throw new Error('聊天包含敏感凭据，请移除后再发送')
  // Previous explanations are for display only, never recycle them as evidence.
  const recent = messages.slice(-20).map(({ role, content, widgets, handoff_proposal }) => ({
    role, content, widgets, handoff_proposal,
  }))
  return {
    workflow: 'CHAT',
    allowed: ['thought_reply'],
    mode: prefs.step_mode,
    ...assembleThoughtChat(prefs, memories),
    context: JSON.stringify({ messages: recent }),
  }
}
