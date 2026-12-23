import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type TextareaHTMLAttributes,
} from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookmarkPlus,
  BookOpen,
  CalendarRange,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardType,
  Compass,
  FilePlus2,
  FileSearch,
  Flag,
  FolderOpen,
  FolderPlus,
  History,
  Image as ImageIcon,
  Leaf,
  Lightbulb,
  MessageCircle,
  Paperclip,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  RotateCcw,
  SendHorizontal,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import {
  useWorkspace,
  type ContextSourceMeta,
  type Draft,
  type HarnessTraceEntry,
  type PlanHealthSignal,
  type ReplanDraft,
  type ReplanTaskDraft,
  type Skeleton,
  type W1,
} from '../orchestrator/useFocusStore'
import type { BeliefItem, ReactStep } from '../domain/widgets'
import { DynamicCanvas, type CanvasDraftState } from './DynamicCanvas'
import { ProfileSuggestionBar } from './ExecutionPrefs'
import { MaterialPreviewModal, SourceKindIcon } from './MaterialLibrary'

type CoachTurnFrame = Extract<
  NonNullable<ReturnType<typeof useWorkspace.getState>['frame']>,
  { type: 'coach_turn' }
>

const labels: Record<W1['mode'], string> = {
  single_task: '眼前的事',
  long_term_goal: '长期目标',
  brain_dump: '理清思绪',
}
const modes = Object.keys(labels) as W1['mode'][]
const REFINE_PRESETS = ['第一步再轻一点', '按预算重排时长', '换个拆法'] as const
const SKELETON_DISCUSS_PRESETS = [
  '节奏太紧了，放缓一点',
  '按每天 1 小时重算',
  '调整阶段划分',
] as const

const TRACE_STATUS_LABEL: Record<HarnessTraceEntry['status'], string> = {
  ok: '已读',
  partial: '节选',
  empty: '未命中',
  failed: '未能读取',
}

function canStepBackNow(w: ReturnType<typeof useWorkspace.getState>) {
  return (
    !w.loading &&
    !w.refining &&
    !w.pending &&
    !w.draft?.pending &&
    !w.replanDraft?.pending &&
    !w.replanTaskDraft?.pending &&
    (w.flow?.checkpoints.length ?? 0) > 0
  )
}

function cleanOptional(value?: string) {
  const trimmed = value?.trim()
  return trimmed ? trimmed : undefined
}

function normalizeSkeleton(card: Skeleton): Skeleton {
  return {
    ...card,
    title: card.title.trim(),
    background_summary: card.background_summary.trim(),
    horizon: cleanOptional(card.horizon),
    feasibility_note: cleanOptional(card.feasibility_note),
    stages: card.stages.map((s) => ({
      ...s,
      title: s.title.trim(),
      timeframe: cleanOptional(s.timeframe),
      milestone: cleanOptional(s.milestone),
      rhythm: cleanOptional(s.rhythm),
    })),
  }
}

function AutoResizeTextarea({
  value,
  onChange,
  className = '',
  ...rest
}: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange'> & {
  value: string
  onChange: (value: string) => void
}) {
  const ref = useRef<HTMLTextAreaElement>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const resize = () => {
      el.style.height = '0px'
      el.style.height = `${Math.max(el.scrollHeight, 38)}px`
    }
    resize()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    return () => observer.disconnect()
  }, [value])

  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      className={`field-step-textarea ${className}`}
      onChange={(e) => onChange(e.target.value)}
      {...rest}
    />
  )
}

/* ============================================================================
   可编辑认知黑板：「我目前了解的情况」
   ============================================================================ */
function BeliefBoard({
  beliefs,
  disabled,
  onEdit,
  onRemove,
}: {
  beliefs: BeliefItem[]
  disabled: boolean
  onEdit: (key: string, value: string, label?: string) => void
  onRemove: (key: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [editValue, setEditValue] = useState('')

  useEffect(() => {
    if (editingKey && !beliefs.some((b) => b.key === editingKey)) {
      setEditingKey(null)
    }
  }, [beliefs, editingKey])

  if (beliefs.length === 0) return null

  const previewText = beliefs
    .slice(0, 2)
    .map((b) => (b.label ? `${b.label}：${b.value}` : b.value))
    .join(' · ')

  function startEdit(item: BeliefItem) {
    if (disabled) return
    setEditingKey(item.key)
    setEditValue(item.value)
  }

  function commitEdit(item: BeliefItem) {
    const trimmed = editValue.trim()
    if (trimmed && trimmed !== item.value) {
      onEdit(item.key, trimmed, item.label)
    }
    setEditingKey(null)
  }

  return (
    <div className="belief-board">
      <button
        type="button"
        className="belief-board-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="belief-board-title">我目前了解的情况</span>
          <span className="belief-board-count">{beliefs.length}</span>
          {!open && previewText && (
            <span className="belief-board-preview truncate">{previewText}</span>
          )}
        </div>
        <span className="subtle-text inline-flex flex-shrink-0 items-center gap-1">
          <span>{open ? '收起' : '查看或修正'}</span>
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </span>
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden"
          >
            <div className="belief-board-list">
              {beliefs.map((item) => {
                const isEditing = editingKey === item.key
                return (
                  <div key={item.key} className="belief-item-row">
                    {isEditing ? (
                      <form
                        className="flex w-full items-center gap-1.5"
                        onSubmit={(e) => {
                          e.preventDefault()
                          commitEdit(item)
                        }}
                      >
                        {item.label && (
                          <span className="belief-item-label flex-shrink-0">{item.label}</span>
                        )}
                        <input
                          autoFocus
                          maxLength={120}
                          disabled={disabled}
                          aria-label={`修正${item.label || '当前情况'}`}
                          className="field-input belief-edit-input flex-1"
                          value={editValue}
                          onChange={(e) => setEditValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') setEditingKey(null)
                          }}
                        />
                        <button
                          type="submit"
                          className="btn btn-primary btn-sm"
                          disabled={disabled || !editValue.trim()}
                        >
                          <Check size={12} />
                          保存
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => setEditingKey(null)}
                        >
                          取消
                        </button>
                      </form>
                    ) : (
                      <>
                        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-1.5">
                          {item.label && <span className="belief-item-label">{item.label}</span>}
                          <span className="belief-item-value break-words">{item.value}</span>
                          {item.source === 'user' && (
                            <span className="belief-user-mark">你改过</span>
                          )}
                        </div>
                        <div className="flex flex-shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            className="icon-btn"
                            style={{ width: 24, height: 24 }}
                            aria-label={`修改${item.label || item.value}`}
                            title="修正这一条"
                            disabled={disabled}
                            onClick={() => startEdit(item)}
                          >
                            <Pencil size={11.5} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn danger"
                            style={{ width: 24, height: 24 }}
                            aria-label={`移除${item.label || item.value}`}
                            title="移除这一条"
                            disabled={disabled}
                            onClick={() => onRemove(item.key)}
                          >
                            <Trash2 size={11.5} />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/* ============================================================================
   双轨「AI 思路」折叠卡片（客观查阅脚印 vs. AI 建议依据）
   ============================================================================ */
export function AiThinkingCard({
  reactStep,
  traceSteps,
  evidenceWarning,
}: {
  reactStep?: ReactStep
  traceSteps: HarnessTraceEntry[]
  evidenceWarning?: string
}) {
  const [open, setOpen] = useState(false)

  const hasTrace = traceSteps.length > 0
  const hasReason = !!(
    reactStep &&
    (reactStep.observation?.trim() || reactStep.thought?.trim() || reactStep.action_label?.trim())
  )

  if (!hasTrace && !hasReason && !evidenceWarning) return null

  const summaryBits: string[] = []
  if (hasTrace) summaryBits.push(`查过 ${traceSteps.length} 处资料`)
  if (hasReason) summaryBits.push('含建议理由')

  return (
    <div className="ai-thinking-card">
      {evidenceWarning && (
        <div className="ai-thinking-warning">
          <AlertTriangle size={13} className="mt-0.5 flex-shrink-0" />
          <span>{evidenceWarning}</span>
        </div>
      )}

      {(hasTrace || hasReason) && (
        <>
          <button
            type="button"
            className="ai-thinking-toggle"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Lightbulb size={13.5} className="flex-shrink-0" style={{ color: 'var(--accent-solid)' }} />
              <span className="font-medium" style={{ color: 'var(--text-1)' }}>
                AI 思路
              </span>
              {summaryBits.length > 0 && (
                <span className="subtle-text truncate">{summaryBits.join(' · ')}</span>
              )}
            </div>
            <span className="subtle-text inline-flex flex-shrink-0 items-center gap-1">
              <span>{open ? '收起' : '展开'}</span>
              {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </span>
          </button>

          <AnimatePresence initial={false}>
            {open && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="overflow-hidden"
              >
                <div className="ai-thinking-body">
                  {hasTrace && (
                    <div className="ai-thinking-section">
                      <div className="ai-thinking-section-head">
                        <FileSearch size={12.5} style={{ color: 'var(--accent-solid)' }} />
                        <span>本次查过的资料</span>
                        <span className="subtle-text font-normal">系统如实记录</span>
                      </div>
                      <ul className="ai-trace-list">
                        {traceSteps.map((step, idx) => (
                          <li key={`${step.kind}-${idx}-${step.label}`} className="ai-trace-item">
                            <span className="min-w-0 flex-1 break-words">{step.label}</span>
                            <span className={`ai-trace-status status-${step.status}`}>
                              {TRACE_STATUS_LABEL[step.status]}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {hasReason && reactStep && (
                    <div className="ai-thinking-section">
                      <div className="ai-thinking-section-head">
                        <Sparkles size={12.5} style={{ color: 'var(--accent-solid)' }} />
                        <span>AI 这样建议的理由</span>
                        <span className="subtle-text font-normal">仅供参考</span>
                      </div>
                      <div className="ai-reason-lines">
                        {reactStep.observation?.trim() && (
                          <div className="ai-reason-row">
                            <span className="ai-reason-tag">观察</span>
                            <span>{reactStep.observation.trim()}</span>
                          </div>
                        )}
                        {reactStep.thought?.trim() && (
                          <div className="ai-reason-row">
                            <span className="ai-reason-tag">考虑</span>
                            <span>{reactStep.thought.trim()}</span>
                          </div>
                        )}
                        {reactStep.action_label?.trim() && (
                          <div className="ai-reason-row">
                            <span className="ai-reason-tag">做法</span>
                            <span>{reactStep.action_label.trim()}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </>
      )}
    </div>
  )
}

/* ============================================================================
   多格式材料芯片条 + 添加菜单 + 资料库选用 + 资料库开关（规划 / 重评 / 聊天室共用）
   ============================================================================ */
export function ContextMaterialsBar({
  sources,
  disabled = false,
  compact = false,
  imageTipVisible,
  onImageAdded,
  onDismissImageTip,
  onPreview,
}: {
  sources: ContextSourceMeta[]
  disabled?: boolean
  compact?: boolean
  imageTipVisible: boolean
  onImageAdded: () => void
  onDismissImageTip: () => void
  onPreview: (source: ContextSourceMeta) => void
}) {
  const w = useWorkspace()
  const library = w.data.material_library
  const mountedIds = new Set(sources.map((s) => s.id))

  const [addMenuOpen, setAddMenuOpen] = useState(false)
  const [libraryPickerOpen, setLibraryPickerOpen] = useState(false)
  const [pasteOpen, setPasteOpen] = useState(false)
  const [pasteName, setPasteName] = useState('')
  const [pasteText, setPasteText] = useState('')
  const [savingId, setSavingId] = useState<string | null>(null)

  const addMenuRef = useRef<HTMLDivElement>(null)
  const libMenuRef = useRef<HTMLDivElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!addMenuOpen && !libraryPickerOpen) return
    function onPointerDown(e: MouseEvent) {
      const target = e.target as Node
      if (addMenuOpen && addMenuRef.current && !addMenuRef.current.contains(target)) {
        setAddMenuOpen(false)
      }
      if (libraryPickerOpen && libMenuRef.current && !libMenuRef.current.contains(target)) {
        setLibraryPickerOpen(false)
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setAddMenuOpen(false)
        setLibraryPickerOpen(false)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [addMenuOpen, libraryPickerOpen])

  async function handlePickImages(e: React.ChangeEvent<HTMLInputElement>) {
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
    onImageAdded()
    for (const file of files) {
      if (!isSameTarget()) break
      const ok = await w.addContextImage(file)
      if (!ok || !isSameTarget()) break
    }
  }

  async function handleAddPaste(e: React.FormEvent) {
    e.preventDefault()
    if (!pasteText.trim()) return
    const ok = await w.addContextPaste(pasteText.trim(), pasteName.trim() || undefined)
    if (ok) {
      setPasteName('')
      setPasteText('')
      setPasteOpen(false)
    }
  }

  async function handleSaveToLibrary(id: string) {
    if (savingId) return
    setSavingId(id)
    try {
      await w.saveToLibrary(id)
    } finally {
      setSavingId(null)
    }
  }

  return (
    <div className={`materials-bar ${compact ? 'is-compact' : ''}`}>
      {/* 已挂载材料芯片条 */}
      {sources.length > 0 && (
        <div className="materials-chips-wrap">
          {sources.map((s) => {
            const sliceCount =
              s.image_data_urls && s.image_data_urls.length > 1 ? s.image_data_urls.length : 0
            return (
              <div key={s.id} className="material-chip">
                <button
                  type="button"
                  className="material-chip-main"
                  title={
                    sliceCount > 1
                      ? `点击预览「${s.name}」· 已自动切为 ${sliceCount} 段高清图`
                      : `点击预览「${s.name}」`
                  }
                  onClick={() => onPreview(s)}
                >
                  {s.kind === 'image' && s.image_data_url ? (
                    <img src={s.image_data_url} alt={s.name} className="material-chip-thumb" />
                  ) : (
                    <span className="material-chip-icon">
                      <SourceKindIcon kind={s.kind} size={12.5} />
                    </span>
                  )}
                  <span className="max-w-[140px] truncate">{s.name}</span>
                  {sliceCount > 1 && (
                    <span className="material-chip-slice-badge">{sliceCount} 段高清图</span>
                  )}
                  {s.parse_warning && (
                    <AlertTriangle size={11} className="flex-shrink-0" style={{ color: 'var(--warm-text)' }} />
                  )}
                </button>

                {!s.persisted && (
                  <button
                    type="button"
                    className="material-chip-action"
                    disabled={disabled || savingId === s.id}
                    title="收入本地资料库，下次也能直接用"
                    aria-label={`把${s.name}收入资料库`}
                    onClick={() => void handleSaveToLibrary(s.id)}
                  >
                    <BookmarkPlus size={12} />
                  </button>
                )}

                <button
                  type="button"
                  className="material-chip-action remove"
                  disabled={disabled}
                  title="移除这份参考资料"
                  aria-label={`移除${s.name}`}
                  onClick={() => w.removeContextSource(s.id)}
                >
                  <X size={12} />
                </button>
              </div>
            )
          })}
        </div>
      )}

      {/* 工具操作行 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* 添加材料下拉 */}
          <div ref={addMenuRef} className="relative">
            <button
              type="button"
              className="materials-action-pill"
              disabled={disabled || sources.length >= 8}
              aria-expanded={addMenuOpen}
              onClick={() => {
                setLibraryPickerOpen(false)
                setAddMenuOpen((v) => !v)
              }}
            >
              <Paperclip size={12.5} />
              <span>{sources.length > 0 ? `已添加 ${sources.length}/8 · 添加资料` : '添加参考资料'}</span>
            </button>

            <AnimatePresence>
              {addMenuOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 4, scale: 0.98 }}
                  transition={{ duration: 0.14 }}
                  className="materials-popover"
                >
                  <button
                    type="button"
                    className="materials-popover-item"
                    onClick={() => {
                      setAddMenuOpen(false)
                      void w.pickContextFiles()
                    }}
                  >
                    <FilePlus2 size={14} />
                    <span>选择文件（文档 / 代码 / 压缩包）</span>
                  </button>
                  <button
                    type="button"
                    className="materials-popover-item"
                    onClick={() => {
                      setAddMenuOpen(false)
                      void w.pickContextFolder()
                    }}
                  >
                    <FolderPlus size={14} />
                    <span>选择本地文件夹</span>
                  </button>
                  <button
                    type="button"
                    className="materials-popover-item"
                    onClick={() => {
                      setAddMenuOpen(false)
                      imageInputRef.current?.click()
                    }}
                  >
                    <ImageIcon size={14} />
                    <span>添加截图 / 图片</span>
                  </button>
                  <button
                    type="button"
                    className="materials-popover-item"
                    onClick={() => {
                      setAddMenuOpen(false)
                      setPasteOpen((v) => !v)
                    }}
                  >
                    <ClipboardType size={14} />
                    <span>粘贴一段文字</span>
                  </button>
                  <div className="materials-popover-foot">
                    支持直接拖拽文件到窗口，或在输入框 Ctrl+V 粘贴截图
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => void handlePickImages(e)}
            />
          </div>

          {/* 从资料库选用 */}
          {library.length > 0 && (
            <div ref={libMenuRef} className="relative">
              <button
                type="button"
                className="materials-action-pill"
                disabled={disabled}
                aria-expanded={libraryPickerOpen}
                onClick={() => {
                  setAddMenuOpen(false)
                  setLibraryPickerOpen((v) => !v)
                }}
              >
                <BookOpen size={12.5} />
                <span>从资料库选用</span>
              </button>

              <AnimatePresence>
                {libraryPickerOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 4, scale: 0.98 }}
                    transition={{ duration: 0.14 }}
                    className="materials-popover library-picker"
                  >
                    <div className="flex items-center justify-between px-2 pb-1 pt-0.5">
                      <span className="subtle-text font-medium">本地资料库（{library.length}）</span>
                      <button
                        type="button"
                        className="subtle-text bg-transparent p-0 underline-offset-2 hover:underline"
                        style={{ color: 'var(--accent-solid)' }}
                        onClick={() => {
                          setLibraryPickerOpen(false)
                          w.openPlanner('library')
                        }}
                      >
                        去管理
                      </button>
                    </div>
                    <div className="materials-picker-list scroll-area">
                      {library.map((item) => {
                        const already = mountedIds.has(item.id)
                        const missing = item.availability === 'missing'
                        return (
                          <button
                            key={item.id}
                            type="button"
                            disabled={already || missing || sources.length >= 8}
                            className={`materials-popover-item ${already ? 'is-selected' : ''}`}
                            onClick={() => {
                              if (w.attachLibraryMaterial(item.id)) {
                                setLibraryPickerOpen(false)
                              }
                            }}
                          >
                            <SourceKindIcon kind={item.kind} size={13.5} />
                            <div className="min-w-0 flex-1 text-left">
                              <div className="truncate text-[12.5px] font-medium">{item.name}</div>
                              {item.user_note && (
                                <div className="subtle-text truncate">{item.user_note}</div>
                              )}
                            </div>
                            {already ? (
                              <span className="subtle-text inline-flex items-center gap-0.5" style={{ color: 'var(--accent-solid)' }}>
                                <Check size={12} />
                                已选
                              </span>
                            ) : missing ? (
                              <span className="subtle-text" style={{ color: 'var(--warm-text)' }}>
                                需重连
                              </span>
                            ) : (
                              <Plus size={13} />
                            )}
                          </button>
                        )
                      })}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}
        </div>

        {/* 允许 AI 按需查阅资料库轻开关 */}
        {library.length > 0 && (
          <label className="materials-library-switch" title="开启后，AI 会在需要时自动翻阅本地资料库中的相关内容">
            <input
              type="checkbox"
              checked={w.allowLibraryAccess}
              disabled={disabled}
              onChange={(e) => w.setAllowLibraryAccess(e.target.checked)}
            />
            <span className="materials-switch-track" aria-hidden="true">
              <span className="materials-switch-thumb" />
            </span>
            <span>允许 AI 按需查阅资料库</span>
          </label>
        )}
      </div>

      {/* 图片隐私轻提醒 */}
      {imageTipVisible && (
        <div className="material-warning-bar">
          <AlertTriangle size={12.5} className="mt-0.5 flex-shrink-0" />
          <span className="flex-1">
            普通图片可能原样发送，长图可能分段发送，均不会自动遮盖画面中的密码、密钥或私密信息，发送给 AI 前请确认安全。
          </span>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 20, height: 20 }}
            aria-label="关闭图片提示"
            onClick={onDismissImageTip}
          >
            <X size={11.5} />
          </button>
        </div>
      )}

      {/* 粘贴长文本轻表单 */}
      <AnimatePresence initial={false}>
        {pasteOpen && (
          <motion.form
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden"
            onSubmit={(e) => void handleAddPaste(e)}
          >
            <div className="materials-paste-box">
              <div className="flex items-center justify-between gap-2">
                <input
                  maxLength={60}
                  disabled={disabled}
                  className="field-input flex-1 text-[12.5px]"
                  style={{ padding: '6px 10px' }}
                  placeholder="给这段文字起个名字（可选）"
                  value={pasteName}
                  onChange={(e) => setPasteName(e.target.value)}
                />
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 26, height: 26 }}
                  aria-label="收起粘贴框"
                  onClick={() => setPasteOpen(false)}
                >
                  <X size={13} />
                </button>
              </div>
              <textarea
                autoFocus
                rows={3}
                maxLength={20000}
                disabled={disabled}
                className="field-textarea text-[12.5px]"
                style={{ minHeight: 64 }}
                placeholder="把报错信息、需求原文或聊天片段粘在这里…"
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
              />
              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setPasteOpen(false)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={disabled || !pasteText.trim()}
                >
                  加入参考资料
                </button>
              </div>
            </div>
          </motion.form>
        )}
      </AnimatePresence>
    </div>
  )
}

function SkeletonEditor({ value }: { value: Skeleton }) {
  const w = useWorkspace()
  const [card, set] = useState(value)
  const [discussInput, setDiscussInput] = useState('')
  const prevValueRef = useRef(value)

  useEffect(() => {
    set(value)
    if (prevValueRef.current !== value && !w.refining) {
      setDiscussInput('')
    }
    prevValueRef.current = value
  }, [value, w.refining])

  const busy = w.loading || w.refining
  const canDiscuss = w.flow?.protocol === 'v2'
  const canStepBack = canStepBackNow(w)
  const invalid = !card.title.trim() || card.stages.some((s) => !s.title.trim())

  function updateStage(index: number, patch: Partial<Skeleton['stages'][number]>) {
    set({
      ...card,
      stages: card.stages.map((x, j) => (index === j ? { ...x, ...patch } : x)),
    })
  }

  function submitDiscuss(raw: string) {
    const msg = raw.trim()
    if (!canDiscuss || busy || !msg || invalid) return
    setDiscussInput(msg)
    void w.discussSkeleton(normalizeSkeleton(card), msg)
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {canStepBack && (
            <button
              type="button"
              className="coach-back-btn"
              onClick={() => w.stepBackPlanning()}
            >
              <ArrowLeft size={13} />
              返回上一步
            </button>
          )}
          <span className="focus-meta-pill">长期目标 · 路线图校准</span>
          {card.horizon?.trim() && (
            <span className="goal-horizon-pill">
              <CalendarRange size={11.5} />
              {card.horizon.trim()}
            </span>
          )}
        </div>
        <button type="button" className="icon-btn" aria-label="取消" disabled={busy} onClick={w.cancel}>
          <X size={16} />
        </button>
      </div>

      {!busy && (
        <AiThinkingCard
          reactStep={value.react_step}
          traceSteps={w.traceSteps}
          evidenceWarning={w.evidenceWarning}
        />
      )}

      <fieldset disabled={busy} className="m-0 flex flex-col gap-4 border-0 p-0">
        {card.feasibility_note?.trim() && (
          <div className="goal-feasibility-card">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold" style={{ color: 'var(--accent-solid)' }}>
              <Compass size={13} />
              <span>现实可行性校准与总工时账本</span>
            </div>
            <p className="m-0 text-[13px] leading-relaxed" style={{ color: 'var(--text-2)' }}>
              {card.feasibility_note.trim()}
            </p>
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <span className="subtle-text">先定阶段路线图 · 选一个现在主攻的方向（均可直接编辑）</span>
          <input
            aria-label="目标标题"
            className="field-input text-base font-semibold"
            value={card.title}
            onChange={(e) => set({ ...card, title: e.target.value })}
          />
        </div>

        <textarea
          aria-label="目标背景"
          className="field-textarea"
          placeholder="补充背景（可选，最多 300 字）"
          maxLength={300}
          value={card.background_summary}
          onChange={(e) => set({ ...card, background_summary: e.target.value })}
        />

        <div className="flex flex-col gap-3">
          {card.stages.map((stage, i) => {
            const selected = card.recommended_stage_index === i
            return (
              <div key={i} className={`skeleton-stage-card ${selected ? 'selected' : ''}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className={`btn btn-sm ${selected ? 'btn-primary' : 'btn-glass'}`}
                    aria-pressed={selected}
                    onClick={() => set({ ...card, recommended_stage_index: i })}
                  >
                    {selected ? '主攻阶段' : '选为主攻'}
                  </button>
                  <input
                    aria-label={`阶段${i + 1}时间跨度`}
                    className="field-input skeleton-timeframe-input"
                    placeholder="如 第 1–2 周"
                    maxLength={30}
                    value={stage.timeframe ?? ''}
                    onChange={(e) => updateStage(i, { timeframe: e.target.value })}
                  />
                  <input
                    aria-label={'阶段' + (i + 1)}
                    className="field-input min-w-[160px] flex-1 font-medium"
                    placeholder="阶段名称"
                    value={stage.title}
                    onChange={(e) => updateStage(i, { title: e.target.value })}
                  />
                </div>

                <div className="skeleton-stage-meta-grid">
                  <div className="skeleton-meta-field">
                    <span className="skeleton-meta-tag">
                      <Flag size={11} />
                      过关标准
                    </span>
                    <input
                      aria-label={`阶段${i + 1}过关标准`}
                      className="field-input text-[12.5px]"
                      placeholder="这一阶段做到什么程度算过关（可选）"
                      maxLength={120}
                      value={stage.milestone ?? ''}
                      onChange={(e) => updateStage(i, { milestone: e.target.value })}
                    />
                  </div>
                  <div className="skeleton-meta-field">
                    <span className="skeleton-meta-tag">
                      <Repeat size={11} />
                      推进节奏
                    </span>
                    <input
                      aria-label={`阶段${i + 1}推进节奏`}
                      className="field-input text-[12.5px]"
                      placeholder="每周 / 每天怎么推进（可选）"
                      maxLength={120}
                      value={stage.rhythm ?? ''}
                      onChange={(e) => updateStage(i, { rhythm: e.target.value })}
                    />
                  </div>
                </div>
              </div>
            )
          })}
        </div>

        {card.weekly_rhythm && (
          <DynamicCanvas widgets={[card.weekly_rhythm]} readOnly />
        )}
      </fieldset>

      {canDiscuss && (
        <div className="draft-refine-box">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--text-2)' }}>
              <Sparkles size={13} style={{ color: 'var(--accent-solid)' }} />
              和教练继续商量路线图
            </span>
            <span className="subtle-text">手改的内容会自动带上，放心讨论</span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {SKELETON_DISCUSS_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className="refine-chip"
                disabled={busy || invalid}
                onClick={() => submitDiscuss(preset)}
              >
                {preset}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <input
              aria-label="告诉教练如何调整路线图"
              className="field-input flex-1 text-[13.5px]"
              placeholder="比如“工作日只有半小时，周末有 3 小时”或“把第 1 阶段拉长到 3 周”"
              disabled={busy}
              value={discussInput}
              onChange={(e) => setDiscussInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229 && discussInput.trim()) {
                  e.preventDefault()
                  submitDiscuss(discussInput)
                }
              }}
            />
            <button
              type="button"
              className="btn btn-glass btn-sm"
              disabled={busy || invalid || !discussInput.trim()}
              onClick={() => submitDiscuss(discussInput)}
            >
              <SendHorizontal size={13} />
              商量调整
            </button>
          </div>

          {w.refining && (
            <div role="status" className="refine-status-bar">
              <div className="flex items-center gap-2">
                <span className="guard-dot watching flex-shrink-0" />
                <span className="muted-text">
                  {w.activity?.message || '教练正在结合你的反馈重新推演路线图…'}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => w.cancelRefine()}
              >
                取消本次商量
              </button>
            </div>
          )}
        </div>
      )}

      <ProfileSuggestionBar compact scope={{ kind: 'planning' }} />

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={w.cancel}>
          放弃
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || invalid}
          onClick={() => w.refine(normalizeSkeleton(card))}
        >
          确定阶段，开始细化任务
          <ArrowRight size={15} />
        </button>
      </div>
    </div>
  )
}

/* ============================================================================
   CoachTurnView：Flex 三段式布局 + 固定吸底 3 合 1 提交栏 + 单轮最多 1 积木铁律
   ============================================================================ */
function CoachTurnView({
  frame,
  fallbackMode,
  imageTipVisible,
  onImageAdded,
  onDismissImageTip,
  onPreviewMaterial,
}: {
  frame: CoachTurnFrame
  fallbackMode: W1['mode']
  imageTipVisible: boolean
  onImageAdded: () => void
  onDismissImageTip: () => void
  onPreviewMaterial: (source: ContextSourceMeta) => void
}) {
  const w = useWorkspace()
  const [input, setInput] = useState('')
  const [transcriptOpen, setTranscriptOpen] = useState(false)
  const [canvasDraft, setCanvasDraft] = useState<CanvasDraftState>({
    hasSelection: false,
    hasSlider: false,
    sliderDirty: false,
    summaryText: '',
    structuredPayload: {},
  })

  // 单轮最多 1 个主交互积木；有积木时严禁渲染 quick_replies
  const activeWidgets = useMemo(() => (frame.widgets ?? []).slice(0, 1), [frame.widgets])
  const hasWidget = activeWidgets.length > 0

  useEffect(() => {
    setInput('')
    setCanvasDraft({
      hasSelection: false,
      hasSlider: activeWidgets.some((x) => x.kind === 'slider_group'),
      sliderDirty: false,
      summaryText: '',
      structuredPayload: {},
    })
  }, [frame, activeWidgets])

  const beliefs = w.flow?.beliefs ?? []
  const transcript = w.flow?.transcript ?? []
  const isDiscussingSkeleton = w.flow?.stage === 'discussing_skeleton'
  const canReturnSkeleton = isDiscussingSkeleton && !!w.flow?.pendingSkeleton
  const currentMode = w.flow?.mode ?? fallbackMode
  const canStepBack = canStepBackNow(w)
  const canvasKey = `${w.flow?.questions ?? 0}-${w.flow?.stage ?? 'diagnosing'}-${frame.reply.slice(0, 24)}`

  const trimmedInput = input.trim()
  const hasWidgetPick = hasWidget && (canvasDraft.hasSelection || canvasDraft.sliderDirty)
  const primaryIsGenerate = !trimmedInput && !hasWidgetPick && !!frame.can_generate_plan
  const canContinue = trimmedInput.length > 0 || hasWidgetPick || (hasWidget && canvasDraft.hasSlider)

  function submitCombined(forcePlan = false) {
    if (w.loading) return
    const parts: string[] = []
    if (hasWidget && (canvasDraft.hasSelection || canvasDraft.sliderDirty || (canvasDraft.hasSlider && !trimmedInput))) {
      if (canvasDraft.summaryText) parts.push(canvasDraft.summaryText)
    }
    if (trimmedInput) parts.push(trimmedInput)
    const summary = parts.join('；').trim()
    if (!forcePlan && !summary) return
    const payload =
      hasWidget && Object.keys(canvasDraft.structuredPayload).length > 0
        ? canvasDraft.structuredPayload
        : undefined
    void w.submitWidgetResponse(summary, payload, forcePlan)
  }

  function submitQuickReply(qr: string) {
    if (w.loading) return
    void w.submitWidgetResponse(qr, undefined, false)
  }

  function handlePaste(e: ClipboardEvent<HTMLInputElement>) {
    const items = Array.from(e.clipboardData?.items ?? [])
    const imgItem = items.find((item) => item.type.startsWith('image/'))
    if (imgItem) {
      const file = imgItem.getAsFile()
      if (file) {
        e.preventDefault()
        onImageAdded()
        void w.addContextImage(file)
        return
      }
    }
    const text = e.clipboardData?.getData('text') ?? ''
    if (text.length > 400) {
      e.preventDefault()
      void w.addContextPaste(text)
    }
  }

  return (
    <div className="coach-shell">
      {/* 1. 固定顶栏 */}
      <div className="coach-header">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {canStepBack && (
              <button
                type="button"
                className="coach-back-btn"
                onClick={() => w.stepBackPlanning()}
              >
                <ArrowLeft size={13} />
                返回上一步
              </button>
            )}
            <span className="focus-meta-pill">
              <span className="thought-coach-dot" />
              {isDiscussingSkeleton ? '路线图商量' : `${labels[currentMode]} · 对齐`}
            </span>
            {transcript.length > 2 && (
              <button
                type="button"
                className="coach-history-toggle"
                aria-expanded={transcriptOpen}
                onClick={() => setTranscriptOpen(!transcriptOpen)}
              >
                <History size={12} />
                <span>对话脉络（{transcript.length}）</span>
                {transcriptOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              </button>
            )}
          </div>

          {canReturnSkeleton ? (
            <button
              type="button"
              className="btn btn-glass btn-sm flex-shrink-0"
              aria-label="回到路线图"
              onClick={() => w.returnToPendingSkeleton()}
            >
              <RotateCcw size={13} />
              回到路线图
            </button>
          ) : (
            <button type="button" className="icon-btn flex-shrink-0" aria-label="取消" onClick={w.cancel}>
              <X size={16} />
            </button>
          )}
        </div>

        {/* 折叠式对话脉络 */}
        <AnimatePresence initial={false}>
          {transcriptOpen && transcript.length > 2 && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="coach-transcript-drawer scroll-area"
            >
              {transcript.slice(0, -1).map((item, idx) => (
                <div key={idx} className={`coach-transcript-line ${item.role}`}>
                  <span className="coach-transcript-role">
                    {item.role === 'user' ? '你' : 'AI'}
                  </span>
                  <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{item.text}</span>
                </div>
              ))}
            </motion.div>
          )}
        </AnimatePresence>

        {/* 顶部折叠式可编辑认知黑板 */}
        <BeliefBoard
          beliefs={beliefs}
          disabled={w.loading || w.pending}
          onEdit={(key, value, label) => w.editBelief(key, value, label)}
          onRemove={(key) => w.removeBelief(key)}
        />
      </div>

      {/* 2. 中间独立滚动区 */}
      <div className="coach-scroll-body scroll-area">
        {/* 实时探索进度或双轨「AI 思路」卡片 */}
        {w.loading ? (
          <div role="status" className="refine-status-bar">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="guard-dot watching flex-shrink-0" />
              <span className="muted-text truncate">
                {w.activity?.message || '正在思考并为你整理思路…'}
              </span>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm flex-shrink-0"
              onClick={() => {
                if (w.flow?.stage === 'discussing_skeleton' && w.flow?.pendingSkeleton) {
                  w.returnToPendingSkeleton()
                } else {
                  w.cancel()
                }
              }}
            >
              取消
            </button>
          </div>
        ) : (
          <AiThinkingCard
            reactStep={frame.react_step}
            traceSteps={w.traceSteps}
            evidenceWarning={w.evidenceWarning}
          />
        )}

        {/* 教练温暖正文 */}
        <div className="coach-reply-card">
          <p className="m-0 whitespace-pre-wrap text-[14.5px] leading-[1.68]" style={{ color: 'var(--text-1)' }}>
            {frame.reply}
          </p>
        </div>

        {/* 唯一主交互区：有积木绝不渲染 quick_replies */}
        {hasWidget ? (
          <DynamicCanvas
            key={canvasKey}
            widgets={activeWidgets}
            disabled={w.loading}
            hideSubmitBar
            onDraftChange={setCanvasDraft}
          />
        ) : (
          frame.quick_replies &&
          frame.quick_replies.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {frame.quick_replies.map((qr) => (
                <button
                  key={qr}
                  type="button"
                  className="btn btn-glass btn-sm"
                  disabled={w.loading}
                  onClick={() => submitQuickReply(qr)}
                >
                  {qr}
                </button>
              ))}
            </div>
          )
        )}

        {/* 对话顺手画像提议（轻量不抢主操作） */}
        <ProfileSuggestionBar compact scope={{ kind: 'planning' }} />

        {/* 材料芯片条与资料库开关 */}
        <ContextMaterialsBar
          sources={w.planningSources}
          disabled={w.loading || w.pending}
          compact
          imageTipVisible={imageTipVisible}
          onImageAdded={onImageAdded}
          onDismissImageTip={onDismissImageTip}
          onPreview={onPreviewMaterial}
        />
      </div>

      {/* 3. 固定吸底 3 合 1 统一提交栏 */}
      <div className="coach-sticky-footer">
        <div className="flex items-center gap-2">
          <input
            aria-label="补充说明或直接回复"
            className="field-input flex-1 text-[13.5px]"
            placeholder={
              hasWidget
                ? '选好上方选项，也可以顺手补充一句或粘贴截图…'
                : '直接回复，或粘贴一段文字 / 截图…'
            }
            disabled={w.loading}
            value={input}
            onPaste={handlePaste}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                e.preventDefault()
                if (primaryIsGenerate) submitCombined(true)
                else if (canContinue) submitCombined(false)
              }
            }}
          />

          {primaryIsGenerate ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={w.loading}
              onClick={() => submitCombined(true)}
            >
              <Sparkles size={14} />
              {isDiscussingSkeleton ? '更新路线图' : '生成方案'}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              disabled={w.loading || !canContinue}
              onClick={() => submitCombined(false)}
            >
              <span>继续</span>
              <ArrowRight size={14} />
            </button>
          )}
        </div>

        {/* 底行极轻文字操作 */}
        <div className="coach-footer-links">
          <div className="flex items-center gap-2">
            {!primaryIsGenerate && (
              <button
                type="button"
                className="coach-text-link accent"
                disabled={w.loading}
                onClick={() => submitCombined(true)}
              >
                <Sparkles size={12} />
                {isDiscussingSkeleton ? '直接更新路线图' : '直接生成方案'}
              </button>
            )}
          </div>

          {!isDiscussingSkeleton && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="subtle-text">切换模式：</span>
              {modes
                .filter((m) => m !== w.flow?.mode)
                .map((m) => (
                  <button
                    key={m}
                    type="button"
                    className="coach-text-link"
                    disabled={w.loading || (m === 'brain_dump' && w.thoughtSending)}
                    onClick={() => {
                      if (m === 'brain_dump') void w.switchToThoughtChat(input)
                      else void w.switchFlow(input, m)
                    }}
                  >
                    {labels[m]}
                  </button>
                ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export type EditorActions = Pick<ReturnType<typeof useWorkspace.getState>, 'confirm' | 'cancel'>

export interface DraftEditorProps extends EditorActions {
  draft: Draft
  onRefine?: (card: Draft['card'], feedback: string) => Promise<void>
  refining?: boolean
  onCancelRefine?: () => void
  canUndoRefine?: boolean
  onUndoRefine?: () => void
  canStepBack?: boolean
  onStepBack?: () => void
  traceSteps?: HarnessTraceEntry[]
  evidenceWarning?: string
  activityMessage?: string
}

export function DraftEditor({
  draft,
  confirm,
  cancel,
  onRefine,
  refining = false,
  onCancelRefine,
  canUndoRefine = false,
  onUndoRefine,
  canStepBack = false,
  onStepBack,
  traceSteps = [],
  evidenceWarning,
  activityMessage,
}: DraftEditorProps) {
  const [card, edit] = useState(draft.card)
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [outlineOpen, setOutlineOpen] = useState(false)
  const split = card.type === 'split_card'
  const steps = card.type === 'goal_detail_card' ? card.tasks.find((t) => t.steps)!.steps! : card.steps
  const reactStep = 'react_step' in draft.card ? draft.card.react_step : undefined
  const isStandaloneAction = card.type === 'action_card' && !draft.target
  const actionOutline = isStandaloneAction ? (card.outline ?? []) : []

  function changeStep(index: number, patch: Partial<(typeof steps)[number]>) {
    const next = steps.map((s, i) => (index === i ? { ...s, ...patch } : s))
    edit(
      card.type === 'goal_detail_card'
        ? { ...card, tasks: card.tasks.map((t) => (t.steps ? { ...t, steps: next } : t)) }
        : { ...card, steps: next },
    )
  }

  function updateActionOutline(next: { title: string }[]) {
    if (card.type !== 'action_card') return
    edit({ ...card, outline: next.length ? next : undefined })
  }

  function normalizedCard(): Draft['card'] {
    if (card.type !== 'action_card' || draft.target) return card
    const trimmedOutline = card.outline?.map((o) => ({ title: o.title.trim() })).filter((o) => o.title)
    return {
      ...card,
      goal_note: cleanOptional(card.goal_note),
      outline: trimmedOutline?.length ? trimmedOutline : undefined,
    }
  }

  const min = 2
  const max = split ? 5 : 60
  const maxSteps = split ? 3 : 6
  const busy = saving || refining
  const totalMinutes = steps.reduce(
    (sum, s) => sum + (Number.isFinite(s.est_minutes) && s.est_minutes > 0 ? s.est_minutes : 0),
    0,
  )

  async function save(exit?: 'start' | 'today' | 'later') {
    setSaving(true)
    try {
      await confirm(draft, exit, normalizedCard())
    } finally {
      setSaving(false)
    }
  }

  async function submitRefine(raw: string) {
    const text = raw.trim()
    if (!onRefine || busy || !text) return
    setFeedback(text)
    await onRefine(normalizedCard(), text)
  }

  const invalid =
    steps.length < 2 ||
    steps.length > maxSteps ||
    steps.some(
      (s) => !s.title.trim() || !Number.isInteger(s.est_minutes) || s.est_minutes < min || s.est_minutes > max,
    ) ||
    (card.type === 'action_card' && !card.title.trim()) ||
    (isStandaloneAction && actionOutline.some((o) => !o.title.trim())) ||
    (card.type === 'goal_detail_card' && card.tasks.some((t) => !t.title.trim()))

  return (
    <div className="flex flex-col gap-4">
      <fieldset disabled={busy} className="m-0 flex flex-col gap-4 border-0 p-0">
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            {canStepBack && onStepBack && (
              <button
                type="button"
                className="coach-back-btn self-start"
                onClick={onStepBack}
              >
                <ArrowLeft size={13} />
                返回上一步
              </button>
            )}
            <h2 className="m-0 text-lg font-semibold">{split ? '换成更轻的几小步' : '确认接下来的步骤'}</h2>
            <span className="subtle-text">
              {split
                ? `可直接修改，确认后才会保存 · 每步 ${min}–${max} 分钟`
                : `可直接修改，确认后才会保存 · 2–${maxSteps} 步，每步 ${min}–${max} 分钟 · 共 ${totalMinutes} 分钟`}
            </span>
          </div>
          <button type="button" className="icon-btn" aria-label="取消草案" onClick={cancel}>
            <X size={16} />
          </button>
        </div>

        {!refining && (
          <AiThinkingCard
            reactStep={reactStep}
            traceSteps={traceSteps}
            evidenceWarning={evidenceWarning}
          />
        )}

        {card.type === 'goal_detail_card' ? (
          <div className="flex flex-col gap-2.5">
            {card.tasks.map((t, i) => (
              <div
                key={i}
                className="flex flex-col gap-2 rounded-2xl p-3"
                style={{ background: 'var(--surface-soft)' }}
              >
                <span className="subtle-text">{t.steps ? '首选推进任务' : '后续待拆任务'}</span>
                <input
                  aria-label={'任务' + (i + 1)}
                  className="field-input font-medium"
                  value={t.title}
                  onChange={(e) =>
                    edit({
                      ...card,
                      tasks: card.tasks.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)),
                    })
                  }
                />
                <input
                  aria-label={'背景' + (i + 1)}
                  className="field-input text-xs"
                  placeholder="任务背景（可选）"
                  maxLength={300}
                  value={t.background_summary}
                  onChange={(e) =>
                    edit({
                      ...card,
                      tasks: card.tasks.map((x, j) =>
                        j === i ? { ...x, background_summary: e.target.value } : x,
                      ),
                    })
                  }
                />
              </div>
            ))}
          </div>
        ) : card.type === 'action_card' ? (
          <div className="flex flex-col gap-2">
            <input
              aria-label="任务标题"
              className="field-input font-medium"
              value={card.title}
              onChange={(e) => edit({ ...card, title: e.target.value })}
            />
            {isStandaloneAction && card.goal_note !== undefined && (
              <input
                aria-label="整体目标说明"
                className="field-input text-[13px]"
                placeholder="这件事整体想做成什么样（可选，最多 300 字）"
                maxLength={300}
                value={card.goal_note ?? ''}
                onChange={(e) => edit({ ...card, goal_note: e.target.value })}
              />
            )}
            <textarea
              aria-label="任务背景"
              className="field-textarea"
              placeholder="补充背景（可选）"
              maxLength={300}
              value={card.background_summary}
              onChange={(e) => edit({ ...card, background_summary: e.target.value })}
            />
          </div>
        ) : null}

        <div className="flex flex-col gap-2">
          {steps.map((s, i) => (
            <motion.div
              key={i}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.04 }}
              className="flex items-start gap-2"
            >
              <span
                className="mt-1.5 inline-flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-xs font-medium"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent-solid)' }}
              >
                {i + 1}
              </span>
              <AutoResizeTextarea
                aria-label={'步骤' + (i + 1)}
                className="flex-1"
                value={s.title}
                onChange={(val) => changeStep(i, { title: val })}
              />
              <div className="flex flex-shrink-0 items-center gap-1 pt-0.5">
                <input
                  type="number"
                  min={min}
                  max={max}
                  aria-label="分钟"
                  className="field-input text-center tabular-nums"
                  style={{ width: 62, padding: '7px 6px' }}
                  value={s.est_minutes}
                  onChange={(e) => changeStep(i, { est_minutes: Number(e.target.value) })}
                />
                <span className="subtle-text">分</span>
              </div>
              {steps.length > 2 && (
                <button
                  type="button"
                  aria-label="移除该步骤"
                  className="icon-btn mt-1"
                  onClick={() => {
                    const next = steps.filter((_, j) => j !== i)
                    edit(
                      card.type === 'goal_detail_card'
                        ? { ...card, tasks: card.tasks.map((t) => (t.steps ? { ...t, steps: next } : t)) }
                        : { ...card, steps: next },
                    )
                  }}
                >
                  <Trash2 size={14} />
                </button>
              )}
            </motion.div>
          ))}

          {steps.length < maxSteps && (
            <button
              type="button"
              className="btn btn-ghost btn-sm self-start"
              onClick={() => {
                const next = [...steps, { title: '', est_minutes: split ? min : 5 }]
                edit(
                  card.type === 'goal_detail_card'
                    ? { ...card, tasks: card.tasks.map((t) => (t.steps ? { ...t, steps: next } : t)) }
                    : { ...card, steps: next },
                )
              }}
            >
              <Plus size={14} />
              加一步
            </button>
          )}
        </div>

        {/* 首次单任务多段后续轮廓：小事无轮廓不占位，有轮廓默认精简一行可展开编辑 */}
        {isStandaloneAction && actionOutline.length > 0 && (
          <div className="outline-inline-box">
            <button
              type="button"
              className="outline-inline-toggle"
              aria-expanded={outlineOpen}
              onClick={() => setOutlineOpen((v) => !v)}
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span className="outline-inline-badge">后续轮廓 · {actionOutline.length} 段</span>
                {!outlineOpen && (
                  <span className="subtle-text truncate">
                    {actionOutline.map((o) => o.title.trim() || '未命名').join(' · ')}
                  </span>
                )}
              </div>
              <span className="subtle-text inline-flex flex-shrink-0 items-center gap-1">
                <span>{outlineOpen ? '收起' : '展开编辑'}</span>
                {outlineOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              </span>
            </button>

            <AnimatePresence initial={false}>
              {outlineOpen && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="overflow-hidden"
                >
                  <div className="outline-inline-editor">
                    <span className="subtle-text">
                      这些后续段不会立刻展开成待办，做完当前段后再按需拆细（最多 8 段，每段 ≤ 60 字）。
                    </span>
                    {actionOutline.map((item, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <span className="outline-index-dot">{idx + 1}</span>
                        <input
                          aria-label={`后续轮廓${idx + 1}`}
                          maxLength={60}
                          className="field-input flex-1 text-[13px]"
                          style={{ padding: '6px 10px' }}
                          placeholder="写下一段大概做什么…"
                          value={item.title}
                          onChange={(e) =>
                            updateActionOutline(
                              actionOutline.map((o, j) => (j === idx ? { title: e.target.value } : o)),
                            )
                          }
                        />
                        <button
                          type="button"
                          className="icon-btn danger"
                          style={{ width: 26, height: 26 }}
                          aria-label={`移除后续轮廓${idx + 1}`}
                          onClick={() =>
                            updateActionOutline(actionOutline.filter((_, j) => j !== idx))
                          }
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}

                    {actionOutline.length < 8 && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm self-start"
                        onClick={() => updateActionOutline([...actionOutline, { title: '' }])}
                      >
                        <Plus size={13} />
                        加一段后续轮廓
                      </button>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </fieldset>

      {!split && onRefine && (
        <div className="draft-refine-box">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--text-2)' }}>
              <Sparkles size={13} style={{ color: 'var(--accent-solid)' }} />
              继续跟 AI 调整
            </span>
            {canUndoRefine && onUndoRefine && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={busy}
                onClick={onUndoRefine}
              >
                <RotateCcw size={13} />
                撤回上一版
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {REFINE_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className="refine-chip"
                disabled={busy}
                onClick={() => void submitRefine(preset)}
              >
                {preset}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <input
              aria-label="告诉 AI 如何调整"
              className="field-input flex-1 text-[13.5px]"
              placeholder="哪里不太顺手？说说怎么调，比如“拉满 2 小时 / 第一步再轻点”"
              disabled={busy}
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && feedback.trim()) {
                  e.preventDefault()
                  void submitRefine(feedback)
                }
              }}
            />
            <button
              type="button"
              className="btn btn-glass btn-sm"
              disabled={busy || !feedback.trim()}
              onClick={() => void submitRefine(feedback)}
            >
              <SendHorizontal size={13} />
              调整
            </button>
          </div>

          {refining && (
            <div role="status" className="refine-status-bar">
              <div className="flex items-center gap-2">
                <span className="guard-dot watching flex-shrink-0" />
                <span className="muted-text">
                  {activityMessage || '正在根据你的想法调整步骤…'}
                </span>
              </div>
              {onCancelRefine && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={onCancelRefine}
                >
                  取消本次调整
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {!split && <ProfileSuggestionBar compact scope={{ kind: 'planning' }} />}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={cancel}>
          放弃
        </button>
        <div className="flex flex-wrap items-center gap-2">
          {split ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || invalid}
              onClick={() => save('start')}
            >
              <Check size={15} />
              确认替换并继续
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy || invalid}
                onClick={() => save('later')}
              >
                放进规划箱
              </button>
              <button
                type="button"
                className="btn btn-glass"
                disabled={busy || invalid}
                onClick={() => save('today')}
              >
                加入此刻
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || invalid}
                onClick={() => save('start')}
              >
                <Play size={14} />
                立刻开始
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function BrainDumpPickCard({
  items,
  empathyLine,
  deferred,
  onPick,
  onCancel,
}: {
  items: string[]
  empathyLine?: string
  deferred?: string[]
  onPick: (item: string, mode: 'single_task' | 'long_term_goal') => void
  onCancel: () => void
}) {
  const [deferredOpen, setDeferredOpen] = useState(false)

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 text-lg font-semibold">挑一件此刻最想先动起来的</h2>
        <button type="button" className="icon-btn" aria-label="取消" onClick={onCancel}>
          <X size={16} />
        </button>
      </div>

      {empathyLine && (
        <div className="empathy-banner">
          <Leaf size={14} className="mt-0.5 flex-shrink-0" style={{ color: 'var(--accent-solid)' }} />
          <span>{empathyLine}</span>
        </div>
      )}

      <div className="flex flex-col gap-2">
        {items.map((x) => (
          <div
            key={x}
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3"
            style={{ background: 'var(--surface-soft)' }}
          >
            <span className="min-w-0 flex-1 font-medium">{x}</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => onPick(x, 'single_task')}
              >
                眼前的事
              </button>
              <button
                type="button"
                className="btn btn-glass btn-sm"
                onClick={() => onPick(x, 'long_term_goal')}
              >
                长期目标
              </button>
            </div>
          </div>
        ))}
      </div>

      {deferred && deferred.length > 0 && (
        <div className="deferred-box">
          <button
            type="button"
            className="deferred-toggle"
            aria-expanded={deferredOpen}
            onClick={() => setDeferredOpen(!deferredOpen)}
          >
            <span className="inline-flex items-center gap-1.5">
              {deferredOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              <span>今天先放一边（{deferred.length}）</span>
            </span>
            <span className="subtle-text">暂时不用操心</span>
          </button>

          <AnimatePresence initial={false}>
            {deferredOpen && (
              <motion.ul
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="deferred-list"
              >
                {deferred.map((item, i) => (
                  <li key={`${i}-${item}`} className="deferred-item">
                    <span className="deferred-dot" aria-hidden="true" />
                    <span>{item}</span>
                  </li>
                ))}
              </motion.ul>
            )}
          </AnimatePresence>
        </div>
      )}
    </div>
  )
}

export function Icebreaker({ onClose }: { onClose?: () => void }) {
  const w = useWorkspace()
  const [mode, setMode] = useState<W1['mode']>(w.composeMode)
  const [text, setText] = useState(w.planningInput)
  const [answer, setAnswer] = useState('')
  const [browserDragOver, setBrowserDragOver] = useState(false)
  const [previewMaterial, setPreviewMaterial] = useState<ContextSourceMeta | null>(null)
  const [imageTipVisible, setImageTipVisible] = useState(false)
  const mountedRef = useRef(true)
  const f = w.frame

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    setMode(w.composeMode)
  }, [w.composeMode])

  // 当通过「返回上一步」回到初始输入态时回填之前的输入
  useEffect(() => {
    if (!f && !w.draft && w.planningInput && !text) {
      setText(w.planningInput)
    }
  }, [f, w.draft, w.planningInput])

  const aiReady = w.hasKey && w.data.settings.disclosure_accepted
  const showQuickStart =
    !w.hasKey || (mode === 'single_task' && w.planningSources.length === 0)
  const isCoachLayout = !w.draft && f?.type === 'coach_turn'
  const isDragging = browserDragOver || (w.dragHover && w.activeContextTarget.scope === 'planning')
  const canStepBack = canStepBackNow(w)

  async function reply(val: string, skip = false) {
    await w.answer(val, skip)
    if (useWorkspace.getState().frame !== f) setAnswer('')
  }

  async function handleAiSubmit() {
    const trimmed = text.trim()
    if (!trimmed) return
    if (mode === 'brain_dump') {
      if (w.thoughtSending) return
      const ok = await w.startThoughtFromHome(trimmed)
      if (!ok) {
        if (!aiReady) w.setSettingsOpen(true)
        return
      }
      if (mountedRef.current) setText('')
      return
    }
    void w.begin(mode, trimmed)
  }

  async function handleQuickStart() {
    const trimmed = text.trim()
    if (!trimmed) return
    await w.quickStart(trimmed)
    if (!useWorkspace.getState().error) {
      setText('')
      onClose?.()
    }
  }

  function handleHeroPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const items = Array.from(e.clipboardData?.items ?? [])
    const imgItem = items.find((item) => item.type.startsWith('image/'))
    if (imgItem) {
      const file = imgItem.getAsFile()
      if (file) {
        e.preventDefault()
        setImageTipVisible(true)
        void w.addContextImage(file)
        return
      }
    }
    const pasted = e.clipboardData?.getData('text') ?? ''
    if (pasted.length > 1200) {
      e.preventDefault()
      void w.addContextPaste(pasted)
    }
  }

  return (
    <>
      <motion.section
        layoutId="ice-stage"
        data-tour-target="stage-card"
        initial={{ opacity: 0, y: 12, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 8, scale: 0.98 }}
        className={`glass-card relative ${
          isCoachLayout
            ? 'stage-card-coach'
            : 'stage-card-compact scroll-area flex flex-col gap-5'
        } ${isDragging ? 'drag-active' : ''}`}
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
                <span className="text-[15px] font-semibold">松开手，加为本次参考资料</span>
                <span className="subtle-text">支持文档、代码、文件夹、压缩包与截图</span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {w.draft ? (
          <DraftEditor
            key={w.draft.id ?? 'draft'}
            draft={w.draft}
            confirm={w.confirm}
            cancel={w.cancel}
            onRefine={w.draft.card.type !== 'split_card' ? w.refineDraft : undefined}
            refining={w.refining}
            onCancelRefine={w.cancelRefine}
            canUndoRefine={!!w.previousDraft}
            onUndoRefine={w.undoRefine}
            canStepBack={canStepBack}
            onStepBack={() => w.stepBackPlanning()}
            traceSteps={w.traceSteps}
            evidenceWarning={w.evidenceWarning}
            activityMessage={w.activity?.message}
          />
        ) : f?.type === 'skeleton_card' ? (
          <SkeletonEditor value={f} />
        ) : f?.type === 'coach_turn' ? (
          <CoachTurnView
            frame={f}
            fallbackMode={mode}
            imageTipVisible={imageTipVisible}
            onImageAdded={() => setImageTipVisible(true)}
            onDismissImageTip={() => setImageTipVisible(false)}
            onPreviewMaterial={setPreviewMaterial}
          />
        ) : (
          <fieldset className="m-0 flex flex-col gap-5 border-0 p-0" disabled={w.loading}>
            {f?.type === 'question' ? (
              <div className="flex flex-col gap-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {canStepBack && (
                      <button
                        type="button"
                        className="coach-back-btn"
                        onClick={() => w.stepBackPlanning()}
                      >
                        <ArrowLeft size={13} />
                        返回上一步
                      </button>
                    )}
                    <span className="focus-meta-pill">{labels[w.flow?.mode ?? mode]}</span>
                  </div>
                  <button type="button" className="icon-btn" aria-label="取消" onClick={w.cancel}>
                    <X size={16} />
                  </button>
                </div>

                <BeliefBoard
                  beliefs={w.flow?.beliefs ?? []}
                  disabled={w.loading || w.pending}
                  onEdit={(key, value, label) => w.editBelief(key, value, label)}
                  onRemove={(key) => w.removeBelief(key)}
                />

                {!w.loading && (
                  <AiThinkingCard
                    traceSteps={w.traceSteps}
                    evidenceWarning={w.evidenceWarning}
                  />
                )}

                <h2 className="m-0 text-xl font-semibold leading-snug">{f.question}</h2>
                <div className="flex flex-wrap gap-2">
                  {f.options.map((o) => (
                    <button key={o} type="button" className="btn btn-glass" onClick={() => reply(o)}>
                      {o}
                    </button>
                  ))}
                </div>
                {f.suggestion && (
                  <div className="suggestion-strip">
                    <div className="flex min-w-0 flex-1 items-start gap-2">
                      <Sparkles size={14} className="mt-0.5 flex-shrink-0" style={{ color: 'var(--accent-solid)' }} />
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="subtle-text">如果不想细想，可以先按默认猜想拆</span>
                        <span className="text-[13px] leading-snug" style={{ color: 'var(--text-1)' }}>
                          {f.suggestion}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-glass btn-sm flex-shrink-0"
                      onClick={() => reply(f.suggestion!)}
                    >
                      就按这个拆
                    </button>
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <input
                    className="field-input flex-1"
                    placeholder="也可以直接用自己的话说…"
                    value={answer}
                    onChange={(e) => setAnswer(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing && answer.trim()) reply(answer)
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!answer.trim()}
                    onClick={() => reply(answer)}
                  >
                    继续
                  </button>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => reply(answer, true)}>
                    不用问了，直接帮我拆
                  </button>
                  <div className="flex flex-wrap gap-1.5">
                    {modes
                      .filter((m) => m !== w.flow?.mode)
                      .map((m) => (
                        <button
                          key={m}
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={m === 'brain_dump' && w.thoughtSending}
                          onClick={async () => {
                            if (m === 'brain_dump') {
                              await w.switchToThoughtChat(answer)
                              if (useWorkspace.getState().frame !== f) setAnswer('')
                              return
                            }
                            await w.switchFlow(answer, m)
                            if (useWorkspace.getState().frame !== f) setAnswer('')
                          }}
                        >
                          改按「{labels[m]}」
                        </button>
                      ))}
                  </div>
                </div>
              </div>
            ) : f?.type === 'brain_dump_pick' ? (
              <BrainDumpPickCard
                key={f.items.join('|')}
                items={f.items}
                empathyLine={f.empathy_line}
                deferred={f.deferred}
                onPick={w.pick}
                onCancel={w.cancel}
              />
            ) : (
              <div className="flex flex-col gap-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex flex-col gap-1">
                    <h1 className="m-0 text-2xl font-semibold tracking-tight">此刻想先动哪一件事？</h1>
                    <span className="muted-text">不用想清全部，先写下一个念头，也可以顺手拖入相关资料。</span>
                  </div>
                  {onClose && (
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="收起输入框"
                      onClick={() => {
                        w.cancel()
                        onClose()
                      }}
                    >
                      <X size={16} />
                    </button>
                  )}
                </div>

                <textarea
                  autoFocus={!w.tourOpen}
                  data-tour-input="hero"
                  className="field-hero-textarea"
                  placeholder={
                    mode === 'brain_dump'
                      ? '把脑子里缠在一起的想法随手写下来，我们会进聊天室慢慢理清…'
                      : mode === 'long_term_goal'
                        ? '写下想长期推进的目标…'
                        : '写下眼前想推进的那件事，支持 Ctrl+V 粘贴截图…'
                  }
                  value={text}
                  onPaste={handleHeroPaste}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && text.trim()) {
                      e.preventDefault()
                      if (mode === 'brain_dump' || aiReady || !showQuickStart) void handleAiSubmit()
                      else void handleQuickStart()
                    }
                  }}
                />

                {/* 材料挂载芯片条 + 资料库选用与开关 */}
                <ContextMaterialsBar
                  sources={w.planningSources}
                  disabled={w.loading || w.pending}
                  compact
                  imageTipVisible={imageTipVisible}
                  onImageAdded={() => setImageTipVisible(true)}
                  onDismissImageTip={() => setImageTipVisible(false)}
                  onPreview={setPreviewMaterial}
                />

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="segment-group" role="group" aria-label="梳理模式">
                    {modes.map((m) => (
                      <button
                        key={m}
                        type="button"
                        className="segment-btn"
                        aria-pressed={mode === m}
                        onClick={() => setMode(m)}
                      >
                        {labels[m]}
                      </button>
                    ))}
                  </div>
                  {mode === 'brain_dump' && (
                    <span className="subtle-text">
                      {w.thoughtSending ? '理清思绪聊天室正在回复中…' : '提交后将在规划箱「理清思绪」聊天室继续聊'}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  {!aiReady ? (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => w.setSettingsOpen(true)}
                    >
                      <SlidersHorizontal size={13} />
                      {w.hasKey ? '开启 AI 联网后即可使用 AI 梳理' : '填写 API Key 后即可使用 AI 梳理'}
                    </button>
                  ) : (
                    <span className="subtle-text inline-flex items-center gap-1.5">
                      <FolderOpen size={12} />
                      Ctrl + Enter 快速提交
                    </span>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    {showQuickStart && (
                      <button
                        type="button"
                        className={w.hasKey ? 'btn btn-ghost btn-sm' : 'btn btn-primary'}
                        disabled={!text.trim()}
                        onClick={handleQuickStart}
                      >
                        <Play size={w.hasKey ? 12.5 : 14} />
                        不用 AI，直接计时
                      </button>
                    )}
                    <button
                      type="button"
                      className={aiReady ? 'btn btn-primary' : 'btn btn-glass'}
                      disabled={!text.trim() || (mode === 'brain_dump' && w.thoughtSending)}
                      onClick={() => void handleAiSubmit()}
                    >
                      {mode === 'brain_dump' ? (
                        <>
                          <MessageCircle size={14} />
                          开始聊聊
                        </>
                      ) : (
                        <>
                          <Sparkles size={14} />
                          AI 帮我梳理
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </fieldset>
        )}

        {!isCoachLayout && w.loading && !w.refining && (
          <div role="status" className="refine-status-bar">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="guard-dot watching flex-shrink-0" />
              <span className="muted-text truncate">
                {w.activity?.message ||
                  (f?.type === 'skeleton_card'
                    ? '正在把主攻阶段细化为可执行的步骤…'
                    : w.flow?.stage === 'diagnosing'
                      ? '教练正在思考并为你整理思路…'
                      : '正在帮你拆解步骤…')}
              </span>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm flex-shrink-0"
              onClick={() => {
                if (w.flow?.stage === 'discussing_skeleton' && w.flow?.pendingSkeleton) {
                  w.returnToPendingSkeleton()
                } else {
                  w.cancel()
                }
              }}
            >
              取消
            </button>
          </div>
        )}
      </motion.section>

      <MaterialPreviewModal
        source={previewMaterial}
        onClose={() => setPreviewMaterial(null)}
      />
    </>
  )
}

/* ============================================================================
   自然断点轻健康建议条（计时运行中绝对隐藏）
   ============================================================================ */
export function HealthSignalBanner({
  signal,
  compact = false,
}: {
  signal: PlanHealthSignal
  compact?: boolean
}) {
  const w = useWorkspace()
  // 绝对零打扰铁律：只要正在计时，绝不渲染任何健康建议条
  if (w.data.active_timer_state && !w.waiting) return null

  const isThought = signal.action === 'open_thought'
  const actionLabel =
    signal.action === 'open_thought'
      ? '去理清思绪聊聊'
      : signal.action === 'replan_goal'
        ? '对一下进度'
        : '顺手调整几步'

  function handleAction() {
    if (signal.action === 'open_thought') {
      w.openHealthThought(signal)
    } else if (signal.action === 'replan_goal') {
      w.openReplanGoal(signal.entity_id)
    } else {
      w.openReplanTask(signal.entity_id)
    }
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 4 }}
      className={`health-banner ${compact ? 'is-compact' : ''} ${isThought ? 'is-thought' : ''}`}
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <span className={`health-banner-icon ${isThought ? 'is-thought' : ''}`}>
          {isThought ? <MessageCircle size={14} /> : <Compass size={14} />}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-[13px] font-semibold leading-snug" style={{ color: 'var(--text-1)' }}>
            {signal.headline}
          </span>
          <span className="text-[12px] leading-relaxed" style={{ color: 'var(--text-2)' }}>
            {signal.detail}
          </span>
        </div>
      </div>

      <div className="flex flex-shrink-0 items-center gap-1.5">
        <button
          type="button"
          className="btn btn-glass btn-sm"
          disabled={w.loading || w.refining || w.pending || (isThought && w.thoughtSending)}
          onClick={handleAction}
        >
          {actionLabel}
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => w.dismissHealthSignal(signal.key)}
        >
          先不用
        </button>
      </div>
    </motion.div>
  )
}

/* ============================================================================
   双尺度滚动重评面板（长期目标 replanGoal + 眼前任务 replanTask，支持保持原计划不变）
   ============================================================================ */
function formatEffortMinutes(totalSec: number) {
  const min = Math.floor(totalSec / 60)
  if (min <= 0) return totalSec > 0 ? '不到 1 分钟' : '0 分钟'
  if (min < 60) return `${min} 分钟`
  const h = Math.floor(min / 60)
  const m = min % 60
  return m > 0 ? `${h} 小时 ${m} 分钟` : `${h} 小时`
}

function formatBudgetLabel(min?: number | null) {
  if (!min || min <= 0) return ''
  if (min < 60) return `每周 ${min} 分钟`
  const hours = Number((min / 60).toFixed(1))
  return `每周约 ${hours} 小时（${min} 分钟）`
}

function ReplanGoalReviewCard({ draft }: { draft: ReplanDraft }) {
  const w = useWorkspace()
  const isKeep = draft.card.recommendation === 'keep_current'
  const baseWeeklyBudget = draft.base_snapshot.weekly_budget_min
  const [horizon, setHorizon] = useState(draft.card.horizon ?? draft.base_snapshot.horizon ?? '')
  const [feasibility, setFeasibility] = useState(draft.card.feasibility_note ?? '')
  const [weeklyBudgetText, setWeeklyBudgetText] = useState(
    String(isKeep ? (baseWeeklyBudget ?? '') : (draft.card.weekly_budget_min ?? baseWeeklyBudget ?? '')),
  )
  const [budgetCalibrated, setBudgetCalibrated] = useState(false)
  const [stages, setStages] = useState(
    () =>
      draft.card.stages?.map((s) => ({
        title: s.title,
        timeframe: s.timeframe ?? '',
        milestone: s.milestone ?? '',
        rhythm: s.rhythm ?? '',
      })) ?? [],
  )
  const [oldOpen, setOldOpen] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const keepMode = draft.card.recommendation === 'keep_current'
    const baseBudget = draft.base_snapshot.weekly_budget_min
    setHorizon(draft.card.horizon ?? draft.base_snapshot.horizon ?? '')
    setFeasibility(draft.card.feasibility_note ?? '')
    setWeeklyBudgetText(
      String(keepMode ? (baseBudget ?? '') : (draft.card.weekly_budget_min ?? baseBudget ?? '')),
    )
    setBudgetCalibrated(false)
    setStages(
      draft.card.stages?.map((s) => ({
        title: s.title,
        timeframe: s.timeframe ?? '',
        milestone: s.milestone ?? '',
        rhythm: s.rhythm ?? '',
      })) ?? [],
    )
  }, [draft])

  const busy = saving || w.pending || !!draft.pending
  const parsedBudget = (() => {
    const t = weeklyBudgetText.trim()
    if (!t) return undefined
    const n = Number(t)
    return Number.isInteger(n) && n >= 1 && n <= 10080 ? n : NaN
  })()
  const budgetInvalid = Number.isNaN(parsedBudget)
  const keepBudgetInvalid = isKeep && budgetCalibrated && budgetInvalid
  const adjustInvalid =
    budgetInvalid ||
    stages.length < 1 ||
    stages.length > 5 ||
    stages.some((s) => !s.title.trim())

  async function handleKeep() {
    if (busy || keepBudgetInvalid) return
    setSaving(true)
    try {
      if (!isKeep) {
        await w.confirmKeepCurrentPlan(draft)
        return
      }
      const revisedWeeklyBudgetMin =
        budgetCalibrated && parsedBudget !== undefined ? parsedBudget : undefined
      await w.confirmKeepCurrentPlan(draft, revisedWeeklyBudgetMin)
    } finally {
      setSaving(false)
    }
  }

  async function handleAdopt() {
    if (busy || adjustInvalid) return
    setSaving(true)
    try {
      const edited: ReplanDraft['card'] = {
        ...draft.card,
        recommendation: 'adjust',
        horizon: cleanOptional(horizon),
        feasibility_note: cleanOptional(feasibility),
        weekly_budget_min: parsedBudget,
        stages: stages.map((s) => ({
          title: s.title.trim(),
          timeframe: cleanOptional(s.timeframe),
          milestone: cleanOptional(s.milestone),
          rhythm: cleanOptional(s.rhythm),
        })),
      }
      await w.confirmReplanDraft(draft, edited)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="focus-meta-pill">
            <Compass size={12.5} />
            长期目标 · 路线评估建议
          </span>
          <span className="subtle-text truncate max-w-[260px]">{draft.base_snapshot.title}</span>
        </div>
        <button type="button" className="icon-btn" aria-label="取消评估" disabled={busy} onClick={w.cancel}>
          <X size={16} />
        </button>
      </div>

      <AiThinkingCard
        reactStep={draft.card.react_step}
        traceSteps={w.traceSteps}
        evidenceWarning={w.evidenceWarning}
      />

      <div className="replan-protect-note">
        <ShieldCheck size={14} className="mt-0.5 flex-shrink-0" style={{ color: 'var(--accent-solid)' }} />
        <span>
          已展开的 {draft.base_snapshot.other_stage_ids.length} 个阶段、已完成 {draft.base_snapshot.completed_step_count} 步和累计 {formatEffortMinutes(draft.base_snapshot.effective_total_sec)} 计时都会原样保留。
        </span>
      </div>

      {isKeep ? (
        <div className="replan-keep-card">
          <div className="flex items-center gap-2">
            <span className="replan-keep-orb">
              <Check size={15} />
            </span>
            <div className="flex flex-col">
              <span className="text-[15px] font-semibold" style={{ color: 'var(--text-1)' }}>
                当前路线依然合适，无需推翻重来
              </span>
              <span className="subtle-text">确认后会刷新本轮观察周期，近期不会重复提醒</span>
            </div>
          </div>

          {draft.card.keep_reason && (
            <p className="m-0 text-[13.5px] leading-relaxed" style={{ color: 'var(--text-1)' }}>
              {draft.card.keep_reason}
            </p>
          )}

          {draft.card.feasibility_note && (
            <p className="muted-text m-0 leading-relaxed">{draft.card.feasibility_note}</p>
          )}

          <div className="flex flex-col gap-2 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] select-none"
                style={{ color: 'var(--text-2)' }}
              >
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={budgetCalibrated}
                  onChange={(e) => {
                    const checked = e.target.checked
                    setBudgetCalibrated(checked)
                    if (!checked) {
                      setWeeklyBudgetText(String(baseWeeklyBudget ?? ''))
                    }
                  }}
                  style={{ accentColor: 'var(--accent-solid)' }}
                />
                <span>顺手校准每周预算</span>
              </label>
              {!budgetCalibrated && (
                <span className="subtle-text">
                  {baseWeeklyBudget ? `当前：${formatBudgetLabel(baseWeeklyBudget)}` : '当前未设置预算'}
                </span>
              )}
            </div>
            {budgetCalibrated && (
              <div className="flex flex-wrap items-center justify-between gap-2 pl-5">
                <label className="flex flex-wrap items-center gap-2 text-[12.5px]" style={{ color: 'var(--text-2)' }}>
                  <span>每周投入（分钟）</span>
                  <input
                    type="number"
                    min={1}
                    max={10080}
                    disabled={busy}
                    aria-label="校准每周投入预算分钟数"
                    className="field-input text-center tabular-nums"
                    style={{ width: 92, padding: '6px 8px', fontSize: 13 }}
                    placeholder="如 300"
                    value={weeklyBudgetText}
                    onChange={(e) => setWeeklyBudgetText(e.target.value)}
                  />
                </label>
                {parsedBudget && !budgetInvalid && (
                  <span className="subtle-text">{formatBudgetLabel(parsedBudget)}</span>
                )}
              </div>
            )}
            {keepBudgetInvalid && (
              <span className="pl-5 text-xs" style={{ color: 'var(--danger-text)' }}>
                每周预算请输入 1 到 10080 之间的整数分钟，或留空保持不变。
              </span>
            )}
          </div>
        </div>
      ) : (
        <fieldset disabled={busy} className="m-0 flex flex-col gap-3.5 border-0 p-0">
          {feasibility.trim() && (
            <div className="goal-feasibility-card">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold" style={{ color: 'var(--accent-solid)' }}>
                <Compass size={13} />
                <span>节奏与现实校准</span>
              </div>
              <p className="m-0 text-[13px] leading-relaxed" style={{ color: 'var(--text-2)' }}>
                {feasibility.trim()}
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="subtle-text">调整后总周期（可选，最多 40 字）</span>
              <input
                maxLength={40}
                className="field-input text-[13.5px]"
                placeholder="如：接下来 6 周"
                value={horizon}
                onChange={(e) => setHorizon(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="subtle-text">
                每周预算（分钟，可选{parsedBudget && !budgetInvalid ? ` · ${formatBudgetLabel(parsedBudget)}` : ''}）
              </span>
              <input
                type="number"
                min={1}
                max={10080}
                className="field-input text-[13.5px] tabular-nums"
                placeholder="如：300（约 5 小时）"
                value={weeklyBudgetText}
                onChange={(e) => setWeeklyBudgetText(e.target.value)}
              />
            </label>
          </div>
          {budgetInvalid && (
            <span className="text-xs" style={{ color: 'var(--danger-text)' }}>
              每周预算请输入 1 到 10080 之间的整数分钟，或留空。
            </span>
          )}

          {/* 调整后的未展开阶段列表 */}
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-semibold" style={{ color: 'var(--text-1)' }}>
                更新后的后续阶段（1–5 个，均可直接修改）
              </span>
              {stages.length < 5 && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() =>
                    setStages([...stages, { title: '', timeframe: '', milestone: '', rhythm: '' }])
                  }
                >
                  <Plus size={13} />
                  加一阶段
                </button>
              )}
            </div>

            {stages.map((st, idx) => (
              <div key={idx} className="skeleton-stage-card">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="inline-flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-xs font-semibold"
                    style={{ background: 'var(--accent-soft)', color: 'var(--accent-solid)' }}
                  >
                    {idx + 1}
                  </span>
                  <input
                    aria-label={`新阶段${idx + 1}时间跨度`}
                    className="field-input skeleton-timeframe-input"
                    placeholder="如 第 3–4 周"
                    maxLength={30}
                    value={st.timeframe}
                    onChange={(e) =>
                      setStages(stages.map((x, j) => (j === idx ? { ...x, timeframe: e.target.value } : x)))
                    }
                  />
                  <input
                    aria-label={`新阶段${idx + 1}名称`}
                    className="field-input min-w-[140px] flex-1 font-medium"
                    placeholder="阶段名称"
                    value={st.title}
                    onChange={(e) =>
                      setStages(stages.map((x, j) => (j === idx ? { ...x, title: e.target.value } : x)))
                    }
                  />
                  {stages.length > 1 && (
                    <button
                      type="button"
                      className="icon-btn danger"
                      aria-label="移除该阶段"
                      onClick={() => setStages(stages.filter((_, j) => j !== idx))}
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>

                <div className="skeleton-stage-meta-grid">
                  <div className="skeleton-meta-field">
                    <span className="skeleton-meta-tag">
                      <Flag size={11} />
                      过关标准
                    </span>
                    <input
                      className="field-input text-[12.5px]"
                      placeholder="这一阶段做到什么程度算过关（可选）"
                      maxLength={120}
                      value={st.milestone}
                      onChange={(e) =>
                        setStages(stages.map((x, j) => (j === idx ? { ...x, milestone: e.target.value } : x)))
                      }
                    />
                  </div>
                  <div className="skeleton-meta-field">
                    <span className="skeleton-meta-tag">
                      <Repeat size={11} />
                      推进节奏
                    </span>
                    <input
                      className="field-input text-[12.5px]"
                      placeholder="每周 / 每天怎么推进（可选）"
                      maxLength={120}
                      value={st.rhythm}
                      onChange={(e) =>
                        setStages(stages.map((x, j) => (j === idx ? { ...x, rhythm: e.target.value } : x)))
                      }
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* 折叠对照：将被替换的原未展开阶段 */}
          {draft.base_snapshot.unexpanded_stages.length > 0 && (
            <div className="deferred-box">
              <button
                type="button"
                className="deferred-toggle"
                aria-expanded={oldOpen}
                onClick={() => setOldOpen((v) => !v)}
              >
                <span className="inline-flex items-center gap-1.5">
                  {oldOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  <span>对照原来的未展开阶段（{draft.base_snapshot.unexpanded_stages.length}）</span>
                </span>
                <span className="subtle-text">确认后替换为上方新阶段</span>
              </button>
              <AnimatePresence initial={false}>
                {oldOpen && (
                  <motion.ul
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    className="deferred-list"
                  >
                    {draft.base_snapshot.unexpanded_stages.map((old) => (
                      <li key={old.id} className="deferred-item">
                        <span className="deferred-dot" aria-hidden="true" />
                        <span className="line-through opacity-75">
                          {old.timeframe ? `${old.timeframe} · ` : ''}
                          {old.title}
                        </span>
                      </li>
                    ))}
                  </motion.ul>
                )}
              </AnimatePresence>
            </div>
          )}
        </fieldset>
      )}

      <ProfileSuggestionBar compact scope={{ kind: 'planning' }} />

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={w.cancel}>
          取消
        </button>
        <div className="flex flex-wrap items-center gap-2">
          {isKeep ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || keepBudgetInvalid}
              onClick={() => void handleKeep()}
            >
              <Check size={14} />
              {busy ? '正在确认…' : '保持原计划不变'}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-glass"
                disabled={busy}
                onClick={() => void handleKeep()}
              >
                先保持原计划
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || adjustInvalid}
                onClick={() => void handleAdopt()}
              >
                <Check size={14} />
                {busy ? '正在保存…' : '确认采用新方案'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function ReplanTaskReviewCard({ draft }: { draft: ReplanTaskDraft }) {
  const w = useWorkspace()
  const isKeep = draft.card.recommendation === 'keep_current'
  const [steps, setSteps] = useState(
    () => draft.card.steps?.map((s) => ({ title: s.title, est_minutes: s.est_minutes })) ?? [],
  )
  const [oldOpen, setOldOpen] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setSteps(draft.card.steps?.map((s) => ({ title: s.title, est_minutes: s.est_minutes })) ?? [])
  }, [draft])

  const busy = saving || w.pending || !!draft.pending
  const totalMinutes = steps.reduce(
    (sum, s) => sum + (Number.isFinite(s.est_minutes) && s.est_minutes > 0 ? s.est_minutes : 0),
    0,
  )
  const adjustInvalid =
    steps.length < 2 ||
    steps.length > 6 ||
    steps.some(
      (s) => !s.title.trim() || !Number.isInteger(s.est_minutes) || s.est_minutes < 2 || s.est_minutes > 60,
    )

  async function handleKeep() {
    if (busy) return
    setSaving(true)
    try {
      await w.confirmKeepCurrentPlan(draft)
    } finally {
      setSaving(false)
    }
  }

  async function handleAdopt() {
    if (busy || adjustInvalid) return
    setSaving(true)
    try {
      const edited: ReplanTaskDraft['card'] = {
        ...draft.card,
        recommendation: 'adjust',
        steps: steps.map((s) => ({ title: s.title.trim(), est_minutes: s.est_minutes })),
      }
      await w.confirmReplanTaskDraft(draft, edited)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="focus-meta-pill">
            <RefreshCw size={12} />
            眼前的事 · 剩余步骤评估
          </span>
          <span className="subtle-text truncate max-w-[260px]">{draft.base_snapshot.title}</span>
        </div>
        <button type="button" className="icon-btn" aria-label="取消评估" disabled={busy} onClick={w.cancel}>
          <X size={16} />
        </button>
      </div>

      <AiThinkingCard
        reactStep={draft.card.react_step}
        traceSteps={w.traceSteps}
        evidenceWarning={w.evidenceWarning}
      />

      <div className="replan-protect-note">
        <ShieldCheck size={14} className="mt-0.5 flex-shrink-0" style={{ color: 'var(--accent-solid)' }} />
        <span>
          已完成的 {draft.base_snapshot.completed_step_ids.length} 步和已累计投入的 {formatEffortMinutes(draft.base_snapshot.effective_total_sec)} 计时会完整保留，只调整尚未完成的步骤。
        </span>
      </div>

      {isKeep ? (
        <div className="replan-keep-card">
          <div className="flex items-center gap-2">
            <span className="replan-keep-orb">
              <Check size={15} />
            </span>
            <div className="flex flex-col">
              <span className="text-[15px] font-semibold" style={{ color: 'var(--text-1)' }}>
                现有步骤依然顺手，继续按原计划推进就好
              </span>
              <span className="subtle-text">确认后会刷新观察起点，近期不会重复打扰</span>
            </div>
          </div>

          {draft.card.keep_reason && (
            <p className="m-0 text-[13.5px] leading-relaxed" style={{ color: 'var(--text-1)' }}>
              {draft.card.keep_reason}
            </p>
          )}
        </div>
      ) : (
        <fieldset disabled={busy} className="m-0 flex flex-col gap-3 border-0 p-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[13px] font-semibold" style={{ color: 'var(--text-1)' }}>
              建议替换后的剩余步骤（2–6 步，每步 2–60 分 · 共 {totalMinutes} 分钟）
            </span>
          </div>

          <div className="flex flex-col gap-2">
            {steps.map((s, idx) => (
              <div key={idx} className="flex items-start gap-2">
                <span
                  className="mt-1.5 inline-flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-xs font-medium"
                  style={{ background: 'var(--accent-soft)', color: 'var(--accent-solid)' }}
                >
                  {idx + 1}
                </span>
                <AutoResizeTextarea
                  aria-label={`新步骤${idx + 1}`}
                  className="flex-1"
                  value={s.title}
                  onChange={(val) =>
                    setSteps(steps.map((x, j) => (j === idx ? { ...x, title: val } : x)))
                  }
                />
                <div className="flex flex-shrink-0 items-center gap-1 pt-0.5">
                  <input
                    type="number"
                    min={2}
                    max={60}
                    aria-label="预计分钟"
                    className="field-input text-center tabular-nums"
                    style={{ width: 62, padding: '7px 6px' }}
                    value={s.est_minutes}
                    onChange={(e) =>
                      setSteps(
                        steps.map((x, j) => (j === idx ? { ...x, est_minutes: Number(e.target.value) } : x)),
                      )
                    }
                  />
                  <span className="subtle-text">分</span>
                </div>
                {steps.length > 2 && (
                  <button
                    type="button"
                    aria-label="移除该步骤"
                    className="icon-btn mt-1"
                    onClick={() => setSteps(steps.filter((_, j) => j !== idx))}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            ))}

            {steps.length < 6 && (
              <button
                type="button"
                className="btn btn-ghost btn-sm self-start"
                onClick={() => setSteps([...steps, { title: '', est_minutes: 5 }])}
              >
                <Plus size={14} />
                加一步
              </button>
            )}
          </div>

          {draft.base_snapshot.remaining_steps.length > 0 && (
            <div className="deferred-box">
              <button
                type="button"
                className="deferred-toggle"
                aria-expanded={oldOpen}
                onClick={() => setOldOpen((v) => !v)}
              >
                <span className="inline-flex items-center gap-1.5">
                  {oldOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  <span>对照原来的剩余步骤（{draft.base_snapshot.remaining_steps.length}）</span>
                </span>
                <span className="subtle-text">确认后替换为上方新步骤</span>
              </button>
              <AnimatePresence initial={false}>
                {oldOpen && (
                  <motion.ul
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    className="deferred-list"
                  >
                    {draft.base_snapshot.remaining_steps.map((old) => (
                      <li key={old.id} className="deferred-item">
                        <span className="deferred-dot" aria-hidden="true" />
                        <span className="line-through opacity-75">
                          {old.title}（{old.est_minutes} 分）
                        </span>
                      </li>
                    ))}
                  </motion.ul>
                )}
              </AnimatePresence>
            </div>
          )}
        </fieldset>
      )}

      <ProfileSuggestionBar compact scope={{ kind: 'planning' }} />

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={w.cancel}>
          取消
        </button>
        <div className="flex flex-wrap items-center gap-2">
          {isKeep ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void handleKeep()}
            >
              <Check size={14} />
              {busy ? '正在确认…' : '保持原计划不变'}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-glass"
                disabled={busy}
                onClick={() => void handleKeep()}
              >
                先保持原计划
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || adjustInvalid}
                onClick={() => void handleAdopt()}
              >
                <Check size={14} />
                {busy ? '正在保存…' : '确认采用新方案'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

export function ReplanPanel() {
  const w = useWorkspace()
  const [browserDragOver, setBrowserDragOver] = useState(false)
  const [previewMaterial, setPreviewMaterial] = useState<ContextSourceMeta | null>(null)
  const [imageTipVisible, setImageTipVisible] = useState(false)

  const isGoal = !!w.replanGoalId || !!w.replanDraft
  const goal = w.replanGoalId
    ? w.data.goals.find((g) => g.id === w.replanGoalId && !g.is_deleted)
    : undefined
  const task = w.replanTaskId
    ? w.data.tasks.find((t) => t.id === w.replanTaskId && !t.is_deleted)
    : undefined

  const isDragging = browserDragOver || (w.dragHover && w.activeContextTarget.scope === 'planning')
  const aiReady = w.hasKey && w.data.settings.disclosure_accepted

  // 准备页客观上下文汇总
  const goalStages = goal ? w.data.stages.filter((s) => s.goal_id === goal.id && !s.is_deleted) : []
  const goalTasks = goal ? w.data.tasks.filter((t) => t.goal_id === goal.id && !t.is_deleted) : []
  const unexpandedStages = goalStages.filter(
    (st) => st.status === 'unexpanded' && !goalTasks.some((t) => t.stage_id === st.id),
  )
  const protectedStageCount = goalStages.length - unexpandedStages.length

  const taskSteps = task ? w.data.micro_steps.filter((s) => s.task_id === task.id && !s.is_deleted) : []
  const completedTaskSteps = taskSteps.filter((s) => s.status === 'completed')
  const remainingTaskSteps = taskSteps.filter((s) => s.status !== 'completed')
  const taskStepIds = new Set(
    task ? w.data.micro_steps.filter((s) => s.task_id === task.id).map((s) => s.id) : [],
  )
  const taskEffortSec = task
    ? w.data.step_sessions.reduce(
        (sum, s) => sum + (!s.deducted_for_distraction && taskStepIds.has(s.micro_step_id) ? s.duration_sec : 0),
        0,
      )
    : 0

  function handlePaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const items = Array.from(e.clipboardData?.items ?? [])
    const imgItem = items.find((item) => item.type.startsWith('image/'))
    if (imgItem) {
      const file = imgItem.getAsFile()
      if (file) {
        e.preventDefault()
        setImageTipVisible(true)
        void w.addContextImage(file)
        return
      }
    }
    const pasted = e.clipboardData?.getData('text') ?? ''
    if (pasted.length > 1200) {
      e.preventDefault()
      void w.addContextPaste(pasted)
    }
  }

  return (
    <>
      <motion.section
        key="replan-stage"
        initial={{ opacity: 0, y: 12, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 8, scale: 0.98 }}
        className={`glass-card stage-card-compact scroll-area relative flex flex-col gap-4 ${
          isDragging ? 'drag-active' : ''
        }`}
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
                <span className="text-[15px] font-semibold">松开手，加为本次重评参考资料</span>
                <span className="subtle-text">支持报错截图、文档、代码或文件夹</span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {w.replanDraft ? (
          <ReplanGoalReviewCard draft={w.replanDraft} />
        ) : w.replanTaskDraft ? (
          <ReplanTaskReviewCard draft={w.replanTaskDraft} />
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex flex-col gap-1">
                <span className="focus-meta-pill self-start">
                  {isGoal ? <Compass size={12.5} /> : <RefreshCw size={12} />}
                  {isGoal ? '长期目标 · 补充进展与路线重评' : '眼前的事 · 剩余步骤调整'}
                </span>
                <h2 className="m-0 pt-1 text-xl font-semibold tracking-tight">
                  {goal?.title ?? task?.title ?? '重新评估当前计划'}
                </h2>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="关闭重评"
                disabled={w.pending}
                onClick={w.cancel}
              >
                <X size={16} />
              </button>
            </div>

            {/* 当前状态客观摘要 */}
            <div className="replan-summary-box">
              {isGoal && goal ? (
                <>
                  <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                    {goal.horizon && <span className="goal-horizon-pill">{goal.horizon}</span>}
                    {formatBudgetLabel(goal.weekly_budget_min) && (
                      <span className="profile-summary-pill">
                        {formatBudgetLabel(goal.weekly_budget_min)}
                      </span>
                    )}
                    <span className="subtle-text">
                      已展开 {protectedStageCount} 个阶段（保留不动）· 待评估 {unexpandedStages.length} 个未展开阶段
                    </span>
                  </div>
                  {unexpandedStages.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {unexpandedStages.map((st) => (
                        <span key={st.id} className="memory-tag">
                          {st.timeframe ? `${st.timeframe} · ` : ''}
                          {st.title}
                        </span>
                      ))}
                    </div>
                  )}
                </>
              ) : task ? (
                <>
                  <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                    <span className="profile-summary-pill accent">
                      已完成 {completedTaskSteps.length} 步
                    </span>
                    <span className="profile-summary-pill">
                      已累计投入 {formatEffortMinutes(taskEffortSec)}
                    </span>
                    <span className="subtle-text">
                      待评估 {remainingTaskSteps.length} 个未完成步骤
                    </span>
                  </div>
                  {remainingTaskSteps.length > 0 && (
                    <div className="flex flex-col gap-1 pt-1">
                      {remainingTaskSteps.slice(0, 4).map((s) => (
                        <span key={s.id} className="subtle-text truncate">
                          · {s.title}（约 {s.est_minutes} 分）
                        </span>
                      ))}
                      {remainingTaskSteps.length > 4 && (
                        <span className="subtle-text">等共 {remainingTaskSteps.length} 步</span>
                      )}
                    </div>
                  )}
                </>
              ) : null}
            </div>

            {/* 近况补充输入 */}
            <div className="flex flex-col gap-1.5">
              <label htmlFor="replan-update-input" className="text-[13px] font-medium" style={{ color: 'var(--text-1)' }}>
                近况或变化说明（选填）
              </label>
              <textarea
                id="replan-update-input"
                autoFocus
                rows={3}
                disabled={w.loading || w.pending}
                className="field-textarea text-[14px]"
                placeholder={
                  isGoal
                    ? '比如“最近两周加班，每周只能抽出 3 小时”或“第 1 阶段已经比预期熟练了”…'
                    : '比如“做到一半遇到新的报错截图”或“今天只剩 20 分钟，想先收个尾”…（支持 Ctrl+V 粘贴截图）'
                }
                value={w.replanUpdate}
                onPaste={handlePaste}
                onChange={(e) => w.setReplanUpdate(e.target.value)}
              />
            </div>

            {/* 挂载新截图/文档 + 资料库联动 */}
            <ContextMaterialsBar
              sources={w.planningSources}
              disabled={w.loading || w.pending}
              compact
              imageTipVisible={imageTipVisible}
              onImageAdded={() => setImageTipVisible(true)}
              onDismissImageTip={() => setImageTipVisible(false)}
              onPreview={setPreviewMaterial}
            />

            {w.loading && (
              <div role="status" className="refine-status-bar">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="guard-dot watching flex-shrink-0" />
                  <span className="muted-text truncate">
                    {w.activity?.message || '正在结合你的实际进度与手头资料重新评估…'}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm flex-shrink-0"
                  onClick={w.cancel}
                >
                  取消
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              {!aiReady ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => w.setSettingsOpen(true)}
                >
                  <SlidersHorizontal size={13} />
                  {w.hasKey ? '开启 AI 联网后即可重新评估' : '填写 API Key 后即可重新评估'}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={w.loading || w.pending}
                  onClick={w.cancel}
                >
                  先不调整
                </button>
              )}

              <button
                type="button"
                className="btn btn-primary"
                disabled={w.loading || w.pending || (!goal && !task)}
                onClick={() => {
                  if (!aiReady) {
                    w.setSettingsOpen(true)
                    return
                  }
                  void w.submitReplan()
                }}
              >
                <Sparkles size={14} />
                {w.loading ? '正在重新评估…' : '请 AI 重新评估'}
              </button>
            </div>
          </div>
        )}
      </motion.section>

      <MaterialPreviewModal
        source={previewMaterial}
        onClose={() => setPreviewMaterial(null)}
      />
    </>
  )
}
