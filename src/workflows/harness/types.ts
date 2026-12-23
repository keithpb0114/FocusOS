import type { ContextExcerpt, ContextSourceMeta } from '../../domain/context'
import type { AiMemoryEntry, DebugLogEntry, MemoryScope, UserProfile } from '../../domain/entities'
import type { Frame } from '../schemas'

export interface HarnessActivity {
  kind:
    | 'browsing_files'
    | 'reading_file'
    | 'searching_files'
    | 'checking_workspace'
    | 'checking_memory'
    | 'consulting_guide'
    | 'thinking'
  message: string
  step: number
}

export interface HarnessTraceEntry {
  kind: HarnessActivity['kind']
  label: string
  status: 'ok' | 'partial' | 'empty' | 'failed'
}

export interface EvidenceRecord {
  source_id: string
  name: string
  kind: 'file' | 'folder' | 'archive' | 'image' | 'paste' | 'note'
  direct_injected: boolean
  state: 'unread' | 'listed_only' | 'read_partial' | 'read_full' | 'failed' | 'truncated'
}

export interface HarnessScope {
  readonly workflow?: 'W1' | 'W2' | 'TASK_CONTINUE' | 'CHAT' | 'REPLAN_GOAL' | 'REPLAN_TASK'
  readonly preloadedGuideTopics?: readonly string[]
  readonly sources: readonly ContextSourceMeta[]
  readonly requiredSourceIds: ReadonlySet<string>
  readonly allowedSourceIds: ReadonlySet<string>
  readonly attachedSourceIds: ReadonlySet<string>
  readonly allowLibraryAccess: boolean
  readonly boundGoalId?: string
  readonly boundTaskId?: string
}

export interface HarnessToolHost {
  listEntries(id: string, subpath: string, maxDepth: number, signal: AbortSignal): Promise<
    { entries: string[]; truncated: boolean } | string[]
  >
  readExcerpt(
    id: string,
    subpath: string | undefined,
    startOffset: number,
    maxChars: number,
    signal: AbortSignal,
  ): Promise<ContextExcerpt>
  searchText(id: string, query: string, maxHits: number, signal: AbortSignal): Promise<ContextExcerpt[]>
  inspectWorkspace(
    request: { includeTodayLoad: boolean; includeBoundDetail?: boolean; includeActionCandidates?: boolean; boundGoalId?: string; boundTaskId?: string },
    signal: AbortSignal,
  ): Promise<string>
  searchMemories(
    request: { query?: string; scope?: MemoryScope; boundGoalId?: string },
    signal: AbortSignal,
  ): Promise<AiMemoryEntry[]>
  consultGuide(topic: string, signal: AbortSignal): Promise<string>
}

export interface HarnessRunOptions {
  key: string
  scope?: HarnessScope
  host?: HarnessToolHost
  profile?: UserProfile
  signal?: AbortSignal
  cancelled?: () => boolean
  onActivity?: (activity: HarnessActivity) => void
}
export interface HarnessResult {
  frame: Frame
  traceSteps: HarnessTraceEntry[]
  evidenceSummary: EvidenceRecord[]
  evidenceWarning?: string
}
export interface HarnessClient {
  http: { post(key: string, body: unknown, signal?: AbortSignal): Promise<unknown> }
  isDisclosureAccepted(): Promise<boolean>
  log(entry: DebugLogEntry): Promise<void>
}
export interface ToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}
