import { reasons, useWorkspace } from '../orchestrator/useFocusStore'

export function ExecutionPrefs() {
  const {
    data: { execution_preferences: p },
    savePreferences,
    clearPreferences,
  } = useWorkspace()
  return (
    <section className="stack">
      <h2>透明执行偏好记忆</h2>
      <p>仅在使用 AI 时随请求发送步长、高频阻力统计与习惯备注。</p>
      <div className="actions">
        {(['standard', 'ultra_light'] as const).map((step_mode) => (
          <button
            key={step_mode}
            aria-pressed={p.step_mode === step_mode}
            onClick={() => savePreferences({ step_mode })}
          >
            {step_mode === 'standard' ? '标准 · 5–15 分钟' : '轻一点 · 从 3 分钟起'}
          </button>
        ))}
      </div>
      <h3>历史阻力与走神 · 次数</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        {[...new Set(['普通卡住', '走神拉回后卡住', ...reasons, ...Object.keys(p.resistance)])].map((key) => {
          const n = p.resistance[key] ?? 0
          return (
            <label className="between" key={key}>
              {key}
              <input
                type="number"
                min={0}
                key={n}
                defaultValue={n}
                style={{ width: 80 }}
                onBlur={(e) => {
                  const value = Number(e.target.value)
                  if (Number.isSafeInteger(value) && value >= 0 && value !== n)
                    savePreferences({ resistance: { ...p.resistance, [key]: value } })
                  else e.target.value = String(n)
                }}
              />
            </label>
          )
        })}
      </div>
      <h3>习惯备注 · 每条最多 50 字</h3>
      {[0, 1, 2].map((i) => (
        <input
          key={i + ':' + p.habits[i]}
          maxLength={50}
          defaultValue={p.habits[i] ?? ''}
          placeholder={'习惯 ' + (i + 1)}
          onBlur={(e) => {
            const habits = [...p.habits]
            habits[i] = e.target.value.trim()
            if (habits[i] !== p.habits[i]) savePreferences({ habits: habits.filter(Boolean) })
          }}
        />
      ))}
      <button onClick={clearPreferences}>一键清空执行偏好记忆</button>
    </section>
  )
}
