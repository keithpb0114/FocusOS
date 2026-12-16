import { useState } from 'react'
import { Bell, Download, Upload, Plus, X, RefreshCw } from 'lucide-react'
import { useWorkspace } from '../orchestrator/useFocusStore'

export function GuardSwitch({ label = '开启轻提醒' }: { label?: string }) {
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
          <Bell size={15} />
          走神轻提醒
        </h3>
        <GuardSwitch label={s.guard_enabled_default ? '已开启' : '未开启'} />
      </div>
      <p className="subtle-text m-0">
        只在你开始计时后生效，超过 3 分钟没操作电脑会自动暂停；窗口标题仅在本地识别，不会保存或上传。
      </p>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <span className="muted-text">多久后提醒</span>
        <div className="segment-group" role="group" aria-label="多久后提醒">
          {[15, 30, 45, 60].map((n) => (
            <button
              key={n}
              type="button"
              className="segment-btn"
              aria-pressed={s.guard_grace_sec === n}
              onClick={() => w.configure({ guard_grace_sec: n })}
            >
              {n} 秒
            </button>
          ))}
        </div>
      </div>

      {s.false_positive_count > 0 && (
        <p className="subtle-text m-0">累计已忽略误提醒 {s.false_positive_count} 次</p>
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
              {isProcess ? '容易分心的软件' : '容易分心的网页关键词'}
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
                placeholder={isProcess ? '输入软件名（不用加浏览器）' : '输入网页名称或关键词'}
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
                  查看正在运行的软件
                </button>
                {w.processes.length > 0 && (
                  <select
                    className="field-select flex-1"
                    value=""
                    onChange={(e) => add(e.target.value)}
                    aria-label="从正在运行的软件添加"
                  >
                    <option value="">点击选择要加入的软件</option>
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
        导出备份不会包含 API Key；导入会替换当前全部任务与计时，导入后需重新填写 Key 并开启 AI 联网。
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-glass btn-sm" onClick={w.backup}>
          <Download size={14} />
          导出备份
        </button>
        <label className="btn btn-glass btn-sm cursor-pointer">
          <Upload size={14} />
          导入备份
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
