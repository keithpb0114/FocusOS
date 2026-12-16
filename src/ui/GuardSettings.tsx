import { useState } from 'react'
import { Shield, Download, Upload, Plus, X, RefreshCw } from 'lucide-react'
import { useWorkspace } from '../orchestrator/useFocusStore'

export function GuardSwitch({ label = '启用护航盾' }: { label?: string }) {
  const w = useWorkspace()
  const checked = w.data.settings.guard_enabled_default
  return (
    <label className="soft-switch">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => w.configure({ guard_enabled_default: e.target.checked })}
      />
      <span className="soft-switch-track">
        <span className="soft-switch-thumb" />
      </span>
      <span>{label}</span>
    </label>
  )
}

export function GuardSettings() {
  const w = useWorkspace()
  const s = w.data.settings

  return (
    <div className="drawer-section">
      <div className="flex items-center justify-between gap-2">
        <h3 className="drawer-section-title">
          <Shield size={15} />
          护航盾
        </h3>
        <GuardSwitch label={s.guard_enabled_default ? '已开启' : '未开启'} />
      </div>
      <p className="subtle-text m-0">
        仅在计时运行时于本机轻量匹配，不保存或上传窗口标题；无输入 3 分钟自动暂停。
      </p>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <span className="muted-text">走神宽限</span>
        <div className="segment-group" role="group" aria-label="走神宽限时长">
          {[15, 30, 45, 60].map((n) => (
            <button
              key={n}
              type="button"
              className="segment-btn"
              aria-pressed={s.guard_grace_sec === n}
              onClick={() => w.configure({ guard_grace_sec: n })}
            >
              {n}s
            </button>
          ))}
        </div>
      </div>

      {s.false_positive_count > 0 && (
        <p className="subtle-text m-0">累计已放行误报 {s.false_positive_count} 次</p>
      )}

      {(['distraction_keywords', 'distraction_processes'] as const).map((field) => {
        const list = s[field]
        const isProcess = field === 'distraction_processes'
        function add(value: string) {
          const next = value.trim()
          if (next && !list.some((x) => x.toLowerCase() === next.toLowerCase())) {
            w.configure({ [field]: [...list, next] })
          }
        }
        return (
          <div key={field} className="flex flex-col gap-2 pt-1">
            <span className="muted-text font-medium">
              {isProcess ? '分心应用进程' : '浏览器分心标题关键词'}
            </span>
            {list.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {list.map((x) => (
                  <button
                    key={x}
                    type="button"
                    className="tag-chip"
                    onClick={() => w.configure({ [field]: list.filter((v) => v !== x) })}
                    title="点击移除"
                  >
                    <span>{x}</span>
                    <X size={12} />
                  </button>
                ))}
              </div>
            )}
            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                const form = e.currentTarget
                add(String(new FormData(form).get('target') ?? ''))
                form.reset()
              }}
            >
              <input
                name="target"
                className="field-input"
                placeholder={isProcess ? '输入进程名（不要添加浏览器本体）' : '输入标题关键词'}
              />
              <button type="submit" className="btn btn-glass btn-sm">
                <Plus size={14} />
                添加
              </button>
            </form>
            {isProcess && (
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className="btn btn-ghost btn-sm" onClick={w.listProcesses}>
                  <RefreshCw size={13} />
                  读取运行中程序
                </button>
                {w.processes.length > 0 && (
                  <select
                    className="field-select flex-1"
                    value=""
                    onChange={(e) => add(e.target.value)}
                    aria-label="从运行中程序添加"
                  >
                    <option value="">点击选择要加入的进程</option>
                    {w.processes.map((x) => (
                      <option key={x} value={x}>
                        {x}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

export function Backup({ clearKey }: { clearKey: () => void }) {
  const w = useWorkspace()
  const [file, select] = useState<File | null>(null)

  return (
    <div className="flex flex-col gap-3">
      <p className="subtle-text m-0">
        导出不含 API Key 与凭据；导入会替换现有任务和计时，并需重新配置 Key 与联网披露。
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-glass btn-sm" onClick={w.backup}>
          <Download size={14} />
          导出 JSON
        </button>
        <label className="btn btn-glass btn-sm cursor-pointer">
          <Upload size={14} />
          导入 JSON
          <input
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              select(e.target.files?.[0] ?? null)
              e.target.value = ''
            }}
          />
        </label>
      </div>
      {file && (
        <div className="flex flex-col gap-2 rounded-2xl p-3" style={{ background: 'var(--warm-bg)' }}>
          <span className="text-xs" style={{ color: 'var(--warm-text)' }}>
            将停止当前计时并用 {file.name} 替换本地数据？
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={async () => {
                const target = file
                select(null)
                clearKey()
                await w.restore(await target.text())
              }}
            >
              确认导入
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => select(null)}>
              取消
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
