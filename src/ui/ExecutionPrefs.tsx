import { useState } from 'react'
import { Sparkles, Plus, Minus, X, Trash2 } from 'lucide-react'
import { useWorkspace } from '../orchestrator/useFocusStore'

export function ExecutionPrefs() {
  const {
    data: { execution_preferences: p },
    savePreferences,
    clearPreferences,
  } = useWorkspace()

  const [addingHabit, setAddingHabit] = useState(false)
  const [habitDraft, setHabitDraft] = useState('')

  // 仅展示实际触发过的阻力项（彻底去掉铺满屏幕的 6 个 0 值框）
  const activeResistance = Object.entries(p.resistance).filter(([, n]) => n > 0)
  const hasAnyPref = activeResistance.length > 0 || p.habits.length > 0 || p.step_mode !== 'standard'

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
              {step_mode === 'standard' ? '常规 5–15 分钟' : '拆更细 3 分钟起'}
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
  )
}
