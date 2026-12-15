import { useState } from 'react'
import { useWorkspace } from '../orchestrator/useFocusStore'

export function GuardSwitch() {
  const w = useWorkspace()
  return (
    <label>
      <input
        type="checkbox"
        checked={w.data.settings.guard_enabled_default}
        onChange={(e) => w.configure({ guard_enabled_default: e.target.checked })}
      />
      护航盾 · 沿用上次选择
    </label>
  )
}
export function GuardSettings() {
  const w = useWorkspace(),
    s = w.data.settings
  return (
    <>
      <h2>护航盾配置</h2>
      <GuardSwitch />
      <p>
        仅在开启并计时时，每 2 秒在本机匹配进程和浏览器标题。完整标题不保存、不上传。3 分钟无输入自动暂停。
      </p>
      <label>
        走神宽限
        <select
          value={s.guard_grace_sec}
          onChange={(e) => w.configure({ guard_grace_sec: Number(e.target.value) })}
        >
          {[15, 30, 45, 60].map((n) => (
            <option key={n} value={n}>
              {n} 秒
            </option>
          ))}
        </select>{' '}
        · 已放行 {s.false_positive_count} 次（误报）
      </label>
      {(['distraction_keywords', 'distraction_processes'] as const).map((field) => {
        const list = s[field],
          process = field === 'distraction_processes'
        function add(value: string) {
          const next = value.trim()
          if (next && !list.some((x) => x.toLowerCase() === next.toLowerCase()))
            w.configure({ [field]: [...list, next] })
        }
        return (
          <div key={field} className="stack">
            <strong>{process ? '分心进程 · 按程序名精确匹配' : '分心网页关键词 · 仅匹配浏览器标题'}</strong>
            {process && <p>不要把浏览器本体加入分心进程，否则所有网页都会触发护航。</p>}
            <div className="actions">
              {list.map((x) => (
                <button key={x} onClick={() => w.configure({ [field]: list.filter((v) => v !== x) })}>
                  {x} ×
                </button>
              ))}
            </div>
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault()
                add(String(new FormData(e.currentTarget).get('target')))
                e.currentTarget.reset()
              }}
            >
              <input name="target" placeholder={process ? '例如 game.exe' : '例如 视频站名称'} />
              <button>添加</button>
            </form>
            {process && (
              <div className="actions">
                <button onClick={w.listProcesses}>从当前运行程序选择</button>
                {!!w.processes.length && (
                  <select value="" onChange={(e) => add(e.target.value)}>
                    <option value="">选择一个程序</option>
                    {w.processes.map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                )}
              </div>
            )}
          </div>
        )
      })}
    </>
  )
}
export function Backup({ clearKey }: { clearKey: () => void }) {
  const w = useWorkspace(),
    [file, select] = useState<File | null>(null)
  return (
    <section className="stack">
      <h2>数据备份与迁移</h2>
      <p>导出不含 API Key 与凭据。导入会替换现有任务和计时，需重新配置 Key 并确认联网披露。</p>
      <button onClick={w.backup}>导出 JSON</button>
      <label>
        导入 JSON
        <input
          type="file"
          accept=".json,application/json"
          onChange={(e) => {
            select(e.target.files?.[0] ?? null)
            e.target.value = ''
          }}
        />
      </label>
      {file && (
        <div className="actions">
          停止计时并用 {file.name} 替换现有业务数据？
          <button
            onClick={async () => {
              select(null)
              clearKey()
              await w.restore(await file.text())
            }}
          >
            确认导入
          </button>
          <button onClick={() => select(null)}>取消</button>
        </div>
      )}
    </section>
  )
}
