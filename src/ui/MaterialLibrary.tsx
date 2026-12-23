import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  Check,
  ClipboardType,
  Eye,
  FilePlus2,
  FileText,
  Folder,
  FolderPlus,
  Image as ImageIcon,
  Link2,
  ListTodo,
  Pencil,
  ShieldCheck,
  StickyNote,
  Target,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import type { ContextExcerpt, ContextSourceKind, ContextSourceMeta } from '../domain/context'
import { useWorkspace } from '../orchestrator/useFocusStore'

export const SOURCE_KIND_LABELS: Record<ContextSourceKind, string> = {
  file: '文档',
  folder: '文件夹',
  archive: '压缩包',
  image: '图片',
  paste: '粘贴文本',
  note: '文字备忘',
}

export function SourceKindIcon({
  kind,
  size = 15,
}: {
  kind: ContextSourceKind
  size?: number
}) {
  if (kind === 'folder') return <Folder size={size} />
  if (kind === 'archive') return <Archive size={size} />
  if (kind === 'image') return <ImageIcon size={size} />
  if (kind === 'note') return <StickyNote size={size} />
  if (kind === 'paste') return <ClipboardType size={size} />
  return <FileText size={size} />
}

export function formatByteSize(bytes?: number) {
  if (!bytes || bytes <= 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function MaterialPreviewModal({
  source,
  onClose,
}: {
  source: ContextSourceMeta | null
  onClose: () => void
}) {
  const w = useWorkspace()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [excerpt, setExcerpt] = useState<ContextExcerpt | null>(null)
  const [entries, setEntries] = useState<string[]>([])
  const [selectedSubpath, setSelectedSubpath] = useState<string | null>(null)

  const isContainer = source?.kind === 'folder' || source?.kind === 'archive'

  useEffect(() => {
    if (!source) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [source, onClose])

  useEffect(() => {
    if (!source) return
    let active = true
    setLoading(true)
    setError('')
    setExcerpt(null)
    setEntries([])
    setSelectedSubpath(null)

    async function load() {
      try {
        if (source!.availability === 'missing') {
          if (active) setError('找不到这份资料的原位置，可以先在列表里点击「重新关联」。')
          return
        }
        if (source!.kind === 'folder' || source!.kind === 'archive') {
          const list = await w.listMaterialEntries(source!.id)
          if (active) setEntries(list)
        } else {
          const res = await w.previewMaterial(source!.id)
          if (active) setExcerpt(res)
        }
      } catch (e) {
        if (active) setError(String(e) || '暂时无法打开预览')
      } finally {
        if (active) setLoading(false)
      }
    }

    void load()
    return () => {
      active = false
    }
  }, [source?.id])

  async function openEntry(subpath: string) {
    if (!source) return
    setSelectedSubpath(subpath)
    setLoading(true)
    setError('')
    setExcerpt(null)
    try {
      const res = await w.previewMaterial(source.id, subpath)
      setExcerpt(res)
    } catch (e) {
      setError(String(e) || '暂时无法读取这个文件')
    } finally {
      setLoading(false)
    }
  }

  const imageSlices =
    excerpt?.image_data_urls && excerpt.image_data_urls.length > 1
      ? excerpt.image_data_urls
      : source?.image_data_urls && source.image_data_urls.length > 1
        ? source.image_data_urls
        : []
  const imageUrl = excerpt?.image_data_url || source?.image_data_url
  const warning = excerpt?.parse_warning || source?.parse_warning

  return (
    <AnimatePresence>
      {source && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={`预览资料：${source.name}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="material-modal-scrim"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 320, damping: 30 }}
            className={`material-modal-card ${imageSlices.length > 1 ? 'has-slices' : ''}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="material-modal-header">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                {selectedSubpath && (
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="返回文件列表"
                    onClick={() => {
                      setSelectedSubpath(null)
                      setExcerpt(null)
                      setError('')
                    }}
                  >
                    <ArrowLeft size={15} />
                  </button>
                )}
                <span className="material-kind-orb">
                  <SourceKindIcon kind={source.kind} size={15} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14.5px] font-semibold" style={{ color: 'var(--text-1)' }}>
                    {selectedSubpath || source.name}
                  </div>
                  <div className="subtle-text flex flex-wrap items-center gap-2">
                    <span>{SOURCE_KIND_LABELS[source.kind]}</span>
                    {imageSlices.length > 1 && (
                      <span className="library-slice-badge">{imageSlices.length} 段高清图</span>
                    )}
                    {source.entry_count != null && source.entry_count > 0 && (
                      <span>{source.entry_count} 项</span>
                    )}
                    {formatByteSize(source.byte_size) && <span>{formatByteSize(source.byte_size)}</span>}
                  </div>
                </div>
              </div>
              <button type="button" className="icon-btn" aria-label="关闭预览" onClick={onClose}>
                <X size={16} />
              </button>
            </div>

            <div className="material-modal-body scroll-area">
              {source.user_note && (
                <div className="material-preview-note">
                  <span className="subtle-text">备注：</span>
                  <span>{source.user_note}</span>
                </div>
              )}

              {warning && (
                <div className="material-warning-bar">
                  <AlertTriangle size={14} className="mt-0.5 flex-shrink-0" />
                  <span>{warning}</span>
                </div>
              )}

              {loading ? (
                <div className="flex items-center justify-center gap-2.5 py-10">
                  <span className="guard-dot watching" />
                  <span className="muted-text">正在读取本地资料内容…</span>
                </div>
              ) : error ? (
                <div className="material-warning-bar">
                  <AlertTriangle size={14} className="mt-0.5 flex-shrink-0" />
                  <span>{error}</span>
                </div>
              ) : isContainer && !selectedSubpath ? (
                entries.length === 0 ? (
                  <div className="py-8 text-center">
                    <p className="muted-text m-0">这个目录里暂时没有可预览的文本文件。</p>
                  </div>
                ) : (
                  <div className="flex flex-col gap-1">
                    <span className="subtle-text pb-1">
                      点击任意文件查看开头节选（共列出 {entries.length} 项）
                    </span>
                    {entries.map((entry) => {
                      const isDir = entry.endsWith('/')
                      return (
                        <button
                          key={entry}
                          type="button"
                          disabled={isDir}
                          className="material-entry-row"
                          onClick={() => !isDir && void openEntry(entry)}
                        >
                          {isDir ? <Folder size={13} /> : <FileText size={13} />}
                          <span className="min-w-0 flex-1 truncate text-left">{entry}</span>
                          {!isDir && <span className="subtle-text">查看</span>}
                        </button>
                      )
                    })}
                  </div>
                )
              ) : imageSlices.length > 1 ? (
                <div className="flex flex-col gap-3">
                  <div className="material-slice-banner">
                    <ImageIcon size={13.5} className="mt-0.5 flex-shrink-0" style={{ color: 'var(--accent-solid)' }} />
                    <span>
                      长图已自动切为 {imageSlices.length} 段高清图，发给 AI 时细节文字更清晰。
                    </span>
                  </div>
                  <div className="material-preview-slices">
                    {imageSlices.map((sliceUrl, idx) => (
                      <div key={idx} className="material-preview-slice">
                        <div className="material-preview-slice-head">
                          <span className="material-preview-slice-tag">
                            第 {idx + 1}/{imageSlices.length} 段
                          </span>
                        </div>
                        <img
                          src={sliceUrl}
                          alt={`${source.name} 第 ${idx + 1}/${imageSlices.length} 段`}
                          className="material-preview-slice-image"
                        />
                      </div>
                    ))}
                  </div>
                  <div className="tour-privacy-note w-full">
                    <ShieldCheck size={13} className="mt-0.5 flex-shrink-0" style={{ color: 'var(--accent-solid)' }} />
                    <span>普通图片可能原样发送，长图可能分段发送，均不会自动遮盖画面中的密码、密钥或私密信息，发送给 AI 前请确认安全。</span>
                  </div>
                </div>
              ) : imageUrl ? (
                <div className="flex flex-col items-center gap-3">
                  <img
                    src={imageUrl}
                    alt={source.name}
                    className="material-preview-image"
                  />
                  <div className="tour-privacy-note w-full">
                    <ShieldCheck size={13} className="mt-0.5 flex-shrink-0" style={{ color: 'var(--accent-solid)' }} />
                    <span>普通图片可能原样发送，长图可能分段发送，均不会自动遮盖画面中的密码、密钥或私密信息，发送给 AI 前请确认安全。</span>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-2.5">
                  <pre className="material-preview-pre">
                    {excerpt?.text?.trim() || source.preview_text?.trim() || source.summary || '（暂无可显示的文本内容）'}
                  </pre>
                  {(excerpt?.truncated || source.truncated || source.redacted) && (
                    <span className="subtle-text">
                      仅预览开头节选，系统已自动隐藏常见密钥与敏感凭据。
                    </span>
                  )}
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

function MaterialLibraryCard({
  item,
  goalTitle,
  goals,
  linkedTasks,
  availableTasks,
  onPreview,
}: {
  item: ContextSourceMeta
  goalTitle?: string
  goals: { id: string; title: string }[]
  linkedTasks: { id: string; title: string }[]
  availableTasks: { id: string; title: string }[]
  onPreview: (item: ContextSourceMeta) => void
}) {
  const w = useWorkspace()
  const [editing, setEditing] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)

  const [nameDraft, setNameDraft] = useState(item.name)
  const [noteDraft, setNoteDraft] = useState(item.user_note ?? '')
  const [goalDraft, setGoalDraft] = useState(item.linked_goal_id ?? '')
  const [taskIdsDraft, setTaskIdsDraft] = useState<string[]>(item.linked_task_ids ?? [])
  const [textDraft, setTextDraft] = useState(item.note_text ?? '')

  const isMissing = item.availability === 'missing'
  const sizeLabel = formatByteSize(item.byte_size)
  const sliceCount =
    item.image_data_urls && item.image_data_urls.length > 1 ? item.image_data_urls.length : 0

  function openEdit() {
    setNameDraft(item.name)
    setNoteDraft(item.user_note ?? '')
    setGoalDraft(item.linked_goal_id ?? '')
    setTaskIdsDraft(item.linked_task_ids ?? [])
    setTextDraft(item.note_text ?? '')
    setConfirmDelete(false)
    setEditing(true)
  }

  function toggleTaskLink(taskId: string) {
    setTaskIdsDraft((prev) => {
      if (prev.includes(taskId)) return prev.filter((id) => id !== taskId)
      if (prev.length >= 20) return prev
      return [...prev, taskId]
    })
  }

  async function saveEdit() {
    const trimmedName = nameDraft.trim()
    if (!trimmedName || busy) return
    setBusy(true)
    try {
      await w.saveLibraryMaterial({
        id: item.id,
        name: trimmedName.slice(0, 60),
        user_note: noteDraft.trim().slice(0, 120),
        linked_goal_id: goalDraft || null,
        linked_task_ids: taskIdsDraft,
        ...(item.kind === 'note' ? { note_text: textDraft } : {}),
      })
      if (!useWorkspace.getState().error) {
        setEditing(false)
      }
    } finally {
      setBusy(false)
    }
  }

  async function handleRelink() {
    if (busy) return
    setBusy(true)
    try {
      await w.relinkLibraryMaterial(item.id)
    } finally {
      setBusy(false)
    }
  }

  async function handleDelete() {
    if (busy) return
    setBusy(true)
    try {
      await w.deleteLibraryMaterial(item.id)
    } finally {
      setBusy(false)
    }
  }

  if (editing) {
    return (
      <form
        className="library-card editing"
        onSubmit={(e) => {
          e.preventDefault()
          void saveEdit()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setEditing(false)
        }}
      >
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-semibold" style={{ color: 'var(--text-1)' }}>
              编辑资料信息
            </span>
            <span className="subtle-text">{SOURCE_KIND_LABELS[item.kind]}</span>
          </div>

          <label className="flex flex-col gap-1">
            <span className="subtle-text">显示名称（最多 60 字）</span>
            <input
              autoFocus
              maxLength={60}
              disabled={busy}
              className="field-input text-[13.5px]"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="subtle-text">用途备注（帮 AI 知道这份资料干什么用，最多 120 字）</span>
            <input
              maxLength={120}
              disabled={busy}
              className="field-input text-[13px]"
              placeholder="比如“2026 秋招简历”或“毕业论文参考大纲”"
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
            />
          </label>

          {goals.length > 0 && (
            <label className="flex flex-col gap-1">
              <span className="subtle-text">关联长期目标（可选）</span>
              <select
                disabled={busy}
                className="field-select text-[13px]"
                value={goalDraft}
                onChange={(e) => setGoalDraft(e.target.value)}
              >
                <option value="">不限定，通用资料</option>
                {goals.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.title}
                  </option>
                ))}
              </select>
            </label>
          )}

          {availableTasks.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="subtle-text">
                  关联任务（可多选，用于任务内点击「帮我看看最新进展」按需核对）
                </span>
                <span className="subtle-text">{taskIdsDraft.length}/20</span>
              </div>
              <div className="library-task-picker scroll-area">
                {availableTasks.map((t) => {
                  const selected = taskIdsDraft.includes(t.id)
                  const atLimit = !selected && taskIdsDraft.length >= 20
                  return (
                    <button
                      key={t.id}
                      type="button"
                      disabled={busy || atLimit}
                      aria-pressed={selected}
                      className={`library-task-choice ${selected ? 'is-selected' : ''}`}
                      onClick={() => toggleTaskLink(t.id)}
                    >
                      <span className="library-task-check" aria-hidden="true">
                        {selected && <Check size={10} strokeWidth={2.8} />}
                      </span>
                      <span className="truncate">{t.title}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {item.kind === 'note' && (
            <label className="flex flex-col gap-1">
              <span className="subtle-text">备忘正文</span>
              <textarea
                rows={4}
                disabled={busy}
                className="field-textarea text-[13px]"
                value={textDraft}
                onChange={(e) => setTextDraft(e.target.value)}
              />
            </label>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={busy}
              onClick={() => setEditing(false)}
            >
              取消
            </button>
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={busy || !nameDraft.trim()}
            >
              <Check size={13} />
              {busy ? '保存中…' : '保存修改'}
            </button>
          </div>
        </div>
      </form>
    )
  }

  return (
    <div className={`library-card ${isMissing ? 'is-missing' : ''}`}>
      <div className="flex items-start gap-3">
        {item.kind === 'image' && item.image_data_url ? (
          <button
            type="button"
            className="library-thumb-btn"
            aria-label={`预览图片：${item.name}`}
            onClick={() => onPreview(item)}
          >
            <img src={item.image_data_url} alt={item.name} className="library-thumb-img" />
          </button>
        ) : (
          <span className={`library-kind-tile ${isMissing ? 'missing' : ''}`}>
            <SourceKindIcon kind={item.kind} size={17} />
          </span>
        )}

        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className="truncate text-[14.5px] font-semibold"
              style={{ color: 'var(--text-1)', maxWidth: '100%' }}
              title={item.name}
            >
              {item.name}
            </span>
            <span className="library-meta-badge">{SOURCE_KIND_LABELS[item.kind]}</span>
            {sliceCount > 1 && (
              <span className="library-slice-badge">{sliceCount} 段高清图</span>
            )}
            {item.entry_count != null && item.entry_count > 0 && (
              <span className="subtle-text">{item.entry_count} 项</span>
            )}
            {sizeLabel && <span className="subtle-text">{sizeLabel}</span>}
            {isMissing && (
              <span className="library-missing-badge">
                <AlertTriangle size={11} />
                找不到原位置
              </span>
            )}
          </div>

          {item.user_note && (
            <p className="m-0 text-[13px] font-medium leading-snug" style={{ color: 'var(--text-1)' }}>
              {item.user_note}
            </p>
          )}

          {item.summary && (
            <p className="muted-text m-0 line-clamp-2 leading-relaxed">
              {item.summary}
            </p>
          )}

          {item.parse_warning && (
            <div className="flex items-center gap-1.5 text-[12px]" style={{ color: 'var(--warm-text)' }}>
              <AlertTriangle size={12} className="flex-shrink-0" />
              <span>{item.parse_warning}</span>
            </div>
          )}

          {(goalTitle || linkedTasks.length > 0) && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {goalTitle && (
                <span className="library-goal-tag">
                  <Target size={11} />
                  {goalTitle}
                </span>
              )}
              {linkedTasks.map((t) => (
                <span key={t.id} className="library-task-tag">
                  <ListTodo size={11} />
                  <span className="max-w-[180px] truncate">{t.title}</span>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-shrink-0 items-center gap-1">
          {!isMissing && (
            <button
              type="button"
              className="btn btn-glass btn-sm"
              disabled={busy}
              onClick={() => onPreview(item)}
            >
              <Eye size={13} />
              预览
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            aria-label={`编辑资料：${item.name}`}
            title="编辑备注与关联目标"
            disabled={busy}
            onClick={openEdit}
          >
            <Pencil size={13} />
          </button>
          <button
            type="button"
            className="icon-btn danger"
            aria-label={`删除资料：${item.name}`}
            title="移出资料库"
            disabled={busy}
            onClick={() => setConfirmDelete(true)}
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      {isMissing && (
        <div className="library-missing-bar">
          <span className="text-[12.5px]" style={{ color: 'var(--warm-text)' }}>
            原文件可能被移动、改名或来自另一台设备的备份，重新指向原路径即可恢复使用。
          </span>
          <div className="flex flex-shrink-0 items-center gap-1.5">
            {item.kind !== 'note' && item.kind !== 'paste' && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busy}
                onClick={() => void handleRelink()}
              >
                <Link2 size={13} />
                {busy ? '正在关联…' : '重新关联'}
              </button>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={busy}
              onClick={() => void handleDelete()}
            >
              移出
            </button>
          </div>
        </div>
      )}

      {confirmDelete && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5"
          style={{ background: 'var(--danger-bg)' }}
        >
          <span className="text-xs" style={{ color: 'var(--danger-text)' }}>
            确定从资料库移出「{item.name}」？（不会删除电脑上的原文件）
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={busy}
              onClick={() => void handleDelete()}
            >
              确认移出
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={busy}
              onClick={() => setConfirmDelete(false)}
            >
              取消
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export function MaterialLibrary() {
  const w = useWorkspace()
  const materials = w.data.material_library
  const goals = w.data.goals.filter((g) => !g.is_deleted).map((g) => ({ id: g.id, title: g.title }))
  const goalMap = new Map(goals.map((g) => [g.id, g.title]))
  const liveTasks = w.data.tasks.filter((t) => !t.is_deleted)
  const taskMap = new Map(liveTasks.map((t) => [t.id, t.title]))
  const standaloneTasks = liveTasks
    .filter((t) => t.goal_id === null)
    .map((t) => ({ id: t.id, title: t.title }))

  const imageInputRef = useRef<HTMLInputElement>(null)
  const [browserDragOver, setBrowserDragOver] = useState(false)
  const [previewItem, setPreviewItem] = useState<ContextSourceMeta | null>(null)
  const [addingNote, setAddingNote] = useState(false)
  const [noteName, setNoteName] = useState('')
  const [noteText, setNoteText] = useState('')
  const [noteRemark, setNoteRemark] = useState('')
  const [savingNote, setSavingNote] = useState(false)
  const [imageTipVisible, setImageTipVisible] = useState(false)

  const isDragging = browserDragOver || (w.dragHover && w.activeContextTarget.scope === 'library')

  async function handleSaveNote(e: React.FormEvent) {
    e.preventDefault()
    if (!noteName.trim() || !noteText.trim() || savingNote) return
    setSavingNote(true)
    try {
      await w.addLibraryNote(noteName.trim().slice(0, 60), noteText.trim(), noteRemark.trim().slice(0, 120))
      if (!useWorkspace.getState().error) {
        setNoteName('')
        setNoteText('')
        setNoteRemark('')
        setAddingNote(false)
      }
    } finally {
      setSavingNote(false)
    }
  }

  async function handleImagePicked(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (!files.length) return
    const initialTarget = useWorkspace.getState().activeContextTarget
    const isSameTarget = () => {
      const current = useWorkspace.getState().activeContextTarget
      return (
        current.scope === initialTarget.scope &&
        current.threadId === initialTarget.threadId &&
        current.generation === initialTarget.generation
      )
    }
    setImageTipVisible(true)
    for (const file of files) {
      if (!isSameTarget()) break
      const ok = await w.addContextImage(file)
      if (!ok || !isSameTarget()) break
    }
  }

  return (
    <div
      className={`library-shell ${isDragging ? 'drag-active' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        setBrowserDragOver(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setBrowserDragOver(false)
        }
      }}
      onDrop={(e) => {
        e.preventDefault()
        setBrowserDragOver(false)
        if (e.dataTransfer?.files?.length) {
          void w.dropContextFiles(e.dataTransfer)
        }
      }}
    >
      {/* 拖拽高亮覆层 */}
      <AnimatePresence>
        {isDragging && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="drag-drop-overlay"
          >
            <div className="drag-drop-badge">
              <Upload size={22} style={{ color: 'var(--accent-solid)' }} />
              <span className="text-[15px] font-semibold">松开手，收进本地资料库</span>
              <span className="subtle-text">支持文档、代码、文件夹、压缩包与截图</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 顶部操作与透明说明条 */}
      <div className="glass-soft flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void w.pickContextFiles()}
            >
              <FilePlus2 size={14} />
              添加文件
            </button>
            <button
              type="button"
              className="btn btn-glass btn-sm"
              onClick={() => void w.pickContextFolder()}
            >
              <FolderPlus size={14} />
              添加文件夹
            </button>
            <button
              type="button"
              className="btn btn-glass btn-sm"
              onClick={() => imageInputRef.current?.click()}
            >
              <ImageIcon size={14} />
              添加图片
            </button>
            <button
              type="button"
              className="btn btn-glass btn-sm"
              onClick={() => setAddingNote((v) => !v)}
            >
              <StickyNote size={14} />
              新建文字备忘
            </button>
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => void handleImagePicked(e)}
            />
          </div>

          <span className="subtle-text">也可以直接把文件或文件夹拖进来</span>
        </div>

        <div className="tour-privacy-note">
          <ShieldCheck size={14} className="mt-0.5 flex-shrink-0" style={{ color: 'var(--accent-solid)' }} />
          <span>
            文档与文件夹仅在本地保存引用，不拷贝大文件。开启「允许 AI 按需查阅资料库」并主动使用 AI 时，AI 会按需翻阅相关节选；「每周自动整理」仅发送资料库名称与用途备注，不读取文件正文（普通图片可能原样发送、长图可能分段发送，不会自动遮盖敏感信息，发送前请确认不含密码或密钥）。
          </span>
        </div>

        {imageTipVisible && (
          <div className="material-warning-bar">
            <AlertTriangle size={13} className="mt-0.5 flex-shrink-0" />
            <span className="flex-1">
              提醒：普通图片可能原样发送，长图可能分段发送，均不会自动遮盖画面里的密码、密钥或私密信息，请确认安全后再发给 AI。
            </span>
            <button
              type="button"
              className="icon-btn"
              style={{ width: 22, height: 22 }}
              aria-label="关闭提醒"
              onClick={() => setImageTipVisible(false)}
            >
              <X size={12} />
            </button>
          </div>
        )}
      </div>

      {/* 新建文字备忘折叠表单 */}
      <AnimatePresence initial={false}>
        {addingNote && (
          <motion.form
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="glass-card flex flex-col gap-3 p-4"
            onSubmit={(e) => void handleSaveNote(e)}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[14px] font-semibold" style={{ color: 'var(--text-1)' }}>
                新建文字备忘
              </span>
              <button
                type="button"
                className="icon-btn"
                aria-label="收起新建备忘"
                onClick={() => setAddingNote(false)}
              >
                <X size={15} />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input
                autoFocus
                maxLength={60}
                disabled={savingNote}
                className="field-input text-[13.5px]"
                placeholder="备忘名称（如：论文修改意见）"
                value={noteName}
                onChange={(e) => setNoteName(e.target.value)}
              />
              <input
                maxLength={120}
                disabled={savingNote}
                className="field-input text-[13.5px]"
                placeholder="用途备注（可选，如：答辩前必看）"
                value={noteRemark}
                onChange={(e) => setNoteRemark(e.target.value)}
              />
            </div>
            <textarea
              rows={4}
              maxLength={20000}
              disabled={savingNote}
              className="field-textarea text-[13.5px]"
              placeholder="把常用的背景说明、需求清单或参考要点粘在这里…"
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={savingNote}
                onClick={() => setAddingNote(false)}
              >
                取消
              </button>
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={savingNote || !noteName.trim() || !noteText.trim()}
              >
                <Check size={13} />
                {savingNote ? '正在保存…' : '保存到资料库'}
              </button>
            </div>
          </motion.form>
        )}
      </AnimatePresence>

      {/* 资料卡片列表 / 空态 */}
      {materials.length === 0 ? (
        <div className="glass-card flex flex-col items-center gap-3 px-6 py-12 text-center">
          <div className="planner-empty-icon">
            <FolderPlus size={20} />
          </div>
          <p className="m-0 text-base font-medium">资料库还是空的</p>
          <p className="muted-text m-0 max-w-[400px]">
            把经常要参考的文档、项目文件夹、截图或背景备忘放进这里。下次做规划时，AI 就能按需翻阅，不用你反复复制粘贴。
          </p>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void w.pickContextFiles()}
            >
              <FilePlus2 size={14} />
              添加第一份文件
            </button>
            <button
              type="button"
              className="btn btn-glass btn-sm"
              onClick={() => setAddingNote(true)}
            >
              <StickyNote size={14} />
              写一条文字备忘
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {materials.map((item) => {
            const linkedIds = item.linked_task_ids ?? []
            const linkedTasks = linkedIds
              .map((id) => {
                const title = taskMap.get(id)
                return title ? { id, title } : null
              })
              .filter((x): x is { id: string; title: string } => x !== null)
            const availableTasks = [
              ...standaloneTasks,
              ...linkedTasks.filter((t) => !standaloneTasks.some((s) => s.id === t.id)),
            ]
            return (
              <MaterialLibraryCard
                key={item.id}
                item={item}
                goalTitle={item.linked_goal_id ? goalMap.get(item.linked_goal_id) : undefined}
                goals={goals}
                linkedTasks={linkedTasks}
                availableTasks={availableTasks}
                onPreview={setPreviewItem}
              />
            )
          })}
        </div>
      )}

      <MaterialPreviewModal source={previewItem} onClose={() => setPreviewItem(null)} />
    </div>
  )
}
