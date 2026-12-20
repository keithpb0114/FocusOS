import { useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'motion/react'
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  Check,
  Clock,
  Compass,
  Gauge,
  Layers,
  Sparkles,
  Target,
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

function formatNumber(n: number) {
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(1)))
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

  // tradeoff_cards: key = widgetIdx -> option id
  const [tradeoffSelected, setTradeoffSelected] = useState<Record<number, string>>({})

  const hasInteractive = widgets.some((w) => w.kind !== 'weekly_rhythm')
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
      }
    })

    return {
      hasSelection: selectionCount > 0,
      hasSlider,
      sliderDirty,
      summaryText: summaryParts.join('；').trim(),
      structuredPayload: payload,
    }
  }, [widgets, chipSelected, chipCustom, sliderValues, sliderDirty, tradeoffSelected, hasSlider])

  useEffect(() => {
    onDraftChangeRef.current?.(draftState)
  }, [draftState])

  const canSubmit = !locked && hasInteractive && (draftState.hasSelection || hasSlider)

  function handleSubmit() {
    if (!canSubmit || !onSubmit || !draftState.summaryText) return
    onSubmit(draftState.summaryText, draftState.structuredPayload)
  }

  if (widgets.length === 0) return null

  return (
    <div className={`canvas-stack ${readOnly ? 'is-readonly' : ''}`}>
      {widgets.map((widget, wi) => {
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
                  const val = localValues[slider.id]
                  const pct = Math.max(
                    0,
                    Math.min(100, ((val - slider.min) / (slider.max - slider.min)) * 100),
                  )
                  return (
                    <div key={slider.id} className="canvas-slider-row">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor={`slider-${wi}-${slider.id}`}
                          className="canvas-group-label"
                        >
                          {slider.label}
                        </label>
                        <span className="canvas-slider-value">
                          {formatNumber(val)}
                          <span className="canvas-slider-unit">{slider.unit}</span>
                        </span>
                      </div>
                      <input
                        id={`slider-${wi}-${slider.id}`}
                        type="range"
                        className="canvas-slider-input"
                        min={slider.min}
                        max={slider.max}
                        step={slider.step}
                        value={val}
                        disabled={locked}
                        style={{ '--slider-pct': `${pct}%` } as React.CSSProperties}
                        onChange={(e) => {
                          const next = Number(e.target.value)
                          setSliderDirty(true)
                          setSliderValues((prev) => ({ ...prev, [`${wi}:${slider.id}`]: next }))
                        }}
                      />
                      <div className="flex items-center justify-between text-[11px] tabular-nums" style={{ color: 'var(--text-3)' }}>
                        <span>
                          {formatNumber(slider.min)} {slider.unit}
                        </span>
                        <span>
                          {formatNumber(slider.max)} {slider.unit}
                        </span>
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

      {!readOnly && !hideSubmitBar && hasInteractive && onSubmit && (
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
