import { useEffect, useState } from 'react'
import {
  Sparkles,
  Plus,
  Minus,
  X,
  Trash2,
  Brain,
  Pencil,
  Check,
  UserRound,
  Sun,
  HeartHandshake,
} from 'lucide-react'
import type { AiMemoryEntry, CoachTone, UserProfile } from '../domain/entities'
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

export const COACH_TONE_OPTIONS: {
  value: CoachTone
  label: string
  desc: string
}[] = [
  { value: 'warm', label: '温和鼓励', desc: '轻声陪跑、适度肯定' },
  { value: 'direct', label: '直接给重点', desc: '言简意赅、直切行动' },
  { value: 'ultra_gentle', label: '极细拆解', desc: '把第一步放得特别轻' },
]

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
  function toggleList(list: string[], item: string, limit: number) {
    if (list.includes(item)) return list.filter((x) => x !== item)
    if (list.length >= limit) return list
    return [...list, item]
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

      {/* 3. 常见卡点 */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="profile-field-label">平时最容易卡在哪</span>
          <span className="subtle-text">可多选</span>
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
                disabled={disabled}
                onClick={() =>
                  onChange({
                    ...draft,
                    common_blockers: toggleList(draft.common_blockers, blocker, 5),
                  })
                }
              >
                {active && <Check size={11} className="flex-shrink-0" />}
                <span>{blocker}</span>
              </button>
            )
          })}
        </div>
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

function UserProfileSection() {
  const {
    data: { user_profile: profile },
    saveUserProfile,
  } = useWorkspace()

  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<ProfileDraft>(() => profileToDraft(profile))
  const [saving, setSaving] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)

  useEffect(() => {
    if (!editing) setDraft(profileToDraft(profile))
  }, [profile, editing])

  const hasContent =
    !!profile.role_stage.trim() ||
    profile.peak_periods.length > 0 ||
    profile.common_blockers.length > 0 ||
    !!profile.current_focus_note.trim() ||
    profile.completed_at !== null

  const toneMeta =
    COACH_TONE_OPTIONS.find((t) => t.value === profile.coach_tone) ?? COACH_TONE_OPTIONS[0]

  async function handleSave() {
    if (saving) return
    setSaving(true)
    try {
      await saveUserProfile({
        role_stage: draft.role_stage.trim().slice(0, 40),
        peak_periods: draft.peak_periods.slice(0, 5),
        common_blockers: draft.common_blockers.slice(0, 5),
        current_focus_note: draft.current_focus_note.trim().slice(0, 160),
        coach_tone: draft.coach_tone,
        completed_at: profile.completed_at ?? Date.now(),
      })
      if (!useWorkspace.getState().error) {
        setEditing(false)
      }
    } finally {
      setSaving(false)
    }
  }

  async function handleClear() {
    if (saving) return
    setSaving(true)
    try {
      await saveUserProfile({
        role_stage: '',
        peak_periods: [],
        common_blockers: [],
        current_focus_note: '',
        coach_tone: 'warm',
        completed_at: null,
      })
      setConfirmClear(false)
      setEditing(false)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="drawer-section">
      <div className="flex items-center justify-between gap-2">
        <h3 className="drawer-section-title">
          <UserRound size={15} />
          个人档案
        </h3>
        {!editing && (
          <div className="flex items-center gap-1">
            {hasContent && !confirmClear && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setConfirmClear(true)}
                title="清空个人档案"
              >
                <Trash2 size={13} />
                清空
              </button>
            )}
            <button
              type="button"
              className="btn btn-glass btn-sm"
              onClick={() => {
                setDraft(profileToDraft(profile))
                setConfirmClear(false)
                setEditing(true)
              }}
            >
              <Pencil size={12} />
              {hasContent ? '编辑' : '填写档案'}
            </button>
          </div>
        )}
      </div>

      <p className="subtle-text m-0">
        仅存在你的电脑本地；开启 AI 联网时，会把精简后的档案摘要随请求发往 DeepSeek，让拆解更贴合你的节奏。
      </p>

      {confirmClear && (
        <div className="flex flex-col gap-2 rounded-2xl p-3" style={{ background: 'var(--danger-bg)' }}>
          <span className="text-xs" style={{ color: 'var(--danger-text)' }}>
            确定清空个人档案？不影响已有任务、资料库和计时记录。
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={saving}
              onClick={() => void handleClear()}
            >
              确认清空
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={saving}
              onClick={() => setConfirmClear(false)}
            >
              取消
            </button>
          </div>
        </div>
      )}

      {editing ? (
        <div className="flex flex-col gap-3 pt-1">
          <ProfileEditorFields draft={draft} onChange={setDraft} disabled={saving} compact />
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={saving}
              onClick={() => setEditing(false)}
            >
              取消
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={saving}
              onClick={() => void handleSave()}
            >
              <Check size={13} />
              {saving ? '保存中…' : '保存档案'}
            </button>
          </div>
        </div>
      ) : hasContent ? (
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
            还没填写个人档案。花 30 秒选一下作息时段、常见卡点和陪伴风格，AI 每次都能更懂你。
          </p>
        </div>
      )}
    </div>
  )
}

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
  const [topic, setTopic] = useState(memory.topic)
  const [difficulty, setDifficulty] = useState(memory.difficulty)
  const [strategy, setStrategy] = useState(memory.effective_strategy)
  const [saving, setSaving] = useState(false)

  function startEdit() {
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
    <div className="memory-card">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <span className="text-[13.5px] font-medium leading-snug break-words" style={{ color: 'var(--text-1)' }}>
            {memory.topic}
          </span>
          {subtitle && <span className="memory-tag">{subtitle}</span>}
          <span className="memory-badge">生效 {memory.use_count} 次</span>
        </div>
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
            onClick={() => void onDelete(memory.id)}
          >
            <Trash2 size={12} />
          </button>
        </div>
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

export function ExecutionPrefs() {
  const {
    data: { execution_preferences: p, ai_memories: memories, goals },
    savePreferences,
    clearPreferences,
    upsertMemory,
    deleteMemory,
    clearMemories,
  } = useWorkspace()

  const [addingHabit, setAddingHabit] = useState(false)
  const [habitDraft, setHabitDraft] = useState('')
  const [confirmClearMem, setConfirmClearMem] = useState(false)

  // 仅展示实际触发过的阻力项（彻底去掉铺满屏幕的 6 个 0 值框）
  const activeResistance = Object.entries(p.resistance).filter(([, n]) => n > 0)
  const hasAnyPref = activeResistance.length > 0 || p.habits.length > 0 || p.step_mode !== 'standard'

  const sortedMemories = [...memories].sort((a, b) => b.use_count - a.use_count || b.updated_at - a.updated_at)
  const goalMemories = sortedMemories.filter((m) => m.scope === 'goal')
  const generalMemories = sortedMemories.filter((m) => m.scope !== 'goal')
  const goalTitles = new Map(goals.filter((g) => !g.is_deleted).map((g) => [g.id, g.title]))

  function commitHabit() {
    const trimmed = habitDraft.trim()
    if (!trimmed) {
      setAddingHabit(false)
      return
    }
    if (p.habits.length < 3) {
      savePreferences({ habits: [...p.habits, trimmed.slice(0, 50)] })
    }
    setHabitDraft('')
    setAddingHabit(false)
  }

  function updateResistance(key: string, count: number) {
    const clamped = Math.max(0, Math.min(999, Math.trunc(count)))
    const next = { ...p.resistance }
    if (clamped === 0) delete next[key]
    else next[key] = clamped
    savePreferences({ resistance: next })
  }

  return (
    <>
      <UserProfileSection />

      <div className="drawer-section">
        <div className="flex items-center justify-between gap-2">
          <h3 className="drawer-section-title">
            <Sparkles size={15} />
            执行偏好
          </h3>
          {hasAnyPref && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={clearPreferences}
              title="清空执行偏好记忆"
            >
              <Trash2 size={13} />
              重置
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="muted-text">默认每步时长</span>
          <div className="segment-group" role="group" aria-label="默认每步时长">
            {(['standard', 'ultra_light'] as const).map((step_mode) => (
              <button
                key={step_mode}
                type="button"
                className="segment-btn"
                aria-pressed={p.step_mode === step_mode}
                onClick={() => savePreferences({ step_mode })}
              >
                {step_mode === 'standard' ? '常规弹性 2–60 分' : '极细低阻 2–15 分'}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2 pt-1">
          <span className="muted-text font-medium">常见卡点与走神记录</span>
          {activeResistance.length === 0 ? (
            <p className="subtle-text m-0">暂无记录，遇到卡住或走神提醒时会自动记下，帮助 AI 更好地拆解步骤。</p>
          ) : (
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
          )}
        </div>

        <div className="flex flex-col gap-2 pt-1">
          <div className="flex items-center justify-between">
            <span className="muted-text font-medium">个人习惯备注（{p.habits.length}/3）</span>
            {p.habits.length < 3 && !addingHabit && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAddingHabit(true)}>
                <Plus size={13} />
                添加习惯
              </button>
            )}
          </div>

          {p.habits.length > 0 && (
            <div className="flex flex-col gap-1.5">
              {p.habits.map((h, i) => (
                <div
                  key={i + ':' + h}
                  className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm"
                  style={{ background: 'var(--surface-subtle)' }}
                >
                  <span className="min-w-0 flex-1 break-words">{h}</span>
                  <button
                    type="button"
                    aria-label="删除习惯"
                    className="icon-btn"
                    onClick={() => savePreferences({ habits: p.habits.filter((_, idx) => idx !== i) })}
                  >
                    <X size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {addingHabit && (
            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                commitHabit()
              }}
            >
              <input
                autoFocus
                maxLength={50}
                className="field-input"
                placeholder="一句帮 AI 配合你节奏的备注（最多 50 字）"
                value={habitDraft}
                onChange={(e) => setHabitDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setHabitDraft('')
                    setAddingHabit(false)
                  }
                }}
              />
              <button type="submit" className="btn btn-primary btn-sm" disabled={!habitDraft.trim()}>
                保存
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setHabitDraft('')
                  setAddingHabit(false)
                }}
              >
                取消
              </button>
            </form>
          )}
        </div>
      </div>

      <div className="drawer-section">
        <div className="flex items-center justify-between gap-2">
          <h3 className="drawer-section-title">
            <Brain size={15} />
            AI 记忆
            {memories.length > 0 && <span className="subtle-text font-normal">({memories.length}/50)</span>}
          </h3>
          {memories.length > 0 && !confirmClearMem && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setConfirmClearMem(true)}
            >
              <Trash2 size={13} />
              清空记忆
            </button>
          )}
        </div>

        <p className="subtle-text m-0">
          仅存在本机；AI 结合你的档案、资料与对话总结出的有效经验会记在这里，随时可修改或删除。
        </p>

        {confirmClearMem && (
          <div className="flex flex-col gap-2 rounded-2xl p-3" style={{ background: 'var(--danger-bg)' }}>
            <span className="text-xs" style={{ color: 'var(--danger-text)' }}>
              确定清空全部 {memories.length} 条本地 AI 记忆？清空后不影响现有任务与计时。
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
              暂无记忆。确认计划、理清思绪或拆细卡住步骤后会自动沉淀，帮 AI 越来越顺手。
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {goalMemories.length > 0 && (
              <div className="flex flex-col gap-2">
                <span className="muted-text font-medium">长期目标经验（{goalMemories.length}）</span>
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
              <div className="flex flex-col gap-2">
                <span className="muted-text font-medium">思绪与破局经验（{generalMemories.length}）</span>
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
    </>
  )
}
