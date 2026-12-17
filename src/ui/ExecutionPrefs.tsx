import { useState } from 'react'
import { Sparkles, Plus, Minus, X, Trash2, Brain, Pencil, Check } from 'lucide-react'
import type { AiMemoryEntry } from '../domain/entities'
import { useWorkspace } from '../orchestrator/useFocusStore'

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
          仅存在本机；开启 AI 联网时，仅按当前场景节选相关条目协助拆解，你随时可以修改或删除。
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
                <span className="muted-text font-medium">长期目标档案（{goalMemories.length}）</span>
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
