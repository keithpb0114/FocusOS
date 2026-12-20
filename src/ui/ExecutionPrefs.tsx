import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  Sparkles,
  Plus,
  Minus,
  X,
  Trash2,
  Pencil,
  Check,
  UserRound,
  Sun,
  HeartHandshake,
  RefreshCw,
  ArrowRight,
  Clock,
} from 'lucide-react'
import {
  resolveStepBounds,
  type AiMemoryEntry,
  type CoachTone,
  type MemoryScope,
  type ProfileConsolidationProposal,
  type ProfilePatch,
  type StepPreset,
  type UserProfile,
} from '../domain/entities'
import { hasSensitiveCredential } from '../domain/memoryPrivacy'
import { useWorkspace } from '../orchestrator/useFocusStore'

export const ROLE_STAGE_PRESETS = [
  '在校学生',
  '职场上班',
  '自由 / 独立工作',
  '备考冲刺',
  '居家安排',
] as const

export const PEAK_PERIOD_OPTIONS = ['清晨', '上午', '下午', '傍晚', '深夜'] as const

export const COMMON_BLOCKER_OPTIONS = [
  '开头不知道怎么动',
  '事情太大怕做不完',
  '容易被手机或网页带偏',
  '总想一次做到完美',
  '容易累或提不起劲',
] as const

export const MAX_COMMON_BLOCKERS = 6

export const COACH_TONE_OPTIONS: {
  value: CoachTone
  label: string
  desc: string
}[] = [
  { value: 'warm', label: '温和鼓励', desc: '轻声陪跑、适度肯定' },
  { value: 'direct', label: '直接给重点', desc: '言简意赅、直切行动' },
  { value: 'ultra_gentle', label: '极细拆解', desc: '把第一步放得特别轻' },
]

const STEP_PRESET_OPTIONS: {
  value: StepPreset
  label: string
  range: string
  hint: string
}[] = [
  { value: 'light', label: '轻松小步', range: '5–15 分钟', hint: '低阻力快起步' },
  { value: 'pomodoro', label: '番茄专注', range: '15–30 分钟', hint: '均衡推进节奏' },
  { value: 'deep', label: '深度沉浸', range: '30–50 分钟', hint: '适合整块攻克' },
  { value: 'custom', label: '自定义', range: '2–60 分钟', hint: '自定舒适区间' },
]

const MEMORY_SCOPE_LABEL: Record<MemoryScope, string> = {
  goal: '长期目标',
  reflection: '思绪整理',
  coping: '破局方法',
}

function toneLabel(tone?: CoachTone) {
  return COACH_TONE_OPTIONS.find((t) => t.value === tone)?.label ?? '温和鼓励'
}

function formatConsolidatedAge(ts?: number | null) {
  if (!ts) return '尚未整理'
  const diffMs = Math.max(0, Date.now() - ts)
  const diffDays = Math.floor(diffMs / 86400_000)
  if (diffDays === 0) return '今天'
  if (diffDays === 1) return '昨天'
  return `${diffDays} 天前`
}

interface ProfileDiffRow {
  key: keyof ProfilePatch
  label: string
  before: string
  after: string
}

function buildProfileDiffRows(profile: UserProfile, patch?: ProfilePatch): ProfileDiffRow[] {
  if (!patch) return []
  const rows: ProfileDiffRow[] = []
  if (patch.role_stage !== undefined) {
    rows.push({
      key: 'role_stage',
      label: '当前阶段',
      before: profile.role_stage.trim() || '未填写',
      after: patch.role_stage.trim() || '清空',
    })
  }
  if (patch.peak_periods !== undefined) {
    rows.push({
      key: 'peak_periods',
      label: '精力最佳时段',
      before: profile.peak_periods.length > 0 ? profile.peak_periods.join('、') : '未填写',
      after: patch.peak_periods.length > 0 ? patch.peak_periods.join('、') : '清空',
    })
  }
  if (patch.common_blockers !== undefined) {
    rows.push({
      key: 'common_blockers',
      label: '常见卡点',
      before: profile.common_blockers.length > 0 ? profile.common_blockers.join('、') : '未填写',
      after: patch.common_blockers.length > 0 ? patch.common_blockers.join('、') : '清空',
    })
  }
  if (patch.current_focus_note !== undefined) {
    rows.push({
      key: 'current_focus_note',
      label: '近期重点',
      before: profile.current_focus_note.trim() || '未填写',
      after: patch.current_focus_note.trim() || '清空',
    })
  }
  if (patch.coach_tone !== undefined) {
    rows.push({
      key: 'coach_tone',
      label: '陪伴风格',
      before: toneLabel(profile.coach_tone),
      after: toneLabel(patch.coach_tone),
    })
  }
  return rows
}

function summarizePatchChips(patch: ProfilePatch): string[] {
  const chips: string[] = []
  if (patch.role_stage !== undefined && patch.role_stage.trim()) {
    chips.push(`阶段：${patch.role_stage.trim()}`)
  }
  if (patch.peak_periods && patch.peak_periods.length > 0) {
    chips.push(`黄金时段：${patch.peak_periods.join('、')}`)
  }
  if (patch.common_blockers && patch.common_blockers.length > 0) {
    const firstTwo = patch.common_blockers.slice(0, 2).join('、')
    const more = patch.common_blockers.length > 2 ? ` 等 ${patch.common_blockers.length} 项` : ''
    chips.push(`常见卡点：${firstTwo}${more}`)
  }
  if (patch.current_focus_note !== undefined && patch.current_focus_note.trim()) {
    const note = patch.current_focus_note.trim()
    chips.push(`近期重点：${note.length > 26 ? `${note.slice(0, 26)}…` : note}`)
  }
  if (patch.coach_tone !== undefined) {
    chips.push(`陪伴风格：${toneLabel(patch.coach_tone)}`)
  }
  return chips
}

export interface ProfileDraft {
  role_stage: string
  peak_periods: string[]
  common_blockers: string[]
  current_focus_note: string
  coach_tone: CoachTone
}

export function profileToDraft(profile: UserProfile): ProfileDraft {
  return {
    role_stage: profile.role_stage ?? '',
    peak_periods: [...(profile.peak_periods ?? [])],
    common_blockers: [...(profile.common_blockers ?? [])],
    current_focus_note: profile.current_focus_note ?? '',
    coach_tone: profile.coach_tone ?? 'warm',
  }
}

export function ProfileEditorFields({
  draft,
  onChange,
  disabled = false,
  compact = false,
}: {
  draft: ProfileDraft
  onChange: (next: ProfileDraft) => void
  disabled?: boolean
  compact?: boolean
}) {
  const [customBlocker, setCustomBlocker] = useState('')
  const [blockerWarn, setBlockerWarn] = useState('')

  const presetSet = useMemo(() => new Set<string>(COMMON_BLOCKER_OPTIONS), [])
  const customBlockers = draft.common_blockers.filter((b) => !presetSet.has(b))
  const blockersFull = draft.common_blockers.length >= MAX_COMMON_BLOCKERS

  function toggleList(list: string[], item: string, limit: number) {
    if (list.includes(item)) return list.filter((x) => x !== item)
    if (list.length >= limit) return list
    return [...list, item]
  }

  function addCustomBlocker() {
    const trimmed = customBlocker.trim().slice(0, 24)
    if (!trimmed) return
    if (hasSensitiveCredential(trimmed)) {
      setBlockerWarn('这里不能填入密钥或密码等敏感信息')
      return
    }
    if (draft.common_blockers.some((item) => item.trim() === trimmed)) {
      setCustomBlocker('')
      setBlockerWarn('')
      return
    }
    if (blockersFull) {
      setBlockerWarn(`最多选 ${MAX_COMMON_BLOCKERS} 项，点上方标签可先取消一项`)
      return
    }
    onChange({
      ...draft,
      common_blockers: [...draft.common_blockers, trimmed],
    })
    setCustomBlocker('')
    setBlockerWarn('')
  }

  return (
    <div className={`flex flex-col ${compact ? 'gap-3' : 'gap-3.5'}`}>
      {/* 1. 角色 / 阶段 */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="profile-field-label">你现在所处的阶段</span>
          <span className="subtle-text">点选或手填</span>
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="所处阶段快捷选项">
          {ROLE_STAGE_PRESETS.map((preset) => {
            const active = draft.role_stage.trim() === preset
            return (
              <button
                key={preset}
                type="button"
                className="profile-chip"
                aria-pressed={active}
                disabled={disabled}
                onClick={() =>
                  onChange({
                    ...draft,
                    role_stage: active ? '' : preset,
                  })
                }
              >
                {active && <Check size={11} className="flex-shrink-0" />}
                <span>{preset}</span>
              </button>
            )
          })}
        </div>
        <input
          type="text"
          maxLength={40}
          disabled={disabled}
          aria-label="自定义当前阶段"
          className="field-input profile-input-compact"
          placeholder="也可以自己写，比如“大四写论文”或“产品经理”（选填，最多 40 字）"
          value={draft.role_stage}
          onChange={(e) => onChange({ ...draft, role_stage: e.target.value })}
        />
      </div>

      {/* 2. 精力最佳时段 */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="profile-field-label">精力通常最好的时段</span>
          <span className="subtle-text">可多选</span>
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="精力最佳时段">
          {PEAK_PERIOD_OPTIONS.map((period) => {
            const active = draft.peak_periods.includes(period)
            return (
              <button
                key={period}
                type="button"
                className="profile-chip"
                aria-pressed={active}
                disabled={disabled}
                onClick={() =>
                  onChange({
                    ...draft,
                    peak_periods: toggleList(draft.peak_periods, period, 5),
                  })
                }
              >
                {active && <Check size={11} className="flex-shrink-0" />}
                <span>{period}</span>
              </button>
            )
          })}
        </div>
      </div>

      {/* 3. 常见卡点（预设 + 自定义，上限 6 项） */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="profile-field-label">平时最容易卡在哪</span>
          <span className="subtle-text tabular-nums">
            已选 {draft.common_blockers.length}/{MAX_COMMON_BLOCKERS}
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="常见卡点">
          {COMMON_BLOCKER_OPTIONS.map((blocker) => {
            const active = draft.common_blockers.includes(blocker)
            return (
              <button
                key={blocker}
                type="button"
                className="profile-chip"
                aria-pressed={active}
                disabled={disabled || (!active && blockersFull)}
                onClick={() => {
                  setBlockerWarn('')
                  onChange({
                    ...draft,
                    common_blockers: toggleList(draft.common_blockers, blocker, MAX_COMMON_BLOCKERS),
                  })
                }}
              >
                {active && <Check size={11} className="flex-shrink-0" />}
                <span>{blocker}</span>
              </button>
            )
          })}
          {customBlockers.map((blocker) => (
            <button
              key={`custom:${blocker}`}
              type="button"
              className="profile-chip"
              aria-pressed={true}
              disabled={disabled}
              title="点击移除这一项"
              onClick={() => {
                setBlockerWarn('')
                onChange({
                  ...draft,
                  common_blockers: draft.common_blockers.filter((x) => x !== blocker),
                })
              }}
            >
              <span>{blocker}</span>
              <X size={11} className="flex-shrink-0 opacity-75" />
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 pt-0.5">
          <input
            type="text"
            maxLength={24}
            disabled={disabled || blockersFull}
            aria-label="自定义常见卡点"
            className="field-input profile-input-compact flex-1"
            placeholder={
              blockersFull
                ? `已满 ${MAX_COMMON_BLOCKERS} 项，点上方标签可取消`
                : '也可以自己写，回车加入（最多 6 项）'
            }
            value={customBlocker}
            onChange={(e) => {
              setCustomBlocker(e.target.value)
              if (blockerWarn) setBlockerWarn('')
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                e.preventDefault()
                addCustomBlocker()
              }
            }}
          />
          <button
            type="button"
            className="btn btn-glass btn-sm flex-shrink-0"
            disabled={disabled || blockersFull || !customBlocker.trim()}
            onClick={addCustomBlocker}
          >
            <Plus size={12} />
            添加
          </button>
        </div>
        {blockerWarn && (
          <span className="text-[11.5px]" style={{ color: 'var(--danger-text)' }}>
            {blockerWarn}
          </span>
        )}
      </div>

      {/* 4. 近期重点一句话 */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="profile-field-label">近期重点一句话</span>
          <span className="subtle-text">选填</span>
        </div>
        <textarea
          rows={2}
          maxLength={160}
          disabled={disabled}
          aria-label="近期重点一句话"
          className="field-textarea profile-note-textarea"
          placeholder="比如“准备下个月的毕业答辩，同时保持每天半小时运动”（最多 160 字）"
          value={draft.current_focus_note}
          onChange={(e) => onChange({ ...draft, current_focus_note: e.target.value })}
        />
      </div>

      {/* 5. 偏好的陪伴风格 */}
      <div className="flex flex-col gap-1.5">
        <span className="profile-field-label">偏好的陪伴风格</span>
        <div className="profile-tone-grid" role="radiogroup" aria-label="偏好的陪伴风格">
          {COACH_TONE_OPTIONS.map((opt) => {
            const active = draft.coach_tone === opt.value
            return (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={disabled}
                className={`profile-tone-card ${active ? 'active' : ''}`}
                onClick={() => onChange({ ...draft, coach_tone: opt.value })}
              >
                <span className="text-[12.5px] font-semibold" style={{ color: 'var(--text-1)' }}>
                  {opt.label}
                </span>
                <span className="text-[11px] leading-snug" style={{ color: 'var(--text-3)' }}>
                  {opt.desc}
                </span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}

type DialogueProfileOrigin = { kind: 'planning' } | { kind: 'thought'; threadId: string }

type DialogueProfileHintLike = {
  reason: string
  patch: ProfilePatch
  origin?: DialogueProfileOrigin
}

/* ============================================================================
   对话顺手画像提议条（规划回复 / 确认卡 / 聊天室底部共用，轻量不抢主操作）
   ============================================================================ */
export function ProfileSuggestionBar({
  compact = false,
  scope,
}: {
  compact?: boolean
  scope?: { kind: 'planning' } | { kind: 'thought'; threadId: string | null }
}) {
  const { dialogueProfileHint, applyProfileSuggestion, dismissProfileSuggestion } = useWorkspace()
  const [applying, setApplying] = useState(false)

  const rawHint = dialogueProfileHint as DialogueProfileHintLike | null
  const hint = (() => {
    if (!rawHint) return null
    if (!scope || !rawHint.origin) return rawHint
    if (scope.kind === 'planning') {
      return rawHint.origin.kind === 'planning' ? rawHint : null
    }
    return rawHint.origin.kind === 'thought' && rawHint.origin.threadId === scope.threadId
      ? rawHint
      : null
  })()

  const chips = useMemo(() => (hint ? summarizePatchChips(hint.patch) : []), [hint])

  async function handleApply() {
    if (!hint || applying) return
    setApplying(true)
    try {
      await applyProfileSuggestion()
    } finally {
      setApplying(false)
    }
  }

  return (
    <AnimatePresence initial={false}>
      {hint && (
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 4 }}
          transition={{ duration: 0.16 }}
          className={`profile-hint-bar ${compact ? 'is-compact' : ''}`}
        >
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <span className="profile-hint-icon">
              <Sparkles size={13} />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span className="text-[12.5px] font-semibold" style={{ color: 'var(--text-1)' }}>
                  顺便更新我的画像？
                </span>
                {hint.reason && (
                  <span className="text-[12px] leading-snug" style={{ color: 'var(--text-2)' }}>
                    {hint.reason}
                  </span>
                )}
              </div>
              {chips.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {chips.map((chip) => (
                    <span key={chip} className="profile-hint-chip">
                      {chip}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-shrink-0 items-center gap-1">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={applying}
              onClick={() => void handleApply()}
            >
              <Check size={12} />
              {applying ? '更新中…' : '更新'}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={applying}
              onClick={() => dismissProfileSuggestion()}
            >
              忽略
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/* ============================================================================
   待审「画像与记忆整理建议」旧 vs 新对比预览卡
   ============================================================================ */
function ConsolidationReviewCard({
  proposal,
  profile,
  memories,
  blockedByEdit = false,
  onApply,
  onDismiss,
}: {
  proposal: ProfileConsolidationProposal
  profile: UserProfile
  memories: AiMemoryEntry[]
  blockedByEdit?: boolean
  onApply: (selection: {
    applyProfile: boolean
    applyMemories: boolean
    keepMemoryIds?: string[]
  }) => Promise<void>
  onDismiss: () => Promise<void>
}) {
  const diffRows = useMemo(
    () => buildProfileDiffRows(profile, proposal.profile_patch),
    [profile, proposal.profile_patch],
  )
  const removeCandidates = useMemo(() => {
    const ids = new Set(proposal.memory_ops?.remove_ids ?? [])
    return memories.filter((m) => ids.has(m.id))
  }, [memories, proposal.memory_ops])
  const upsertItems = proposal.memory_ops?.upsert ?? []

  const hasProfilePatch = diffRows.length > 0
  const hasMemoryOps = removeCandidates.length > 0 || upsertItems.length > 0

  const [applyProfile, setApplyProfile] = useState(hasProfilePatch)
  const [applyMemories, setApplyMemories] = useState(hasMemoryOps)
  const [keepIds, setKeepIds] = useState<string[]>([])
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    setApplyProfile(hasProfilePatch)
    setApplyMemories(hasMemoryOps)
    setKeepIds([])
    setSubmitting(false)
  }, [proposal.id, hasProfilePatch, hasMemoryOps])

  const willApplyAnything = (hasProfilePatch && applyProfile) || (hasMemoryOps && applyMemories)

  function toggleKeep(id: string) {
    setKeepIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  async function handleConfirm() {
    if (submitting || blockedByEdit || !willApplyAnything) return
    setSubmitting(true)
    try {
      await onApply({
        applyProfile: hasProfilePatch && applyProfile,
        applyMemories: hasMemoryOps && applyMemories,
        keepMemoryIds: keepIds,
      })
    } finally {
      setSubmitting(false)
    }
  }

  async function handleDismiss() {
    if (submitting || blockedByEdit) return
    setSubmitting(true)
    try {
      await onDismiss()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      className="consolidation-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Sparkles size={14} style={{ color: 'var(--accent-solid)' }} />
          <span className="text-[13px] font-semibold" style={{ color: 'var(--text-1)' }}>
            画像与记忆整理建议
          </span>
        </div>
        <span className="consolidation-source-pill">
          {proposal.source === 'weekly_auto' ? '每 7 天自动整理' : '本次整理'}
        </span>
      </div>

      {proposal.summary && (
        <p className="m-0 text-[12.5px] leading-relaxed" style={{ color: 'var(--text-2)' }}>
          {proposal.summary}
        </p>
      )}

      {/* 1. 画像旧 vs 新对照 */}
      {hasProfilePatch && (
        <div className="consolidation-block">
          <label className="consolidation-check-head">
            <input
              type="checkbox"
              checked={applyProfile}
              disabled={submitting || blockedByEdit}
              onChange={(e) => setApplyProfile(e.target.checked)}
              style={{ accentColor: 'var(--accent-solid)' }}
            />
            <span>应用画像更新（{diffRows.length} 项）</span>
          </label>

          <div className={`flex flex-col gap-1.5 ${applyProfile ? '' : 'opacity-50'}`}>
            {diffRows.map((row) => (
              <div key={row.key} className="consolidation-diff-row">
                <span className="consolidation-diff-label">{row.label}</span>
                <div className="consolidation-diff-values">
                  <span className="consolidation-diff-before">{row.before}</span>
                  <ArrowRight size={11} className="flex-shrink-0 opacity-60" />
                  <span className="consolidation-diff-after">{row.after}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 2. 记忆合并与精简对照 */}
      {hasMemoryOps && (
        <div className="consolidation-block">
          <label className="consolidation-check-head">
            <input
              type="checkbox"
              checked={applyMemories}
              disabled={submitting || blockedByEdit}
              onChange={(e) => setApplyMemories(e.target.checked)}
              style={{ accentColor: 'var(--accent-solid)' }}
            />
            <span>
              应用记忆整理
              {removeCandidates.length > 0 && `（合并/精简 ${removeCandidates.length} 条`}
              {upsertItems.length > 0 &&
                `${removeCandidates.length > 0 ? '，' : '（'}提炼 ${upsertItems.length} 条新经验`}
              {(removeCandidates.length > 0 || upsertItems.length > 0) && '）'}
            </span>
          </label>

          <div className={`flex flex-col gap-2 ${applyMemories ? '' : 'opacity-50'}`}>
            {removeCandidates.length > 0 && (
              <div className="flex flex-col gap-1">
                <span className="subtle-text">待合并或过时的旧经验（可勾选保留不删）</span>
                {removeCandidates.map((m) => {
                  const kept = keepIds.includes(m.id)
                  return (
                    <div key={m.id} className={`consolidation-mem-old ${kept ? 'is-kept' : ''}`}>
                      <div className="min-w-0 flex-1">
                        <div className={`text-[12.5px] font-medium break-words ${kept ? '' : 'line-through opacity-75'}`}>
                          {m.topic}
                        </div>
                        <div className="subtle-text truncate">{m.effective_strategy}</div>
                      </div>
                      <label className="consolidation-keep-toggle">
                        <input
                          type="checkbox"
                          checked={kept}
                          disabled={submitting || blockedByEdit || !applyMemories}
                          onChange={() => toggleKeep(m.id)}
                          style={{ accentColor: 'var(--accent-solid)' }}
                        />
                        <span>保留不删</span>
                      </label>
                    </div>
                  )
                })}
              </div>
            )}

            {upsertItems.length > 0 && (
              <div className="flex flex-col gap-1">
                <span className="subtle-text">整理后的新经验预览</span>
                {upsertItems.map((note, idx) => (
                  <div key={`${note.topic}-${idx}`} className="consolidation-mem-new">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[12.5px] font-semibold" style={{ color: 'var(--text-1)' }}>
                        {note.topic}
                      </span>
                      <span className="memory-tag">{MEMORY_SCOPE_LABEL[note.scope]}</span>
                    </div>
                    <div className="text-[12px] leading-relaxed" style={{ color: 'var(--text-2)' }}>
                      <span className="subtle-text mr-1">阻力</span>
                      {note.difficulty}
                    </div>
                    <div className="text-[12px] leading-relaxed" style={{ color: 'var(--text-1)' }}>
                      <span className="subtle-text mr-1">解法</span>
                      {note.effective_strategy}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {blockedByEdit && (
        <span className="subtle-text" style={{ color: 'var(--warm-text)' }}>
          请先保存或取消正在编辑的画像，再处理整理建议
        </span>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={submitting || blockedByEdit}
          onClick={() => void handleDismiss()}
        >
          暂不修改
        </button>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={submitting || blockedByEdit || !willApplyAnything}
          onClick={() => void handleConfirm()}
        >
          <Check size={13} />
          {submitting ? '正在应用…' : '确认应用'}
        </button>
      </div>
    </motion.div>
  )
}

/* ============================================================================
   单条记忆卡片（含原地删前二次确认）
   ============================================================================ */
function MemoryItemCard({
  memory,
  subtitle,
  onSave,
  onDelete,
}: {
  memory: AiMemoryEntry
  subtitle?: string
  onSave: (entry: AiMemoryEntry) => Promise<void>
  onDelete: (id: string) => Promise<void>
}) {
  const [editing, setEditing] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [topic, setTopic] = useState(memory.topic)
  const [difficulty, setDifficulty] = useState(memory.difficulty)
  const [strategy, setStrategy] = useState(memory.effective_strategy)
  const [saving, setSaving] = useState(false)

  function startEdit() {
    setConfirmDelete(false)
    setTopic(memory.topic)
    setDifficulty(memory.difficulty)
    setStrategy(memory.effective_strategy)
    setEditing(true)
  }

  async function commit() {
    const t = topic.trim()
    const d = difficulty.trim()
    const s = strategy.trim()
    if (!t || !d || !s || saving) return
    setSaving(true)
    try {
      await onSave({ ...memory, topic: t, difficulty: d, effective_strategy: s })
      setEditing(false)
    } finally {
      setSaving(false)
    }
  }

  async function commitDelete() {
    if (deleting) return
    setDeleting(true)
    try {
      await onDelete(memory.id)
    } finally {
      setDeleting(false)
    }
  }

  if (editing) {
    return (
      <form
        className="memory-card editing"
        onSubmit={(e) => {
          e.preventDefault()
          void commit()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setEditing(false)
        }}
      >
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1">
            <span className="subtle-text">主题（最多 40 字）</span>
            <input
              autoFocus
              maxLength={40}
              className="field-input text-[13px]"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="subtle-text">常见阻力（最多 80 字）</span>
            <input
              maxLength={80}
              className="field-input text-[13px]"
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="subtle-text">有效方法（最多 100 字）</span>
            <textarea
              rows={2}
              maxLength={100}
              className="field-textarea text-[13px]"
              style={{ minHeight: 58 }}
              value={strategy}
              onChange={(e) => setStrategy(e.target.value)}
            />
          </label>
          <div className="flex items-center justify-end gap-1.5 pt-0.5">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={saving}
              onClick={() => setEditing(false)}
            >
              取消
            </button>
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={saving || !topic.trim() || !difficulty.trim() || !strategy.trim()}
            >
              <Check size={13} />
              保存
            </button>
          </div>
        </div>
      </form>
    )
  }

  return (
    <div className={`memory-card ${confirmDelete ? 'confirming-delete' : ''}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <span className="text-[13.5px] font-medium leading-snug break-words" style={{ color: 'var(--text-1)' }}>
            {memory.topic}
          </span>
          {subtitle && <span className="memory-tag">{subtitle}</span>}
          <span className="memory-badge">生效 {memory.use_count} 次</span>
        </div>

        {confirmDelete ? (
          <div className="flex flex-shrink-0 items-center gap-1">
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={deleting}
              onClick={() => void commitDelete()}
            >
              {deleting ? '删除中…' : '确认删除'}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={deleting}
              onClick={() => setConfirmDelete(false)}
            >
              取消
            </button>
          </div>
        ) : (
          <div className="flex flex-shrink-0 items-center gap-0.5">
            <button
              type="button"
              className="icon-btn"
              style={{ width: 26, height: 26 }}
              aria-label={'编辑记忆：' + memory.topic}
              title="编辑"
              onClick={startEdit}
            >
              <Pencil size={12} />
            </button>
            <button
              type="button"
              className="icon-btn danger"
              style={{ width: 26, height: 26 }}
              aria-label={'删除记忆：' + memory.topic}
              title="删除"
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 size={12} />
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-1 text-[12.5px] leading-relaxed">
        <p className="m-0 break-words" style={{ color: 'var(--text-2)' }}>
          <span className="subtle-text mr-1.5">阻力</span>
          {memory.difficulty}
        </p>
        <p className="m-0 break-words" style={{ color: 'var(--text-1)' }}>
          <span className="subtle-text mr-1.5">解法</span>
          {memory.effective_strategy}
        </p>
      </div>
    </div>
  )
}

/* ============================================================================
   主导出：执行偏好 + 统一「我的画像与记忆」
   ============================================================================ */
export function ExecutionPrefs() {
  const {
    data: {
      execution_preferences: p,
      ai_memories: memories,
      goals,
      user_profile: profile,
    },
    consolidating,
    consolidationNotice,
    savePreferences,
    saveUserProfile,
    consolidateProfileAndMemories,
    applyConsolidation,
    dismissConsolidation,
    upsertMemory,
    deleteMemory,
    clearMemories,
  } = useWorkspace()

  const bounds = resolveStepBounds(p)

  // 自定义区间输入框本地字符串态，避免退格时跳变
  const [minText, setMinText] = useState(String(bounds.suggestedMin))
  const [maxText, setMaxText] = useState(String(bounds.suggestedMax))

  // 个人画像编辑态与整理提案应用互斥态
  const [editingProfile, setEditingProfile] = useState(false)
  const [applyingConsolidation, setApplyingConsolidation] = useState(false)
  const [profileDraft, setProfileDraft] = useState<ProfileDraft>(() => profileToDraft(profile))
  const [savingProfile, setSavingProfile] = useState(false)
  const [confirmClearProfile, setConfirmClearProfile] = useState(false)
  const [migratingHabits, setMigratingHabits] = useState(false)
  const [habitMigrateNotice, setHabitMigrateNotice] = useState('')

  // 清空全部记忆二次确认
  const [confirmClearMem, setConfirmClearMem] = useState(false)

  useEffect(() => {
    setMinText(String(bounds.suggestedMin))
    setMaxText(String(bounds.suggestedMax))
  }, [bounds.preset, bounds.suggestedMin, bounds.suggestedMax])

  useEffect(() => {
    if (!editingProfile) setProfileDraft(profileToDraft(profile))
  }, [profile, editingProfile])

  useEffect(() => {
    if (p.habits.length === 0) setHabitMigrateNotice('')
  }, [p.habits.length])

  const activeResistance = Object.entries(p.resistance).filter(([, n]) => n > 0)
  const hasCustomPrefs = bounds.preset !== 'pomodoro' || activeResistance.length > 0

  const hasProfileContent =
    !!profile.role_stage.trim() ||
    profile.peak_periods.length > 0 ||
    profile.common_blockers.length > 0 ||
    !!profile.current_focus_note.trim() ||
    profile.completed_at !== null

  const toneMeta =
    COACH_TONE_OPTIONS.find((t) => t.value === profile.coach_tone) ?? COACH_TONE_OPTIONS[0]

  const sortedMemories = [...memories].sort((a, b) => b.use_count - a.use_count || b.updated_at - a.updated_at)
  const goalMemories = sortedMemories.filter((m) => m.scope === 'goal')
  const generalMemories = sortedMemories.filter((m) => m.scope !== 'goal')
  const goalTitles = new Map(goals.filter((g) => !g.is_deleted).map((g) => [g.id, g.title]))

  const autoWeeklyEnabled = profile.auto_consolidate_weekly !== false
  const pendingProposal = profile.pending_consolidation ?? null

  function selectPreset(preset: StepPreset) {
    if (preset === 'custom') {
      const nextMin = bounds.preset === 'custom' ? bounds.suggestedMin : bounds.suggestedMin
      const nextMax = bounds.preset === 'custom' ? bounds.suggestedMax : bounds.suggestedMax
      void savePreferences({
        step_preset: 'custom',
        step_min_min: nextMin,
        step_max_min: nextMax,
      })
      return
    }
    void savePreferences({ step_preset: preset })
  }

  function commitCustomBounds(changed: 'min' | 'max', rawMin = minText, rawMax = maxText) {
    const clampVal = (v: number, fallback: number) =>
      Number.isFinite(v) ? Math.min(60, Math.max(2, Math.round(v))) : fallback
    let nextMin = clampVal(Number(rawMin), bounds.suggestedMin)
    let nextMax = clampVal(Number(rawMax), bounds.suggestedMax)
    if (nextMin > nextMax) {
      if (changed === 'min') nextMax = nextMin
      else nextMin = nextMax
    }
    setMinText(String(nextMin))
    setMaxText(String(nextMax))
    void savePreferences({
      step_preset: 'custom',
      step_min_min: nextMin,
      step_max_min: nextMax,
    })
  }

  function updateResistance(key: string, count: number) {
    const clamped = Math.max(0, Math.min(999, Math.trunc(count)))
    const next = { ...p.resistance }
    if (clamped === 0) delete next[key]
    else next[key] = clamped
    void savePreferences({ resistance: next })
  }

  async function handleSaveProfile() {
    if (savingProfile) return
    setSavingProfile(true)
    try {
      await saveUserProfile({
        role_stage: profileDraft.role_stage.trim().slice(0, 40),
        peak_periods: profileDraft.peak_periods.slice(0, 5),
        common_blockers: profileDraft.common_blockers.slice(0, MAX_COMMON_BLOCKERS),
        current_focus_note: profileDraft.current_focus_note.trim().slice(0, 160),
        coach_tone: profileDraft.coach_tone,
        completed_at: profile.completed_at ?? Date.now(),
      })
      if (!useWorkspace.getState().error) {
        setEditingProfile(false)
      }
    } finally {
      setSavingProfile(false)
    }
  }

  async function handleClearProfile() {
    if (savingProfile) return
    setSavingProfile(true)
    try {
      await saveUserProfile({
        role_stage: '',
        peak_periods: [],
        common_blockers: [],
        current_focus_note: '',
        coach_tone: 'warm',
        completed_at: null,
      })
      setConfirmClearProfile(false)
      setEditingProfile(false)
    } finally {
      setSavingProfile(false)
    }
  }

  async function handleMergeLegacyHabits() {
    if (migratingHabits || editingProfile || p.habits.length === 0) return
    setMigratingHabits(true)
    setHabitMigrateNotice('')
    try {
      let nextNote = profile.current_focus_note.trim()
      let mergedCount = 0
      const remaining: string[] = []

      for (const rawHabit of p.habits) {
        const trimmed = rawHabit.trim()
        if (!trimmed) continue
        const candidate = nextNote ? `${nextNote}；${trimmed}` : trimmed
        if (candidate.length <= 160) {
          nextNote = candidate
          mergedCount++
        } else {
          remaining.push(rawHabit)
        }
      }

      if (mergedCount === 0) {
        if (remaining.length > 0) {
          setHabitMigrateNotice('近期重点字数已接近上限，请先精简后再并入')
        } else {
          await savePreferences({ habits: [] })
        }
        return
      }

      await saveUserProfile({
        current_focus_note: nextNote,
        completed_at: profile.completed_at ?? Date.now(),
      })
      if (!useWorkspace.getState().error) {
        await savePreferences({ habits: remaining })
        if (remaining.length > 0) {
          setHabitMigrateNotice(
            `已并入 ${mergedCount} 条；其余 ${remaining.length} 条因近期重点字数已接近上限而保留，精简后可继续并入`,
          )
        }
      }
    } finally {
      setMigratingHabits(false)
    }
  }

  async function handleClearLegacyHabits() {
    if (migratingHabits) return
    setMigratingHabits(true)
    setHabitMigrateNotice('')
    try {
      await savePreferences({ habits: [] })
    } finally {
      setMigratingHabits(false)
    }
  }

  async function handleApplyConsolidation(selection: {
    applyProfile: boolean
    applyMemories: boolean
    keepMemoryIds?: string[]
  }) {
    if (editingProfile || applyingConsolidation) return
    setApplyingConsolidation(true)
    try {
      await applyConsolidation(selection)
      setProfileDraft(profileToDraft(useWorkspace.getState().data.user_profile))
    } finally {
      setApplyingConsolidation(false)
    }
  }

  async function handleDismissConsolidation() {
    if (editingProfile || applyingConsolidation) return
    setApplyingConsolidation(true)
    try {
      await dismissConsolidation()
      setProfileDraft(profileToDraft(useWorkspace.getState().data.user_profile))
    } finally {
      setApplyingConsolidation(false)
    }
  }

  return (
    <>
      {/* 1. 执行偏好：3 档节奏预设 + 自定义区间 + 精简卡点记录 */}
      <div className="drawer-section">
        <div className="flex items-center justify-between gap-2">
          <h3 className="drawer-section-title">
            <Clock size={15} />
            执行偏好
          </h3>
          {hasCustomPrefs && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() =>
                void savePreferences({
                  step_preset: 'pomodoro',
                  step_mode: 'standard',
                  step_min_min: undefined,
                  step_max_min: undefined,
                  resistance: {},
                })
              }
              title="恢复默认节奏并清空卡点记录"
            >
              <Trash2 size={13} />
              重置
            </button>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="muted-text">单步专注节奏</span>
            <span className="subtle-text">
              AI 拆解步骤时会按此节奏控时
            </span>
          </div>

          <div className="step-preset-grid" role="radiogroup" aria-label="单步专注节奏">
            {STEP_PRESET_OPTIONS.map((opt) => {
              const active = bounds.preset === opt.value
              const rangeLabel =
                opt.value === 'custom' && active
                  ? `${bounds.suggestedMin}–${bounds.suggestedMax} 分钟`
                  : opt.range
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`step-preset-card ${active ? 'active' : ''}`}
                  onClick={() => selectPreset(opt.value)}
                >
                  <div className="flex w-full items-center justify-between gap-1.5">
                    <span className="text-[13px] font-semibold" style={{ color: 'var(--text-1)' }}>
                      {opt.label}
                    </span>
                    <span className="step-preset-range">{rangeLabel}</span>
                  </div>
                  <span className="text-[11.5px] leading-snug" style={{ color: 'var(--text-3)' }}>
                    {opt.hint}
                  </span>
                </button>
              )
            })}
          </div>

          <AnimatePresence initial={false}>
            {bounds.preset === 'custom' && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="overflow-hidden"
              >
                <div className="custom-bounds-bar">
                  <span className="text-[12.5px] font-medium" style={{ color: 'var(--text-2)' }}>
                    自定义区间
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <label className="inline-flex items-center gap-1.5 text-[12px]" style={{ color: 'var(--text-2)' }}>
                      <span>最短</span>
                      <input
                        type="number"
                        min={2}
                        max={60}
                        aria-label="单步最短分钟数"
                        className="field-input custom-bound-input"
                        value={minText}
                        onChange={(e) => setMinText(e.target.value)}
                        onBlur={() => commitCustomBounds('min')}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            commitCustomBounds('min')
                          }
                        }}
                      />
                    </label>
                    <span className="subtle-text">~</span>
                    <label className="inline-flex items-center gap-1.5 text-[12px]" style={{ color: 'var(--text-2)' }}>
                      <span>最长</span>
                      <input
                        type="number"
                        min={2}
                        max={60}
                        aria-label="单步最长分钟数"
                        className="field-input custom-bound-input"
                        value={maxText}
                        onChange={(e) => setMaxText(e.target.value)}
                        onBlur={() => commitCustomBounds('max')}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            commitCustomBounds('max')
                          }
                        }}
                      />
                    </label>
                    <span className="subtle-text">分钟</span>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* 常见卡点与走神记录（仅在有记录时展开列表） */}
        {activeResistance.length > 0 && (
          <div className="flex flex-col gap-2 pt-1" style={{ borderTop: '1px solid var(--divider)' }}>
            <span className="muted-text pt-1 font-medium">常见卡点与走神记录</span>
            <div className="flex flex-col gap-1.5">
              {activeResistance.map(([key, n]) => (
                <div
                  key={key}
                  className="flex items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-sm"
                  style={{ background: 'var(--surface-subtle)' }}
                >
                  <span className="min-w-0 flex-1 truncate">{key}</span>
                  <div className="flex flex-shrink-0 items-center gap-1">
                    <button
                      type="button"
                      aria-label={'减少' + key + '次数'}
                      className="icon-btn"
                      style={{ width: 24, height: 24 }}
                      onClick={() => updateResistance(key, n - 1)}
                    >
                      <Minus size={12} />
                    </button>
                    <input
                      type="number"
                      min={0}
                      max={999}
                      aria-label={key + '次数'}
                      className="field-input text-center"
                      style={{ width: 54, padding: '3px 6px', fontSize: 12.5 }}
                      value={n}
                      onChange={(e) => {
                        if (e.target.value === '') return
                        const parsed = Number(e.target.value)
                        if (Number.isFinite(parsed)) updateResistance(key, parsed)
                      }}
                    />
                    <button
                      type="button"
                      aria-label={'增加' + key + '次数'}
                      className="icon-btn"
                      style={{ width: 24, height: 24 }}
                      onClick={() => updateResistance(key, n + 1)}
                    >
                      <Plus size={12} />
                    </button>
                    <button
                      type="button"
                      aria-label={'清除' + key}
                      className="icon-btn danger"
                      style={{ width: 24, height: 24 }}
                      onClick={() => updateResistance(key, 0)}
                    >
                      <X size={12} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 2. 合并后的「我的画像与记忆」统一大区块 */}
      <div className="drawer-section">
        <div className="flex items-center justify-between gap-2">
          <h3 className="drawer-section-title">
            <UserRound size={15} />
            我的画像与记忆
          </h3>
          <button
            type="button"
            className="btn btn-glass btn-sm"
            disabled={consolidating || !!pendingProposal}
            title={pendingProposal ? '请先处理下方的整理建议' : '回顾近期进展并提炼画像与记忆'}
            onClick={() => void consolidateProfileAndMemories('manual')}
          >
            <RefreshCw size={12} className={consolidating ? 'animate-spin' : ''} />
            {consolidating ? '整理中…' : '立即整理'}
          </button>
        </div>

        {/* 每周自动整理状态行 + 轻开关 */}
        <div className="consolidation-meta-row">
          <span className="subtle-text">
            {autoWeeklyEnabled ? '每 7 天自动整理' : '已关闭自动整理'} · 上次整理：
            {formatConsolidatedAge(profile.last_consolidated_at)}
          </span>
          <label className="materials-library-switch">
            <input
              type="checkbox"
              checked={autoWeeklyEnabled}
              onChange={(e) => void saveUserProfile({ auto_consolidate_weekly: e.target.checked })}
            />
            <span className="materials-switch-track" aria-hidden="true">
              <span className="materials-switch-thumb" />
            </span>
            <span>每周自动整理</span>
          </label>
        </div>

        {/* 整理结果温和反馈 */}
        <AnimatePresence initial={false}>
          {consolidationNotice && (
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              className="consolidation-notice"
            >
              <Sparkles size={13} className="mt-0.5 flex-shrink-0" style={{ color: 'var(--accent-solid)' }} />
              <span>{consolidationNotice}</span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* 待审「画像与记忆整理建议」旧 vs 新对比预览卡 */}
        <AnimatePresence initial={false}>
          {pendingProposal && (
            <ConsolidationReviewCard
              key={pendingProposal.id}
              proposal={pendingProposal}
              profile={profile}
              memories={memories}
              blockedByEdit={editingProfile}
              onApply={handleApplyConsolidation}
              onDismiss={handleDismissConsolidation}
            />
          )}
        </AnimatePresence>

        {/* 上半子区：当前个人画像 */}
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="muted-text font-medium">当前画像</span>
            {!editingProfile && (
              <div className="flex items-center gap-1">
                {hasProfileContent && !confirmClearProfile && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={applyingConsolidation}
                    onClick={() => setConfirmClearProfile(true)}
                    title="清空个人画像"
                  >
                    <Trash2 size={12.5} />
                    清空
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-glass btn-sm"
                  disabled={applyingConsolidation}
                  onClick={() => {
                    setProfileDraft(profileToDraft(useWorkspace.getState().data.user_profile))
                    setConfirmClearProfile(false)
                    setEditingProfile(true)
                  }}
                >
                  <Pencil size={12} />
                  {hasProfileContent ? '编辑' : '填写画像'}
                </button>
              </div>
            )}
          </div>

          {confirmClearProfile && (
            <div className="flex flex-col gap-2 rounded-2xl p-3" style={{ background: 'var(--danger-bg)' }}>
              <span className="text-xs" style={{ color: 'var(--danger-text)' }}>
                确定清空个人画像？不影响已有任务、资料库和计时记录。
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  disabled={savingProfile}
                  onClick={() => void handleClearProfile()}
                >
                  确认清空
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={savingProfile}
                  onClick={() => setConfirmClearProfile(false)}
                >
                  取消
                </button>
              </div>
            </div>
          )}

          {editingProfile ? (
            <div className="drawer-subpanel">
              <ProfileEditorFields
                draft={profileDraft}
                onChange={setProfileDraft}
                disabled={savingProfile}
                compact
              />
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={savingProfile}
                  onClick={() => setEditingProfile(false)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={savingProfile}
                  onClick={() => void handleSaveProfile()}
                >
                  <Check size={13} />
                  {savingProfile ? '保存中…' : '保存画像'}
                </button>
              </div>
            </div>
          ) : hasProfileContent ? (
            <div className="drawer-subpanel">
              <div className="flex flex-wrap items-center gap-1.5">
                {profile.role_stage.trim() && (
                  <span className="profile-summary-pill accent">{profile.role_stage.trim()}</span>
                )}
                <span className="profile-summary-pill">
                  <HeartHandshake size={11} />
                  {toneMeta.label}
                </span>
                {profile.peak_periods.length > 0 && (
                  <span className="profile-summary-pill">
                    <Sun size={11} />
                    黄金时段：{profile.peak_periods.join('、')}
                  </span>
                )}
              </div>

              {profile.common_blockers.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-[12px]" style={{ color: 'var(--text-2)' }}>
                  <span className="subtle-text">常见卡点：</span>
                  {profile.common_blockers.map((b) => (
                    <span key={b} className="memory-tag">
                      {b}
                    </span>
                  ))}
                </div>
              )}

              {profile.current_focus_note.trim() && (
                <p className="m-0 text-[12.5px] leading-relaxed break-words" style={{ color: 'var(--text-1)' }}>
                  <span className="subtle-text mr-1.5">近期重点</span>
                  {profile.current_focus_note.trim()}
                </p>
              )}
            </div>
          ) : (
            <div className="drawer-subpanel">
              <p className="subtle-text m-0">
                还没填写个人画像。花 30 秒选一下作息时段、常见卡点和陪伴风格，AI 每次都能更懂你。
              </p>
            </div>
          )}

          {/* 旧版「个人习惯备注」平滑过渡条（仅旧用户存在历史 habits 时展示） */}
          {p.habits.length > 0 && (
            <div className="legacy-habits-bar">
              <div className="flex flex-col gap-1">
                <span className="text-[12px] font-medium" style={{ color: 'var(--text-1)' }}>
                  发现以前记下的习惯备注
                </span>
                <span className="subtle-text break-words">{p.habits.join('；')}</span>
              </div>
              {habitMigrateNotice && (
                <span className="text-[12px] leading-snug" style={{ color: 'var(--warm-text)' }}>
                  {habitMigrateNotice}
                </span>
              )}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  className="btn btn-glass btn-sm"
                  disabled={migratingHabits || editingProfile}
                  title={editingProfile ? '请先保存或取消正在编辑的画像' : undefined}
                  onClick={() => void handleMergeLegacyHabits()}
                >
                  并入近期重点
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={migratingHabits}
                  onClick={() => void handleClearLegacyHabits()}
                >
                  清除旧备注
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 下半子区：沉淀的实战经验（AI 记忆） */}
        <div className="flex flex-col gap-2.5 pt-2" style={{ borderTop: '1px solid var(--divider)' }}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="muted-text font-medium">沉淀的实战经验</span>
              {memories.length > 0 && (
                <span className="subtle-text tabular-nums">({memories.length}/50)</span>
              )}
            </div>
            {memories.length > 0 && !confirmClearMem && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setConfirmClearMem(true)}
              >
                <Trash2 size={12.5} />
                清空全部
              </button>
            )}
          </div>

          {confirmClearMem && (
            <div className="flex flex-col gap-2 rounded-2xl p-3" style={{ background: 'var(--danger-bg)' }}>
              <span className="text-xs" style={{ color: 'var(--danger-text)' }}>
                确定清空全部 {memories.length} 条本地沉淀经验？清空后不影响现有任务与计时。
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => {
                    void clearMemories()
                    setConfirmClearMem(false)
                  }}
                >
                  确认清空
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setConfirmClearMem(false)}
                >
                  取消
                </button>
              </div>
            </div>
          )}

          {memories.length === 0 ? (
            <div className="drawer-subpanel">
              <p className="subtle-text m-0">
                暂无沉淀经验。确认计划、理清思绪或拆细卡住步骤后会自动记下，帮你越用越顺手。
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {goalMemories.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <span className="subtle-text font-medium">长期目标经验（{goalMemories.length}）</span>
                  <div className="flex flex-col gap-2">
                    {goalMemories.map((m) => (
                      <MemoryItemCard
                        key={m.id}
                        memory={m}
                        subtitle={m.goal_id ? goalTitles.get(m.goal_id) : undefined}
                        onSave={upsertMemory}
                        onDelete={deleteMemory}
                      />
                    ))}
                  </div>
                </div>
              )}

              {generalMemories.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <span className="subtle-text font-medium">思绪与破局经验（{generalMemories.length}）</span>
                  <div className="flex flex-col gap-2">
                    {generalMemories.map((m) => (
                      <MemoryItemCard
                        key={m.id}
                        memory={m}
                        subtitle={m.scope === 'reflection' ? '思绪整理' : '破局方法'}
                        onSave={upsertMemory}
                        onDelete={deleteMemory}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  )
}
