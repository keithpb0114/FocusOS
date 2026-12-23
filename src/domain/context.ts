export type ContextSourceKind = 'file' | 'folder' | 'archive' | 'image' | 'paste' | 'note'
export type MaterialAvailability = 'ready' | 'missing'

export interface ContextSourceMeta {
  note_text?: string
  id: string
  name: string
  kind: ContextSourceKind
  persisted: boolean
  availability?: MaterialAvailability
  user_note?: string
  linked_goal_id?: string | null
  linked_task_ids?: string[]
  mime?: string
  summary: string
  preview_text?: string
  image_data_url?: string
  image_data_urls?: string[]
  byte_size?: number
  entry_count?: number
  truncated?: boolean
  redacted?: boolean
  parse_warning?: string
  created_at?: number
  updated_at?: number
}

export type MaterialBackup = Pick<
  ContextSourceMeta,
  | 'id'
  | 'name'
  | 'kind'
  | 'user_note'
  | 'linked_goal_id'
  | 'linked_task_ids'
  | 'summary'
  | 'note_text'
  | 'created_at'
  | 'updated_at'
>

export function linkedTaskIds(ids: string[] = [], valid?: Set<string>) {
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string' || !id.trim()))
    throw new Error('无效的关联任务')
  const result = [...new Set(ids)].filter((id) => !valid || valid.has(id))
  if (result.length > 20) throw new Error('一份资料最多关联 20 个任务')
  return result
}

export interface ContextTarget {
  scope: 'planning' | 'task_continue' | 'thought_draft' | 'thought_thread' | 'library' | 'none'
  threadId?: string
  generation: number
}
export interface ContextDrop {
  capturedTarget: ContextTarget
  sources: ContextSourceMeta[]
  error?: string
}
export interface ContextExcerpt {
  text: string
  image_data_url?: string
  image_data_urls?: string[]
  truncated: boolean
  subpath?: string
  parse_warning?: string
}
export interface LibraryEdit {
  id: string
  source_id?: string
  name?: string
  user_note?: string
  linked_goal_id?: string | null
  linked_task_ids?: string[]
  note_text?: string
}
