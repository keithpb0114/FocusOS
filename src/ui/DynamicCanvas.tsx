import { useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'motion/react'
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  Check,
  Clock,
  CloudRain,
  Compass,
  Flame,
  Gauge,
  GitFork,
  Layers,
  Leaf,
  Pencil,
  Sparkles,
  Target,
  Wind,
} from 'lucide-react'
import type { InteractiveWidget } from '../domain/widgets'

export interface CanvasDraftState {
  hasSelection: boolean
  hasSlider: boolean
  sliderDirty: boolean
  summaryText: string
  structuredPayload: Record<string, unknown>
}

export interface DynamicCanvasProps {
  widgets: InteractiveWidget[]
  disabled?: boolean
  readOnly?: boolean
  hideSubmitBar?: boolean
  submitLabel?: string
  onDraftChange?: (draft: CanvasDraftState) => void
  onSubmit?: (summaryText: string, structuredPayload: Record<string, unknown>) => void
}

type SliderWidget = Extract<InteractiveWidget, { kind: 'slider_group' }>
type ChipWidget = Extract<InteractiveWidget, { kind: 'chip_matrix' }>
type TradeoffWidget = Extract<InteractiveWidget, { kind: 'tradeoff_cards' }>
type ThoughtMapWidget = Extract<InteractiveWidget, { kind: 'thought_map' }>
type ResistanceMeterWidget = Extract<InteractiveWidget, { kind: 'resistance_meter' }>

const THOUGHT_BRANCH_META: Record<
  ThoughtMapWidget['branches'][number]['kind'],
  { label: string; hint: string; icon: typeof Target }
> = {
  core: { label: '核心要事', hint: '真正想推进的焦点', icon: Target },
  worry: { label: '心里担忧', hint: '拉扯精力的顾虑', icon: CloudRain },
  defer: { label: '先放一放', hint: '此刻不必急着处理', icon: Clock },
  outlet: { label: '放松出口', hint: '能让你先喘口气的方向', icon: Wind },
}

function resistanceLevelMeta(level: number): {
  tier: 'low' | 'medium' | 'high'
  label: string
  pct: number
} {
  const clamped = Math.max(0, Math.min(10, Math.round(level)))
  const pct = clamped * 10
  if (clamped <= 3) return { tier: 'low', label: '阻力较轻', pct }
  if (clamped <= 6) return { tier: 'medium', label: '有些阻力', pct }
  return { tier: 'high', label: '阻力偏高', pct }
}

function formatNumber(n: number) {
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(1)))
}

function getSliderInputMax(slider: SliderWidget['sliders'][number]): number {
  const unit = slider.unit
  const unitCap =
    unit.includes('天') && !unit.includes('分钟') && !unit.includes('小时')
      ? 365
      : unit.includes('小时')
        ? 16
        : 720
  return Math.max(slider.max * 4, unitCap)
}

function formatMinutesToHoursHint(value: number, unit: string): string | null {
  if (!unit.includes('分钟') || !Number.isFinite(value) || value < 60) return null
  const rounded = Math.round((value / 60) * 10) / 10
  return `≈ ${formatNumber(rounded)} 小时`
}

function toHours(value: number, unit: string): number | null {
  const u = unit.trim().toLowerCase()
  if (u.includes('小时') || u === 'h' || u === 'hr' || u === 'hrs' || u.includes('hour')) return value
  if (u.includes('分') || u === 'm' || u === 'min' || u === 'mins' || u.includes('minute')) return value / 60
  return null
}

function sliderWeeklyMultiplier(label: string): number | null {
  if (/工作日|平日|周一/.test(label)) return 5
  if (/周末|双休|周六|周日/.test(label)) return 2
  if (/每天|每日|日均/.test(label)) return 7
  if (/每周|一周|周均/.test(label)) return 1
  return null
}

function computeSliderInsight(
  widget: SliderWidget,
  values: Record<string, number>,
): { headline: string; compact: string } | null {
  const entries = widget.sliders.map((s) => {
    const val = values[s.id] ?? s.default_value
    return {
      slider: s,
      value: val,
      hours: toHours(val, s.unit),
      multiplier: sliderWeeklyMultiplier(s.label),
    }
  })

  const allTime = entries.every((e) => e.hours !== null)
  if (!allTime) {
    if (!widget.summary_hint) return null
    return { headline: widget.summary_hint, compact: '' }
  }

  // 严格只依据 slider.label 的明确时间维度折算周投入，不混用 slider.id，也不强行猜测未知维度
  if (entries.some((e) => e.multiplier === null)) {
    return widget.summary_hint ? { headline: widget.summary_hint, compact: '' } : null
  }

  const weeklyHours = entries.reduce((sum, e) => sum + (e.hours ?? 0) * (e.multiplier ?? 0), 0)

  const weekText = `每周约 ${formatNumber(weeklyHours)} 小时`
  const hint = widget.summary_hint?.trim() ?? ''
  const weekMatch = hint.match(/(\d+(?:\.\d+)?)\s*周/)
  const monthMatch = hint.match(/(\d+(?:\.\d+)?)\s*个?月/)

  if (weekMatch) {
    const weeks = Number(weekMatch[1])
    if (Number.isFinite(weeks) && weeks > 0) {
      const total = weeklyHours * weeks
      return {
        headline: `${weekText} · 按 ${formatNumber(weeks)} 周估算总投入约 ${formatNumber(total)} 小时`,
        compact: `每周约 ${formatNumber(weeklyHours)} 小时，${formatNumber(weeks)} 周共约 ${formatNumber(total)} 小时`,
      }
    }
  }

  if (monthMatch) {
    const months = Number(monthMatch[1])
    if (Number.isFinite(months) && months > 0) {
      const weeks = months * 4
      const total = weeklyHours * weeks
      return {
        headline: `${weekText} · 按 ${formatNumber(months)} 个月（约 ${formatNumber(weeks)} 周）估算共约 ${formatNumber(total)} 小时`,
        compact: `每周约 ${formatNumber(weeklyHours)} 小时，${formatNumber(months)} 个月共约 ${formatNumber(total)} 小时`,
      }
    }
  }

  return {
    headline: hint ? `${weekText} · ${hint}` : weekText,
    compact: weekText,
  }
}

export function DynamicCanvas({
  widgets,
  disabled = false,
  readOnly = false,
  hideSubmitBar = false,
  submitLabel = '确认以上选择并继续',
  onDraftChange,
  onSubmit,
}: DynamicCanvasProps) {
  const locked = disabled || readOnly
  const onDraftChangeRef = useRef(onDraftChange)
  onDraftChangeRef.current = onDraftChange

  // chip_matrix: key = `${widgetIdx}:${group.id}` -> selected options
  const [chipSelected, setChipSelected] = useState<Record<string, string[]>>({})
  const [chipCustom, setChipCustom] = useState<Record<string, string>>({})

  // slider_group: key = `${widgetIdx}:${slider.id}` -> current numeric value
  const initialSliders = useMemo(() => {
    const map: Record<string, number> = {}
    widgets.forEach((w, wi) => {
      if (w.kind === 'slider_group') {
        for (const s of w.sliders) map[`${wi}:${s.id}`] = s.default_value
      }
    })
    return map
  }, [widgets])
  const [sliderValues, setSliderValues] = useState<Record<string, number>>(initialSliders)
  const [sliderDirty, setSliderDirty] = useState(false)
  const [editingSliderKey, setEditingSliderKey] = useState<string | null>(null)
  const [editingSliderText, setEditingSliderText] = useState('')
  const cancelSliderEditRef = useRef(false)

  useEffect(() => {
    if (locked) setEditingSliderKey(null)
  }, [locked])

  useEffect(() => {
    setEditingSliderKey(null)
  }, [widgets])

  function startSliderEdit(key: string, currentVal: number) {
    if (locked) return
    cancelSliderEditRef.current = false
    setEditingSliderKey(key)
    setEditingSliderText(formatNumber(currentVal))
  }

  function commitSliderEdit(
    key: string,
    slider: SliderWidget['sliders'][number],
    currentVal: number,
  ) {
    if (cancelSliderEditRef.current) {
      cancelSliderEditRef.current = false
      setEditingSliderKey(null)
      return
    }
    const trimmed = editingSliderText.trim()
    setEditingSliderKey(null)
    if (!trimmed) return
    const parsed = Number(trimmed)
    const lowerBound = Math.max(0, slider.min)
    const hardMax = getSliderInputMax(slider)
    if (!Number.isFinite(parsed) || parsed < 0 || (lowerBound > 0 && parsed <= 0)) return
    const clamped = Math.max(lowerBound, Math.min(hardMax, parsed))
    const normalized = Math.round(clamped * 10) / 10
    if (normalized !== currentVal) {
      setSliderDirty(true)
      setSliderValues((prev) => ({ ...prev, [key]: normalized }))
    }
  }

  // tradeoff_cards: key = widgetIdx -> option id
  const [tradeoffSelected, setTradeoffSelected] = useState<Record<number, string>>({})

  // thought_map / resistance_meter: 记录用户刚点选的项（支持直接推进并保留选中视觉）
  const [thoughtPicked, setThoughtPicked] = useState<Record<number, number>>({})
  const [resistancePicked, setResistancePicked] = useState<Record<number, number>>({})

  // 仅当包含需要底栏提交的表单型交互积木时，才展示底栏提交条；thought_map 与 resistance_meter 支持点选即推进
  const hasBatchInteractive = widgets.some(
    (w) => w.kind === 'chip_matrix' || w.kind === 'slider_group' || w.kind === 'tradeoff_cards',
  )
  const hasSlider = widgets.some((w) => w.kind === 'slider_group')

  function toggleChip(widgetIdx: number, group: ChipWidget['groups'][number], option: string) {
    if (locked) return
    const key = `${widgetIdx}:${group.id}`
    setChipSelected((prev) => {
      const current = prev[key] ?? []
      if (group.multi) {
        const next = current.includes(option) ? current.filter((x) => x !== option) : [...current, option]
        return { ...prev, [key]: next }
      }
      return { ...prev, [key]: current[0] === option ? [] : [option] }
    })
  }

  const draftState = useMemo<CanvasDraftState>(() => {
    const summaryParts: string[] = []
    const payload: Record<string, unknown> = {}
    let selectionCount = 0

    widgets.forEach((w, wi) => {
      if (w.kind === 'chip_matrix') {
        for (const g of w.groups) {
          const key = `${wi}:${g.id}`
          const picked = chipSelected[key] ?? []
          const custom = chipCustom[key]?.trim() ?? ''
          const items = custom ? [...picked, custom] : picked
          if (items.length === 0) continue
          selectionCount++
          summaryParts.push(`${g.label}：${items.join('、')}`)
          payload[g.id] = g.multi ? items : items.join(' / ')
        }
      } else if (w.kind === 'slider_group') {
        const groupMap: Record<string, number> = {}
        const parts: string[] = []
        for (const s of w.sliders) {
          const val = sliderValues[`${wi}:${s.id}`] ?? s.default_value
          groupMap[s.id] = val
          const text = `${formatNumber(val)} ${s.unit}`
          const labeled = `${s.label} ${text}`
          parts.push(labeled)
          payload[s.id] = labeled
        }
        const insight = computeSliderInsight(w, groupMap)
        if (insight?.compact) {
          summaryParts.push(`${parts.join('，')}（${insight.compact}）`)
        } else {
          summaryParts.push(parts.join('，'))
        }
      } else if (w.kind === 'tradeoff_cards') {
        const selectedId = tradeoffSelected[wi]
        const opt = w.options.find((o) => o.id === selectedId)
        if (opt) {
          selectionCount++
          summaryParts.push(`选择方案「${opt.title}」（${opt.commitment}）`)
          payload.tradeoff = opt.title
        }
      } else if (w.kind === 'thought_map') {
        const idx = thoughtPicked[wi]
        const branch = idx != null ? w.branches[idx] : undefined
        if (branch) {
          selectionCount++
          const meta = THOUGHT_BRANCH_META[branch.kind]
          summaryParts.push(`我想先聊聊「${meta.label}：${branch.label}」`)
          payload.thought_branch = branch
        }
      } else if (w.kind === 'resistance_meter') {
        const idx = resistancePicked[wi]
        const opt = idx != null ? w.tiny_options[idx] : undefined
        if (opt) {
          selectionCount++
          summaryParts.push(`我想先试试这个 ${opt.est_minutes} 分钟小动作：${opt.title}`)
          payload.tiny_option = opt
        }
      }
    })

    return {
      hasSelection: selectionCount > 0,
      hasSlider,
      sliderDirty,
      summaryText: summaryParts.join('；').trim(),
      structuredPayload: payload,
    }
  }, [
    widgets,
    chipSelected,
    chipCustom,
    sliderValues,
    sliderDirty,
    tradeoffSelected,
    thoughtPicked,
    resistancePicked,
    hasSlider,
  ])

  useEffect(() => {
    onDraftChangeRef.current?.(draftState)
  }, [draftState])

  const canSubmit = !locked && hasBatchInteractive && (draftState.hasSelection || hasSlider)

  function handleSubmit() {
    if (!canSubmit || !onSubmit || !draftState.summaryText) return
    onSubmit(draftState.summaryText, draftState.structuredPayload)
  }

  function handleThoughtBranchClick(
    wi: number,
    bi: number,
    branch: ThoughtMapWidget['branches'][number],
  ) {
    if (locked) return
    setThoughtPicked((prev) => ({ ...prev, [wi]: bi }))
    if (onSubmit && !hideSubmitBar && !hasBatchInteractive) {
      const meta = THOUGHT_BRANCH_META[branch.kind]
      onSubmit(`我想先聊聊「${meta.label}：${branch.label}」`, { thought_branch: branch })
    }
  }

  function handleTinyOptionClick(
    wi: number,
    oi: number,
    opt: ResistanceMeterWidget['tiny_options'][number],
  ) {
    if (locked) return
    setResistancePicked((prev) => ({ ...prev, [wi]: oi }))
    if (onSubmit && !hideSubmitBar && !hasBatchInteractive) {
      onSubmit(`我想先试试这个 ${opt.est_minutes} 分钟小动作：${opt.title}`, { tiny_option: opt })
    }
  }

  if (widgets.length === 0) return null

  return (
    <div className={`canvas-stack ${readOnly ? 'is-readonly' : ''}`}>
      {widgets.map((widget, wi) => {
        if (widget.kind === 'thought_map') {
          const pickedIdx = thoughtPicked[wi]
          return (
            <motion.div
              key={`thought-map-${wi}-${widget.title}`}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, delay: wi * 0.04 }}
              className="canvas-widget-card thought-map-card"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="canvas-widget-head">
                  <span className="canvas-widget-icon">
                    <GitFork size={13} />
                  </span>
                  <span className="canvas-widget-title">{widget.title}</span>
                </div>
                {!readOnly && (
                  <span className="subtle-text">点任一分支，顺着往下聊</span>
                )}
              </div>

              {/* 中心锚点 */}
              <div className="thought-map-center-wrap">
                <div className="thought-map-center">
                  <span className="thought-map-center-tag">此刻心头的主线</span>
                  <span className="thought-map-center-text">{widget.center}</span>
                </div>
                <span className="thought-map-stem" aria-hidden="true" />
              </div>

              {/* 分类分支节点网格 */}
              <div className={`thought-map-grid count-${widget.branches.length}`}>
                {widget.branches.map((branch, bi) => {
                  const meta = THOUGHT_BRANCH_META[branch.kind]
                  const Icon = meta.icon
                  const selected = pickedIdx === bi
                  return (
                    <button
                      key={`${branch.kind}-${bi}-${branch.label}`}
                      type="button"
                      disabled={locked}
                      aria-pressed={selected}
                      className={`thought-branch-card kind-${branch.kind} ${selected ? 'selected' : ''}`}
                      onClick={() => handleThoughtBranchClick(wi, bi, branch)}
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className={`thought-branch-badge kind-${branch.kind}`}>
                          <Icon size={11.5} />
                          <span>{meta.label}</span>
                        </span>
                        {!readOnly && (
                          <span className="thought-branch-go" aria-hidden="true">
                            {selected ? <Check size={12} /> : <ArrowRight size={12} />}
                          </span>
                        )}
                      </div>
                      <span className="thought-branch-label">{branch.label}</span>
                      <span className="thought-branch-hint">{meta.hint}</span>
                    </button>
                  )
                })}
              </div>
            </motion.div>
          )
        }

        if (widget.kind === 'resistance_meter') {
          const levelInfo = resistanceLevelMeta(widget.level)
          const pickedIdx = resistancePicked[wi]
          return (
            <motion.div
              key={`resistance-${wi}-${widget.title}`}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, delay: wi * 0.04 }}
              className="canvas-widget-card resistance-card"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="canvas-widget-head">
                  <span className={`canvas-widget-icon resistance-icon tier-${levelInfo.tier}`}>
                    <Flame size={13} />
                  </span>
                  <span className="canvas-widget-title">{widget.title}</span>
                </div>
                <span className={`resistance-tier-pill tier-${levelInfo.tier}`}>
                  {levelInfo.label} · {Math.max(0, Math.min(10, Math.round(widget.level)))}/10
                </span>
              </div>

              {/* 温和阻力温度条 */}
              <div className="resistance-meter-box">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-[13px] font-semibold" style={{ color: 'var(--text-1)' }}>
                    {widget.blocker_name}
                  </span>
                  <span className="subtle-text">先看见阻力，就松了一半</span>
                </div>
                <div
                  className="resistance-track"
                  role="meter"
                  aria-label="当前阻力温度"
                  aria-valuemin={0}
                  aria-valuemax={10}
                  aria-valuenow={Math.max(0, Math.min(10, Math.round(widget.level)))}
                >
                  <motion.div
                    initial={{ width: 0 }}
                    animate={{ width: `${Math.max(8, levelInfo.pct)}%` }}
                    transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
                    className={`resistance-fill tier-${levelInfo.tier}`}
                  />
                </div>
              </div>

              {/* 温暖去羞耻重构视角 */}
              <div className="resistance-reframe">
                <Leaf
                  size={14}
                  className="mt-0.5 flex-shrink-0"
                  style={{ color: 'var(--accent-solid)' }}
                />
                <span>{widget.reframe}</span>
              </div>

              {/* 2–3 个 1–5 分钟零压微试探 */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="canvas-group-label">几乎零负担的小试探</span>
                  {!readOnly && <span className="subtle-text">点一个，直接回应试试看</span>}
                </div>
                <div className="resistance-options-list">
                  {widget.tiny_options.map((opt, oi) => {
                    const selected = pickedIdx === oi
                    return (
                      <button
                        key={`${oi}-${opt.title}`}
                        type="button"
                        disabled={locked}
                        aria-pressed={selected}
                        className={`resistance-tiny-btn ${selected ? 'selected' : ''}`}
                        onClick={() => handleTinyOptionClick(wi, oi, opt)}
                      >
                        <span className="resistance-tiny-min">{opt.est_minutes} 分钟</span>
                        <span className="min-w-0 flex-1 text-left text-[13px] font-medium leading-snug">
                          {opt.title}
                        </span>
                        {!readOnly && (
                          <span className="resistance-tiny-arrow" aria-hidden="true">
                            {selected ? <Check size={13} /> : <ArrowRight size={13} />}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>
            </motion.div>
          )
        }

        if (widget.kind === 'chip_matrix') {
          return (
            <motion.div
              key={`chip-${wi}-${widget.title}`}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18, delay: wi * 0.04 }}
              className="canvas-widget-card"
            >
              <div className="canvas-widget-head">
                <span className="canvas-widget-icon">
                  <Layers size={13} />
                </span>
                <span className="canvas-widget-title">{widget.title}</span>
              </div>

              <div className="flex flex-col gap-3.5">
                {widget.groups.map((group) => {
                  const key = `${wi}:${group.id}`
                  const selected = chipSelected[key] ?? []
                  return (
                    <div key={group.id} className="flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="canvas-group-label">{group.label}</span>
                        <span className="subtle-text">{group.multi ? '可多选' : '单选'}</span>
                      </div>
                      <div className="flex flex-wrap gap-2" role="group" aria-label={group.label}>
                        {group.options.map((opt) => {
                          const active = selected.includes(opt)
                          return (
                            <button
                              key={opt}
                              type="button"
                              className="canvas-chip"
                              aria-pressed={active}
                              disabled={locked}
                              onClick={() => toggleChip(wi, group, opt)}
                            >
                              {active && <Check size={12} className="flex-shrink-0" />}
                              <span>{opt}</span>
                            </button>
                          )
                        })}
                      </div>
                      {group.allow_custom && !readOnly && (
                        <input
                          type="text"
                          className="field-input canvas-custom-input"
                          aria-label={`${group.label}自定义补充`}
                          placeholder={`补充说明「${group.label}」（可选）…`}
                          disabled={locked}
                          value={chipCustom[key] ?? ''}
                          onChange={(e) =>
                            setChipCustom((prev) => ({ ...prev, [key]: e.target.value }))
                          }
                        />
                      )}
                    </div>
                  )
                })}
              </div>
            </motion.div>
          )
        }

        if (widget.kind === 'slider_group') {
          const localValues: Record<string, number> = {}
          for (const s of widget.sliders) {
            localValues[s.id] = sliderValues[`${wi}:${s.id}`] ?? s.default_value
          }
          const insight = computeSliderInsight(widget, localValues)

          return (
            <motion.div
              key={`slider-${wi}-${widget.title}`}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18, delay: wi * 0.04 }}
              className="canvas-widget-card"
            >
              <div className="canvas-widget-head">
                <span className="canvas-widget-icon">
                  <Gauge size={13} />
                </span>
                <span className="canvas-widget-title">{widget.title}</span>
              </div>

              <div className="flex flex-col gap-3.5">
                {widget.sliders.map((slider) => {
                  const sliderKey = `${wi}:${slider.id}`
                  const val = localValues[slider.id]
                  const span = slider.max - slider.min
                  const pct =
                    span > 0
                      ? Math.max(0, Math.min(100, ((val - slider.min) / span) * 100))
                      : 0
                  const clampedRangeVal = Math.max(slider.min, Math.min(val, slider.max))
                  const exceedsMax = val > slider.max
                  const isEditing = !locked && editingSliderKey === sliderKey
                  const parsedPreview = isEditing ? Number(editingSliderText.trim()) : val
                  const hintSourceVal =
                    isEditing && Number.isFinite(parsedPreview) && parsedPreview > 0
                      ? parsedPreview
                      : val
                  const hoursHint = formatMinutesToHoursHint(hintSourceVal, slider.unit)

                  return (
                    <div key={slider.id} className="canvas-slider-row">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor={`slider-${wi}-${slider.id}`}
                          className="canvas-group-label"
                        >
                          {slider.label}
                        </label>
                        <div className="flex items-center gap-1.5">
                          {hoursHint && (
                            <span className="canvas-slider-hours-hint">{hoursHint}</span>
                          )}
                          {isEditing ? (
                            <span className="canvas-slider-value is-editing">
                              <input
                                type="text"
                                inputMode="decimal"
                                autoFocus
                                aria-label={`输入${slider.label}数值（${slider.unit}）`}
                                className="canvas-slider-inline-input"
                                value={editingSliderText}
                                onFocus={(e) => e.currentTarget.select()}
                                onChange={(e) => setEditingSliderText(e.target.value)}
                                onBlur={() => commitSliderEdit(sliderKey, slider, val)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') {
                                    e.preventDefault()
                                    cancelSliderEditRef.current = true
                                    setEditingSliderKey(null)
                                  } else if (
                                    e.key === 'Enter' &&
                                    !e.nativeEvent.isComposing &&
                                    e.keyCode !== 229
                                  ) {
                                    e.preventDefault()
                                    e.currentTarget.blur()
                                  }
                                }}
                              />
                              <span className="canvas-slider-unit">{slider.unit}</span>
                            </span>
                          ) : locked ? (
                            <span className={`canvas-slider-value ${exceedsMax ? 'is-extended' : ''}`}>
                              {formatNumber(val)}
                              <span className="canvas-slider-unit">{slider.unit}</span>
                            </span>
                          ) : (
                            <button
                              type="button"
                              className={`canvas-slider-value is-editable ${exceedsMax ? 'is-extended' : ''}`}
                              title="点击可直接输入更大数值"
                              aria-label={`${slider.label}当前 ${formatNumber(val)} ${slider.unit}，点击可直接输入数值`}
                              onClick={() => startSliderEdit(sliderKey, val)}
                            >
                              <span>{formatNumber(val)}</span>
                              <span className="canvas-slider-unit">{slider.unit}</span>
                              <Pencil
                                size={10.5}
                                className="canvas-slider-edit-icon"
                                aria-hidden="true"
                              />
                            </button>
                          )}
                        </div>
                      </div>
                      <input
                        id={`slider-${wi}-${slider.id}`}
                        type="range"
                        className="canvas-slider-input"
                        min={slider.min}
                        max={slider.max}
                        step={slider.step}
                        value={clampedRangeVal}
                        disabled={locked}
                        style={{ '--slider-pct': `${pct}%` } as React.CSSProperties}
                        onChange={(e) => {
                          const next = Number(e.target.value)
                          setSliderDirty(true)
                          setSliderValues((prev) => ({ ...prev, [sliderKey]: next }))
                        }}
                      />
                      <div className="flex items-center justify-between text-[11px] tabular-nums" style={{ color: 'var(--text-3)' }}>
                        <span>
                          {formatNumber(slider.min)} {slider.unit}
                        </span>
                        {exceedsMax ? (
                          <span style={{ color: 'var(--accent-solid)' }}>
                            滑条上限 {formatNumber(slider.max)} · 已自定义
                          </span>
                        ) : (
                          <span>
                            {formatNumber(slider.max)} {slider.unit}
                          </span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>

              {insight && (
                <div className="canvas-slider-summary">
                  <Clock size={13} className="mt-0.5 flex-shrink-0" style={{ color: 'var(--accent-solid)' }} />
                  <span>{insight.headline}</span>
                </div>
              )}
            </motion.div>
          )
        }

        if (widget.kind === 'tradeoff_cards') {
          const pickedId = tradeoffSelected[wi]
          const colsClass = widget.options.length === 2 ? 'cols-2' : 'cols-3'
          return (
            <motion.div
              key={`tradeoff-${wi}-${widget.title}`}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18, delay: wi * 0.04 }}
              className="canvas-widget-card"
            >
              <div className="canvas-widget-head">
                <span className="canvas-widget-icon">
                  <Compass size={13} />
                </span>
                <span className="canvas-widget-title">{widget.title}</span>
              </div>

              <div className={`canvas-tradeoff-grid ${colsClass}`} role="radiogroup" aria-label={widget.title}>
                {widget.options.map((opt: TradeoffWidget['options'][number]) => {
                  const selected = pickedId === opt.id
                  const isRecommended = opt.badge && /推荐|稳妥|优先/.test(opt.badge)
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={locked}
                      className={`canvas-tradeoff-card ${selected ? 'selected' : ''}`}
                      onClick={() => {
                        if (!locked) {
                          setTradeoffSelected((prev) => ({
                            ...prev,
                            [wi]: prev[wi] === opt.id ? '' : opt.id,
                          }))
                        }
                      }}
                    >
                      <div className="flex w-full items-start justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <span className="text-[14px] font-semibold leading-snug" style={{ color: 'var(--text-1)' }}>
                            {opt.title}
                          </span>
                          {opt.badge && (
                            <span className={`canvas-tradeoff-badge ${isRecommended ? 'recommended' : 'warm'}`}>
                              {opt.badge}
                            </span>
                          )}
                        </div>
                        <span className={`canvas-radio-check ${selected ? 'checked' : ''}`} aria-hidden="true">
                          {selected && <Check size={11} strokeWidth={2.6} />}
                        </span>
                      </div>

                      <p className="m-0 text-[12.5px] leading-relaxed" style={{ color: 'var(--text-2)' }}>
                        {opt.summary}
                      </p>

                      <div className="canvas-tradeoff-meta">
                        <div className="canvas-tradeoff-line">
                          <Clock size={11.5} className="mt-0.5 flex-shrink-0" style={{ color: 'var(--accent-solid)' }} />
                          <span>{opt.commitment}</span>
                        </div>
                        <div className="canvas-tradeoff-line">
                          <Target size={11.5} className="mt-0.5 flex-shrink-0" style={{ color: 'var(--accent-solid)' }} />
                          <span>{opt.outcome}</span>
                        </div>
                        {opt.risk && (
                          <div className="canvas-tradeoff-line risk">
                            <AlertTriangle size={11.5} className="mt-0.5 flex-shrink-0" />
                            <span>{opt.risk}</span>
                          </div>
                        )}
                      </div>
                    </button>
                  )
                })}
              </div>
            </motion.div>
          )
        }

        if (widget.kind !== 'weekly_rhythm') return null
        // weekly_rhythm（纯展示型每周/每日节律表）
        return (
          <motion.div
            key={`rhythm-${wi}-${widget.title}`}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, delay: wi * 0.04 }}
            className="canvas-widget-card rhythm"
          >
            <div className="canvas-widget-head">
              <span className="canvas-widget-icon">
                <CalendarClock size={13} />
              </span>
              <span className="canvas-widget-title">{widget.title}</span>
            </div>

            <div className="canvas-rhythm-list">
              {widget.days.map((day, di) => (
                <div key={`${day.label}-${di}`} className="canvas-rhythm-row">
                  <span className="canvas-rhythm-day">{day.label}</span>
                  <span className="canvas-rhythm-focus">{day.focus}</span>
                  <span className="canvas-rhythm-duration">{day.duration}</span>
                </div>
              ))}
            </div>
          </motion.div>
        )
      })}

      {!readOnly && !hideSubmitBar && hasBatchInteractive && onSubmit && (
        <div className="canvas-submit-bar">
          <span className="subtle-text inline-flex items-center gap-1.5">
            <Sparkles size={12} style={{ color: 'var(--accent-solid)' }} />
            {canSubmit ? '选好后一键提交继续' : '点选上方选项或调整滑块后提交'}
          </span>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={!canSubmit}
            onClick={handleSubmit}
          >
            {submitLabel}
            <ArrowRight size={13} />
          </button>
        </div>
      )}
    </div>
  )
}
