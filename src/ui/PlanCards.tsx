import { useEffect, useLayoutEffect, useMemo, useRef, useState, type TextareaHTMLAttributes } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  Sparkles,
  Play,
  Plus,
  Trash2,
  ArrowRight,
  SlidersHorizontal,
  X,
  Check,
  RotateCcw,
  SendHorizontal,
  ChevronDown,
  ChevronRight,
  Leaf,
  MessageCircle,
  CalendarRange,
  Compass,
  Flag,
  Repeat,
  History,
} from 'lucide-react'
import { useWorkspace, type Draft, type W1, type Skeleton } from '../orchestrator/useFocusStore'
import { DynamicCanvas } from './DynamicCanvas'

type CoachTurnFrame = Extract<
  NonNullable<ReturnType<typeof useWorkspace.getState>['frame']>,
  { type: 'coach_turn' }
>

const labels: Record<W1['mode'], string> = {
  single_task: '眼前的事',
  long_term_goal: '长期目标',
  brain_dump: '理清思绪',
}
const modes = Object.keys(labels) as W1['mode'][]
const REFINE_PRESETS = ['第一步再轻一点', '按预算重排时长', '换个拆法'] as const
const SKELETON_DISCUSS_PRESETS = [
  '节奏太紧了，放缓一点',
  '按每天 1 小时重算',
  '调整阶段划分',
] as const

function cleanOptional(value?: string) {
  const trimmed = value?.trim()
  return trimmed ? trimmed : undefined
}

function normalizeSkeleton(card: Skeleton): Skeleton {
  return {
    ...card,
    title: card.title.trim(),
    background_summary: card.background_summary.trim(),
    horizon: cleanOptional(card.horizon),
    feasibility_note: cleanOptional(card.feasibility_note),
    stages: card.stages.map((s) => ({
      ...s,
      title: s.title.trim(),
      timeframe: cleanOptional(s.timeframe),
      milestone: cleanOptional(s.milestone),
      rhythm: cleanOptional(s.rhythm),
    })),
  }
}

function AutoResizeTextarea({
  value,
  onChange,
  className = '',
  ...rest
}: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange'> & {
  value: string
  onChange: (value: string) => void
}) {
  const ref = useRef<HTMLTextAreaElement>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const resize = () => {
      el.style.height = '0px'
      el.style.height = `${Math.max(el.scrollHeight, 38)}px`
    }
    resize()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    return () => observer.disconnect()
  }, [value])

  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      className={`field-step-textarea ${className}`}
      onChange={(e) => onChange(e.target.value)}
      {...rest}
    />
  )
}

function SkeletonEditor({ value }: { value: Skeleton }) {
  const w = useWorkspace()
  const [card, set] = useState(value)
  const [discussInput, setDiscussInput] = useState('')
  const prevValueRef = useRef(value)

  useEffect(() => {
    set(value)
    if (prevValueRef.current !== value && !w.refining) {
      setDiscussInput('')
    }
    prevValueRef.current = value
  }, [value, w.refining])

  const busy = w.loading || w.refining
  const canDiscuss = w.flow?.protocol === 'v2'
  const invalid = !card.title.trim() || card.stages.some((s) => !s.title.trim())

  function updateStage(index: number, patch: Partial<Skeleton['stages'][number]>) {
    set({
      ...card,
      stages: card.stages.map((x, j) => (index === j ? { ...x, ...patch } : x)),
    })
  }

  function submitDiscuss(raw: string) {
    const msg = raw.trim()
    if (!canDiscuss || busy || !msg || invalid) return
    setDiscussInput(msg)
    void w.discussSkeleton(normalizeSkeleton(card), msg)
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="focus-meta-pill">长期目标 · 路线图校准</span>
          {card.horizon?.trim() && (
            <span className="goal-horizon-pill">
              <CalendarRange size={11.5} />
              {card.horizon.trim()}
            </span>
          )}
        </div>
        <button type="button" className="icon-btn" aria-label="取消" disabled={busy} onClick={w.cancel}>
          <X size={16} />
        </button>
      </div>

      <fieldset disabled={busy} className="m-0 flex flex-col gap-4 border-0 p-0">
        {card.feasibility_note?.trim() && (
          <div className="goal-feasibility-card">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold" style={{ color: 'var(--accent-solid)' }}>
              <Compass size={13} />
              <span>现实可行性校准与总工时账本</span>
            </div>
            <p className="m-0 text-[13px] leading-relaxed" style={{ color: 'var(--text-2)' }}>
              {card.feasibility_note.trim()}
            </p>
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <span className="subtle-text">先定阶段路线图 · 选一个现在主攻的方向（均可直接编辑）</span>
          <input
            aria-label="目标标题"
            className="field-input text-base font-semibold"
            value={card.title}
            onChange={(e) => set({ ...card, title: e.target.value })}
          />
        </div>

        <textarea
          aria-label="目标背景"
          className="field-textarea"
          placeholder="补充背景（可选，最多 300 字）"
          maxLength={300}
          value={card.background_summary}
          onChange={(e) => set({ ...card, background_summary: e.target.value })}
        />

        <div className="flex flex-col gap-3">
          {card.stages.map((stage, i) => {
            const selected = card.recommended_stage_index === i
            return (
              <div key={i} className={`skeleton-stage-card ${selected ? 'selected' : ''}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className={`btn btn-sm ${selected ? 'btn-primary' : 'btn-glass'}`}
                    aria-pressed={selected}
                    onClick={() => set({ ...card, recommended_stage_index: i })}
                  >
                    {selected ? '主攻阶段' : '选为主攻'}
                  </button>
                  <input
                    aria-label={`阶段${i + 1}时间跨度`}
                    className="field-input skeleton-timeframe-input"
                    placeholder="如 第 1–2 周"
                    maxLength={30}
                    value={stage.timeframe ?? ''}
                    onChange={(e) => updateStage(i, { timeframe: e.target.value })}
                  />
                  <input
                    aria-label={'阶段' + (i + 1)}
                    className="field-input min-w-[160px] flex-1 font-medium"
                    placeholder="阶段名称"
                    value={stage.title}
                    onChange={(e) => updateStage(i, { title: e.target.value })}
                  />
                </div>

                <div className="skeleton-stage-meta-grid">
                  <div className="skeleton-meta-field">
                    <span className="skeleton-meta-tag">
                      <Flag size={11} />
                      过关标准
                    </span>
                    <input
                      aria-label={`阶段${i + 1}过关标准`}
                      className="field-input text-[12.5px]"
                      placeholder="这一阶段做到什么程度算过关（可选）"
                      maxLength={120}
                      value={stage.milestone ?? ''}
                      onChange={(e) => updateStage(i, { milestone: e.target.value })}
                    />
                  </div>
                  <div className="skeleton-meta-field">
                    <span className="skeleton-meta-tag">
                      <Repeat size={11} />
                      推进节奏
                    </span>
                    <input
                      aria-label={`阶段${i + 1}推进节奏`}
                      className="field-input text-[12.5px]"
                      placeholder="每周 / 每天怎么推进（可选）"
                      maxLength={120}
                      value={stage.rhythm ?? ''}
                      onChange={(e) => updateStage(i, { rhythm: e.target.value })}
                    />
                  </div>
                </div>
              </div>
            )
          })}
        </div>

        {card.weekly_rhythm && (
          <DynamicCanvas widgets={[card.weekly_rhythm]} readOnly />
        )}
      </fieldset>

      {canDiscuss && (
        <div className="draft-refine-box">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--text-2)' }}>
              <Sparkles size={13} style={{ color: 'var(--accent-solid)' }} />
              和教练继续商量路线图
            </span>
            <span className="subtle-text">手改的内容会自动带上，放心讨论</span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {SKELETON_DISCUSS_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className="refine-chip"
                disabled={busy || invalid}
                onClick={() => submitDiscuss(preset)}
              >
                {preset}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <input
              aria-label="告诉教练如何调整路线图"
              className="field-input flex-1 text-[13.5px]"
              placeholder="比如“工作日只有半小时，周末有 3 小时”或“把第 1 阶段拉长到 3 周”"
              disabled={busy}
              value={discussInput}
              onChange={(e) => setDiscussInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229 && discussInput.trim()) {
                  e.preventDefault()
                  submitDiscuss(discussInput)
                }
              }}
            />
            <button
              type="button"
              className="btn btn-glass btn-sm"
              disabled={busy || invalid || !discussInput.trim()}
              onClick={() => submitDiscuss(discussInput)}
            >
              <SendHorizontal size={13} />
              商量调整
            </button>
          </div>

          {w.refining && (
            <div role="status" className="refine-status-bar">
              <div className="flex items-center gap-2">
                <span className="guard-dot watching flex-shrink-0" />
                <span className="muted-text">教练正在结合你的反馈重新推演路线图…</span>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => w.cancelRefine()}
              >
                取消本次商量
              </button>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={w.cancel}>
          放弃
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || invalid}
          onClick={() => w.refine(normalizeSkeleton(card))}
        >
          确定阶段，开始细化任务
          <ArrowRight size={15} />
        </button>
      </div>
    </div>
  )
}

function CoachTurnView({
  frame,
  fallbackMode,
}: {
  frame: CoachTurnFrame
  fallbackMode: W1['mode']
}) {
  const w = useWorkspace()
  const [input, setInput] = useState('')
  const [transcriptOpen, setTranscriptOpen] = useState(false)

  useEffect(() => {
    setInput('')
  }, [frame])

  const knownFacts = useMemo(() => {
    const merged = [...(w.flow?.knownFacts ?? []), ...(frame.known_facts ?? [])]
      .map((x) => x.trim())
      .filter(Boolean)
    return [...new Set(merged)]
  }, [w.flow?.knownFacts, frame.known_facts])

  const transcript = w.flow?.transcript ?? []
  const isDiscussingSkeleton = w.flow?.stage === 'discussing_skeleton'
  const canReturnSkeleton = isDiscussingSkeleton && !!w.flow?.pendingSkeleton
  const currentMode = w.flow?.mode ?? fallbackMode
  const canvasKey = `${w.flow?.questions ?? 0}-${w.flow?.stage ?? 'diagnosing'}-${frame.reply.slice(0, 24)}`

  function submitFreeText(raw?: string, forcePlan = false) {
    const text = (raw ?? input).trim()
    if (!forcePlan && !text) return
    void w.submitWidgetResponse(text, undefined, forcePlan)
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="focus-meta-pill">
            <span className="thought-coach-dot" />
            {isDiscussingSkeleton ? '路线图取舍 · 商量中' : `${labels[currentMode]} · 教练对齐`}
          </span>
          {transcript.length > 2 && (
            <button
              type="button"
              className="coach-history-toggle"
              aria-expanded={transcriptOpen}
              onClick={() => setTranscriptOpen(!transcriptOpen)}
            >
              <History size={12} />
              <span>查看刚才的对话（{transcript.length}）</span>
              {transcriptOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            </button>
          )}
        </div>
        {canReturnSkeleton ? (
          <button
            type="button"
            className="btn btn-glass btn-sm"
            aria-label="回到路线图"
            onClick={() => w.returnToPendingSkeleton()}
          >
            <RotateCcw size={13} />
            回到路线图
          </button>
        ) : (
          <button type="button" className="icon-btn" aria-label="取消" onClick={w.cancel}>
            <X size={16} />
          </button>
        )}
      </div>

      {/* 折叠式对话脉络 */}
      <AnimatePresence initial={false}>
        {transcriptOpen && transcript.length > 2 && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="coach-transcript-drawer scroll-area"
          >
            {transcript.slice(0, -1).map((item, idx) => (
              <div key={idx} className={`coach-transcript-line ${item.role}`}>
                <span className="coach-transcript-role">
                  {item.role === 'user' ? '你' : '教练'}
                </span>
                <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{item.text}</span>
              </div>
            ))}
          </motion.div>
        )}
      </AnimatePresence>

      {/* 已了解你的情况理解胶囊条 */}
      {knownFacts.length > 0 && (
        <div className="coach-facts-strip">
          <span className="coach-facts-label">已了解你的情况</span>
          <div className="flex flex-wrap gap-1.5">
            {knownFacts.map((fact) => (
              <span key={fact} className="coach-fact-pill">
                <Check size={11} className="flex-shrink-0" style={{ color: 'var(--accent-solid)' }} />
                <span>{fact}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* AI 教练温暖回应 */}
      <div className="coach-reply-card">
        <p className="m-0 whitespace-pre-wrap text-[15px] leading-[1.68]" style={{ color: 'var(--text-1)' }}>
          {frame.reply}
        </p>
      </div>

      {/* 声明式智能积木画布 */}
      {frame.widgets && frame.widgets.length > 0 && (
        <DynamicCanvas
          key={canvasKey}
          widgets={frame.widgets}
          disabled={w.loading}
          submitLabel={isDiscussingSkeleton ? '按此更新路线图' : '确认以上选择并继续'}
          onSubmit={(summary, payload) => {
            void w.submitWidgetResponse(summary, payload)
          }}
        />
      )}

      {/* 轻量快捷回复胶囊 */}
      {frame.quick_replies && frame.quick_replies.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {frame.quick_replies.map((qr) => (
            <button
              key={qr}
              type="button"
              className="btn btn-glass btn-sm"
              disabled={w.loading}
              onClick={() => submitFreeText(qr)}
            >
              {qr}
            </button>
          ))}
        </div>
      )}

      {/* 自由输入框 */}
      <div className="flex items-center gap-2">
        <input
          aria-label="回复教练"
          className="field-input flex-1"
          placeholder="也可以直接用自己的话补充或反问教练…"
          disabled={w.loading}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229 && input.trim()) {
              e.preventDefault()
              submitFreeText()
            }
          }}
        />
        <button
          type="button"
          className="btn btn-primary"
          disabled={w.loading || !input.trim()}
          onClick={() => submitFreeText()}
        >
          继续
        </button>
      </div>

      {/* 逃生/直出方案 + 模式切换（路线图商量期隐藏 switchFlow） */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <button
          type="button"
          className={`btn btn-sm ${frame.can_generate_plan ? 'btn-new-plan' : 'btn-ghost'}`}
          disabled={w.loading}
          onClick={() => submitFreeText(input, true)}
        >
          <Sparkles size={13} />
          {isDiscussingSkeleton
            ? '直接更新路线图'
            : frame.can_generate_plan
              ? '信息齐了，生成方案'
              : '不用问了，直接帮我出方案'}
        </button>

        {!isDiscussingSkeleton && (
          <div className="flex flex-wrap gap-1.5">
            {modes
              .filter((m) => m !== w.flow?.mode)
              .map((m) => (
                <button
                  key={m}
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={w.loading || (m === 'brain_dump' && w.thoughtSending)}
                  onClick={() => {
                    if (m === 'brain_dump') void w.switchToThoughtChat(input)
                    else void w.switchFlow(input, m)
                  }}
                >
                  改按「{labels[m]}」
                </button>
              ))}
          </div>
        )}
      </div>
    </div>
  )
}

export type EditorActions = Pick<ReturnType<typeof useWorkspace.getState>, 'confirm' | 'cancel'>

export interface DraftEditorProps extends EditorActions {
  draft: Draft
  onRefine?: (card: Draft['card'], feedback: string) => Promise<void>
  refining?: boolean
  onCancelRefine?: () => void
  canUndoRefine?: boolean
  onUndoRefine?: () => void
}

export function DraftEditor({
  draft,
  confirm,
  cancel,
  onRefine,
  refining = false,
  onCancelRefine,
  canUndoRefine = false,
  onUndoRefine,
}: DraftEditorProps) {
  const [card, edit] = useState(draft.card)
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState('')
  const split = card.type === 'split_card'
  const steps = card.type === 'goal_detail_card' ? card.tasks.find((t) => t.steps)!.steps! : card.steps

  function changeStep(index: number, patch: Partial<(typeof steps)[number]>) {
    const next = steps.map((s, i) => (index === i ? { ...s, ...patch } : s))
    edit(
      card.type === 'goal_detail_card'
        ? { ...card, tasks: card.tasks.map((t) => (t.steps ? { ...t, steps: next } : t)) }
        : { ...card, steps: next },
    )
  }

  const min = 2
  const max = split ? 5 : 60
  const maxSteps = split ? 3 : 6
  const busy = saving || refining
  const totalMinutes = steps.reduce(
    (sum, s) => sum + (Number.isFinite(s.est_minutes) && s.est_minutes > 0 ? s.est_minutes : 0),
    0,
  )

  async function save(exit?: 'start' | 'today' | 'later') {
    setSaving(true)
    try {
      await confirm(draft, exit, card)
    } finally {
      setSaving(false)
    }
  }

  async function submitRefine(raw: string) {
    const text = raw.trim()
    if (!onRefine || busy || !text) return
    setFeedback(text)
    await onRefine(card, text)
  }

  const invalid =
    steps.length < 2 ||
    steps.length > maxSteps ||
    steps.some(
      (s) => !s.title.trim() || !Number.isInteger(s.est_minutes) || s.est_minutes < min || s.est_minutes > max,
    ) ||
    (card.type === 'action_card' && !card.title.trim()) ||
    (card.type === 'goal_detail_card' && card.tasks.some((t) => !t.title.trim()))

  return (
    <div className="flex flex-col gap-4">
      <fieldset disabled={busy} className="m-0 flex flex-col gap-4 border-0 p-0">
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <h2 className="m-0 text-lg font-semibold">{split ? '换成更轻的几小步' : '确认接下来的步骤'}</h2>
            <span className="subtle-text">
              {split
                ? `可直接修改，确认后才会保存 · 每步 ${min}–${max} 分钟`
                : `可直接修改，确认后才会保存 · 2–${maxSteps} 步，每步 ${min}–${max} 分钟 · 共 ${totalMinutes} 分钟`}
            </span>
          </div>
          <button type="button" className="icon-btn" aria-label="取消草案" onClick={cancel}>
            <X size={16} />
          </button>
        </div>

        {card.type === 'goal_detail_card' ? (
          <div className="flex flex-col gap-2.5">
            {card.tasks.map((t, i) => (
              <div
                key={i}
                className="flex flex-col gap-2 rounded-2xl p-3"
                style={{ background: 'var(--surface-soft)' }}
              >
                <span className="subtle-text">{t.steps ? '首选推进任务' : '后续待拆任务'}</span>
                <input
                  aria-label={'任务' + (i + 1)}
                  className="field-input font-medium"
                  value={t.title}
                  onChange={(e) =>
                    edit({
                      ...card,
                      tasks: card.tasks.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)),
                    })
                  }
                />
                <input
                  aria-label={'背景' + (i + 1)}
                  className="field-input text-xs"
                  placeholder="任务背景（可选）"
                  maxLength={300}
                  value={t.background_summary}
                  onChange={(e) =>
                    edit({
                      ...card,
                      tasks: card.tasks.map((x, j) =>
                        j === i ? { ...x, background_summary: e.target.value } : x,
                      ),
                    })
                  }
                />
              </div>
            ))}
          </div>
        ) : card.type === 'action_card' ? (
          <div className="flex flex-col gap-2">
            <input
              aria-label="任务标题"
              className="field-input font-medium"
              value={card.title}
              onChange={(e) => edit({ ...card, title: e.target.value })}
            />
            <textarea
              aria-label="任务背景"
              className="field-textarea"
              placeholder="补充背景（可选）"
              maxLength={300}
              value={card.background_summary}
              onChange={(e) => edit({ ...card, background_summary: e.target.value })}
            />
          </div>
        ) : null}

        <div className="flex flex-col gap-2">
          {steps.map((s, i) => (
            <motion.div
              key={i}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.04 }}
              className="flex items-start gap-2"
            >
              <span
                className="mt-1.5 inline-flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-xs font-medium"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent-solid)' }}
              >
                {i + 1}
              </span>
              <AutoResizeTextarea
                aria-label={'步骤' + (i + 1)}
                className="flex-1"
                value={s.title}
                onChange={(val) => changeStep(i, { title: val })}
              />
              <div className="flex flex-shrink-0 items-center gap-1 pt-0.5">
                <input
                  type="number"
                  min={min}
                  max={max}
                  aria-label="分钟"
                  className="field-input text-center tabular-nums"
                  style={{ width: 62, padding: '7px 6px' }}
                  value={s.est_minutes}
                  onChange={(e) => changeStep(i, { est_minutes: Number(e.target.value) })}
                />
                <span className="subtle-text">分</span>
              </div>
              {steps.length > 2 && (
                <button
                  type="button"
                  aria-label="移除该步骤"
                  className="icon-btn mt-1"
                  onClick={() => {
                    const next = steps.filter((_, j) => j !== i)
                    edit(
                      card.type === 'goal_detail_card'
                        ? { ...card, tasks: card.tasks.map((t) => (t.steps ? { ...t, steps: next } : t)) }
                        : { ...card, steps: next },
                    )
                  }}
                >
                  <Trash2 size={14} />
                </button>
              )}
            </motion.div>
          ))}

          {steps.length < maxSteps && (
            <button
              type="button"
              className="btn btn-ghost btn-sm self-start"
              onClick={() => {
                const next = [...steps, { title: '', est_minutes: split ? min : 5 }]
                edit(
                  card.type === 'goal_detail_card'
                    ? { ...card, tasks: card.tasks.map((t) => (t.steps ? { ...t, steps: next } : t)) }
                    : { ...card, steps: next },
                )
              }}
            >
              <Plus size={14} />
              加一步
            </button>
          )}
        </div>
      </fieldset>

      {!split && onRefine && (
        <div className="draft-refine-box">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--text-2)' }}>
              <Sparkles size={13} style={{ color: 'var(--accent-solid)' }} />
              继续跟 AI 调整
            </span>
            {canUndoRefine && onUndoRefine && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={busy}
                onClick={onUndoRefine}
              >
                <RotateCcw size={13} />
                撤回上一版
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {REFINE_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className="refine-chip"
                disabled={busy}
                onClick={() => void submitRefine(preset)}
              >
                {preset}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <input
              aria-label="告诉 AI 如何调整"
              className="field-input flex-1 text-[13.5px]"
              placeholder="哪里不太顺手？说说怎么调，比如“拉满 2 小时 / 第一步再轻点”"
              disabled={busy}
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && feedback.trim()) {
                  e.preventDefault()
                  void submitRefine(feedback)
                }
              }}
            />
            <button
              type="button"
              className="btn btn-glass btn-sm"
              disabled={busy || !feedback.trim()}
              onClick={() => void submitRefine(feedback)}
            >
              <SendHorizontal size={13} />
              调整
            </button>
          </div>

          {refining && (
            <div role="status" className="refine-status-bar">
              <div className="flex items-center gap-2">
                <span className="guard-dot watching flex-shrink-0" />
                <span className="muted-text">正在根据你的想法调整步骤…</span>
              </div>
              {onCancelRefine && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={onCancelRefine}
                >
                  取消本次调整
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={cancel}>
          放弃
        </button>
        <div className="flex flex-wrap items-center gap-2">
          {split ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || invalid}
              onClick={() => save('start')}
            >
              <Check size={15} />
              确认替换并继续
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy || invalid}
                onClick={() => save('later')}
              >
                放进规划箱
              </button>
              <button
                type="button"
                className="btn btn-glass"
                disabled={busy || invalid}
                onClick={() => save('today')}
              >
                加入今日焦点
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || invalid}
                onClick={() => save('start')}
              >
                <Play size={14} />
                立刻开始
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function BrainDumpPickCard({
  items,
  empathyLine,
  deferred,
  onPick,
  onCancel,
}: {
  items: string[]
  empathyLine?: string
  deferred?: string[]
  onPick: (item: string, mode: 'single_task' | 'long_term_goal') => void
  onCancel: () => void
}) {
  const [deferredOpen, setDeferredOpen] = useState(false)

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 text-lg font-semibold">挑一件此刻最想先动起来的</h2>
        <button type="button" className="icon-btn" aria-label="取消" onClick={onCancel}>
          <X size={16} />
        </button>
      </div>

      {empathyLine && (
        <div className="empathy-banner">
          <Leaf size={14} className="mt-0.5 flex-shrink-0" style={{ color: 'var(--accent-solid)' }} />
          <span>{empathyLine}</span>
        </div>
      )}

      <div className="flex flex-col gap-2">
        {items.map((x) => (
          <div
            key={x}
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3"
            style={{ background: 'var(--surface-soft)' }}
          >
            <span className="min-w-0 flex-1 font-medium">{x}</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => onPick(x, 'single_task')}
              >
                眼前的事
              </button>
              <button
                type="button"
                className="btn btn-glass btn-sm"
                onClick={() => onPick(x, 'long_term_goal')}
              >
                长期目标
              </button>
            </div>
          </div>
        ))}
      </div>

      {deferred && deferred.length > 0 && (
        <div className="deferred-box">
          <button
            type="button"
            className="deferred-toggle"
            aria-expanded={deferredOpen}
            onClick={() => setDeferredOpen(!deferredOpen)}
          >
            <span className="inline-flex items-center gap-1.5">
              {deferredOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              <span>今天先放一边（{deferred.length}）</span>
            </span>
            <span className="subtle-text">暂时不用操心</span>
          </button>

          <AnimatePresence initial={false}>
            {deferredOpen && (
              <motion.ul
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="deferred-list"
              >
                {deferred.map((item, i) => (
                  <li key={`${i}-${item}`} className="deferred-item">
                    <span className="deferred-dot" aria-hidden="true" />
                    <span>{item}</span>
                  </li>
                ))}
              </motion.ul>
            )}
          </AnimatePresence>
        </div>
      )}
    </div>
  )
}

export function Icebreaker({ onClose }: { onClose?: () => void }) {
  const w = useWorkspace()
  const [mode, setMode] = useState<W1['mode']>(w.composeMode)
  const [text, setText] = useState('')
  const [answer, setAnswer] = useState('')
  const mountedRef = useRef(true)
  const f = w.frame

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    setMode(w.composeMode)
  }, [w.composeMode])

  const aiReady = w.hasKey && w.data.settings.disclosure_accepted

  async function reply(val: string, skip = false) {
    await w.answer(val, skip)
    if (useWorkspace.getState().frame !== f) setAnswer('')
  }

  async function handleAiSubmit() {
    const trimmed = text.trim()
    if (!trimmed) return
    if (mode === 'brain_dump') {
      if (w.thoughtSending) return
      const ok = await w.startThoughtFromHome(trimmed)
      if (!ok) {
        if (!aiReady) w.setSettingsOpen(true)
        return
      }
      if (mountedRef.current) setText('')
      return
    }
    void w.begin(mode, trimmed)
  }

  async function handleQuickStart() {
    const trimmed = text.trim()
    if (!trimmed) return
    await w.quickStart(trimmed)
    if (!useWorkspace.getState().error) {
      setText('')
      onClose?.()
    }
  }

  return (
    <motion.section
      layoutId="ice-stage"
      data-tour-target="stage-card"
      initial={{ opacity: 0, y: 12, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 8, scale: 0.98 }}
      className="glass-card stage-card-compact scroll-area flex flex-col gap-5"
    >
      {w.draft ? (
        <DraftEditor
          key={w.draft.id ?? 'draft'}
          draft={w.draft}
          confirm={w.confirm}
          cancel={w.cancel}
          onRefine={w.draft.card.type !== 'split_card' ? w.refineDraft : undefined}
          refining={w.refining}
          onCancelRefine={w.cancelRefine}
          canUndoRefine={!!w.previousDraft}
          onUndoRefine={w.undoRefine}
        />
      ) : f?.type === 'skeleton_card' ? (
        <SkeletonEditor value={f} />
      ) : f?.type === 'coach_turn' ? (
        <CoachTurnView frame={f} fallbackMode={mode} />
      ) : (
        <fieldset className="m-0 flex flex-col gap-5 border-0 p-0" disabled={w.loading}>
          {f?.type === 'question' ? (
            <div className="flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <span className="focus-meta-pill">{labels[w.flow?.mode ?? mode]}</span>
                <button type="button" className="icon-btn" aria-label="取消" onClick={w.cancel}>
                  <X size={16} />
                </button>
              </div>
              <h2 className="m-0 text-xl font-semibold leading-snug">{f.question}</h2>
              <div className="flex flex-wrap gap-2">
                {f.options.map((o) => (
                  <button key={o} type="button" className="btn btn-glass" onClick={() => reply(o)}>
                    {o}
                  </button>
                ))}
              </div>
              {f.suggestion && (
                <div className="suggestion-strip">
                  <div className="flex min-w-0 flex-1 items-start gap-2">
                    <Sparkles size={14} className="mt-0.5 flex-shrink-0" style={{ color: 'var(--accent-solid)' }} />
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="subtle-text">如果不想细想，可以先按默认猜想拆</span>
                      <span className="text-[13px] leading-snug" style={{ color: 'var(--text-1)' }}>
                        {f.suggestion}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-glass btn-sm flex-shrink-0"
                    onClick={() => reply(f.suggestion!)}
                  >
                    就按这个拆
                  </button>
                </div>
              )}
              <div className="flex items-center gap-2">
                <input
                  className="field-input flex-1"
                  placeholder="也可以直接用自己的话说…"
                  value={answer}
                  onChange={(e) => setAnswer(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing && answer.trim()) reply(answer)
                  }}
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!answer.trim()}
                  onClick={() => reply(answer)}
                >
                  继续
                </button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => reply(answer, true)}>
                  不用问了，直接帮我拆
                </button>
                <div className="flex flex-wrap gap-1.5">
                  {modes
                    .filter((m) => m !== w.flow?.mode)
                    .map((m) => (
                      <button
                        key={m}
                        type="button"
                        className="btn btn-ghost btn-sm"
                        disabled={m === 'brain_dump' && w.thoughtSending}
                        onClick={async () => {
                          if (m === 'brain_dump') {
                            await w.switchToThoughtChat(answer)
                            if (useWorkspace.getState().frame !== f) setAnswer('')
                            return
                          }
                          await w.switchFlow(answer, m)
                          if (useWorkspace.getState().frame !== f) setAnswer('')
                        }}
                      >
                        改按「{labels[m]}」
                      </button>
                    ))}
                </div>
              </div>
            </div>
          ) : f?.type === 'brain_dump_pick' ? (
            <BrainDumpPickCard
              key={f.items.join('|')}
              items={f.items}
              empathyLine={f.empathy_line}
              deferred={f.deferred}
              onPick={w.pick}
              onCancel={w.cancel}
            />
          ) : (
            <div className="flex flex-col gap-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <h1 className="m-0 text-2xl font-semibold tracking-tight">此刻想先动哪一件事？</h1>
                  <span className="muted-text">不用想清全部，先写下一个念头就好。</span>
                </div>
                {onClose && (
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="收起输入框"
                    onClick={() => {
                      w.cancel()
                      onClose()
                    }}
                  >
                    <X size={16} />
                  </button>
                )}
              </div>

              <textarea
                autoFocus={!w.tourOpen}
                data-tour-input="hero"
                className="field-hero-textarea"
                placeholder={
                  mode === 'brain_dump'
                    ? '把脑子里缠在一起的想法随手写下来，我们会进聊天室慢慢理清…'
                    : mode === 'long_term_goal'
                      ? '写下想长期推进的目标…'
                      : '写下眼前想推进的那件事…'
                }
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && text.trim()) {
                    e.preventDefault()
                    if (mode === 'brain_dump' || aiReady) void handleAiSubmit()
                    else void handleQuickStart()
                  }
                }}
              />

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="segment-group" role="group" aria-label="梳理模式">
                  {modes.map((m) => (
                    <button
                      key={m}
                      type="button"
                      className="segment-btn"
                      aria-pressed={mode === m}
                      onClick={() => setMode(m)}
                    >
                      {labels[m]}
                    </button>
                  ))}
                </div>
                {mode === 'brain_dump' && (
                  <span className="subtle-text">
                    {w.thoughtSending ? '理清思绪聊天室正在回复中…' : '提交后将在规划箱「理清思绪」聊天室继续聊'}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                {!aiReady ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => w.setSettingsOpen(true)}
                  >
                    <SlidersHorizontal size={13} />
                    {w.hasKey ? '开启 AI 联网后即可使用 AI 梳理' : '填写 API Key 后即可使用 AI 梳理'}
                  </button>
                ) : (
                  <span className="subtle-text">Ctrl + Enter 快速提交</span>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className={aiReady ? 'btn btn-glass' : 'btn btn-primary'}
                    disabled={!text.trim()}
                    onClick={handleQuickStart}
                  >
                    <Play size={14} />
                    直接开始这一步
                  </button>
                  <button
                    type="button"
                    className={aiReady ? 'btn btn-primary' : 'btn btn-glass'}
                    disabled={!text.trim() || (mode === 'brain_dump' && w.thoughtSending)}
                    onClick={() => void handleAiSubmit()}
                  >
                    {mode === 'brain_dump' ? (
                      <>
                        <MessageCircle size={14} />
                        开始聊聊
                      </>
                    ) : (
                      <>
                        <Sparkles size={14} />
                        AI 帮我梳理
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}
        </fieldset>
      )}

      {w.loading && !w.refining && (
        <div role="status" className="refine-status-bar">
          <div className="flex items-center gap-2.5">
            <span className="guard-dot watching flex-shrink-0" />
            <span className="muted-text">
              {f?.type === 'skeleton_card'
                ? '正在把主攻阶段细化为可执行的步骤…'
                : f?.type === 'coach_turn' || w.flow?.stage === 'diagnosing'
                  ? '教练正在思考并为你整理思路…'
                  : '正在帮你拆解步骤…'}
            </span>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              if (w.flow?.stage === 'discussing_skeleton' && w.flow?.pendingSkeleton) {
                w.returnToPendingSkeleton()
              } else {
                w.cancel()
              }
            }}
          >
            取消
          </button>
        </div>
      )}
    </motion.section>
  )
}
