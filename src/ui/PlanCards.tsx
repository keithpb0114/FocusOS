import { useState } from 'react'
import { motion } from 'motion/react'
import {
  Sparkles,
  Play,
  Plus,
  Trash2,
  ArrowRight,
  SlidersHorizontal,
  X,
  Check,
} from 'lucide-react'
import { useWorkspace, type Draft, type W1, type Skeleton } from '../orchestrator/useFocusStore'

const labels: Record<W1['mode'], string> = {
  single_task: '眼前的事',
  long_term_goal: '长期目标',
  brain_dump: '理清思绪',
}
const modes = Object.keys(labels) as W1['mode'][]

function SkeletonEditor({ value }: { value: Skeleton }) {
  const [card, set] = useState(value)
  const refine = useWorkspace((w) => w.refine)

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <span className="subtle-text">先定大致阶段 · 选一个现在主攻的方向</span>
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
      <div className="flex flex-col gap-2">
        {card.stages.map((stage, i) => {
          const selected = card.recommended_stage_index === i
          return (
            <div key={i} className="flex items-center gap-2">
              <button
                type="button"
                className={`btn btn-sm ${selected ? 'btn-primary' : 'btn-glass'}`}
                aria-pressed={selected}
                onClick={() => set({ ...card, recommended_stage_index: i })}
              >
                {selected ? '主攻阶段' : '选为主攻'}
              </button>
              <input
                aria-label={'阶段' + (i + 1)}
                className="field-input flex-1"
                value={stage.title}
                onChange={(e) =>
                  set({
                    ...card,
                    stages: card.stages.map((x, j) => (i === j ? { title: e.target.value } : x)),
                  })
                }
              />
            </div>
          )
        })}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        <button
          type="button"
          className="btn btn-primary"
          disabled={!card.title.trim() || card.stages.some((s) => !s.title.trim())}
          onClick={() => refine(card)}
        >
          确定阶段，开始细化任务
          <ArrowRight size={15} />
        </button>
      </div>
    </div>
  )
}

export type EditorActions = Pick<ReturnType<typeof useWorkspace.getState>, 'confirm' | 'cancel'>

export function DraftEditor({ draft, confirm, cancel }: { draft: Draft } & EditorActions) {
  const [card, edit] = useState(draft.card)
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

  const min = split ? 2 : draft.mode === 'standard' ? 5 : 3
  const max = split ? 5 : 15
  const [saving, setSaving] = useState(false)

  async function save(exit?: 'start' | 'today' | 'later') {
    draft.card = card
    setSaving(true)
    await confirm(draft, exit)
    setSaving(false)
  }

  const invalid =
    steps.length < 2 ||
    steps.length > (split ? 3 : 5) ||
    steps.some((s) => !s.title.trim() || s.est_minutes < min || s.est_minutes > max) ||
    (card.type === 'action_card' && !card.title.trim()) ||
    (card.type === 'goal_detail_card' && card.tasks.some((t) => !t.title.trim()))

  return (
    <fieldset disabled={saving} className="m-0 flex flex-col gap-4 border-0 p-0">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h2 className="m-0 text-lg font-semibold">{split ? '换成更轻的几小步' : '确认接下来的步骤'}</h2>
          <span className="subtle-text">可直接修改，确认后才会保存 · 每步 {min}–{max} 分钟</span>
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
            className="flex items-center gap-2"
          >
            <span
              className="inline-flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-xs font-medium"
              style={{ background: 'var(--accent-soft)', color: 'var(--accent-solid)' }}
            >
              {i + 1}
            </span>
            <input
              aria-label={'步骤' + (i + 1)}
              className="field-input flex-1"
              value={s.title}
              onChange={(e) => changeStep(i, { title: e.target.value })}
            />
            <div className="flex items-center gap-1">
              <input
                type="number"
                min={min}
                max={max}
                aria-label="分钟"
                className="field-input text-center"
                style={{ width: 62, padding: '8px 6px' }}
                value={s.est_minutes}
                onChange={(e) => changeStep(i, { est_minutes: Number(e.target.value) })}
              />
              <span className="subtle-text">分</span>
            </div>
            {steps.length > 2 && (
              <button
                type="button"
                aria-label="移除该步骤"
                className="icon-btn"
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

        {steps.length < (split ? 3 : 5) && (
          <button
            type="button"
            className="btn btn-ghost btn-sm self-start"
            onClick={() => {
              const next = [...steps, { title: '', est_minutes: min }]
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

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
        <button type="button" className="btn btn-ghost" onClick={cancel}>
          放弃
        </button>
        <div className="flex flex-wrap items-center gap-2">
          {split ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={invalid}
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
                disabled={invalid}
                onClick={() => save('later')}
              >
                放进规划箱
              </button>
              <button
                type="button"
                className="btn btn-glass"
                disabled={invalid}
                onClick={() => save('today')}
              >
                加入今日焦点
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={invalid}
                onClick={() => save('start')}
              >
                <Play size={14} />
                立刻开始
              </button>
            </>
          )}
        </div>
      </div>
    </fieldset>
  )
}

export function Icebreaker({ onClose }: { onClose?: () => void }) {
  const w = useWorkspace()
  const [mode, setMode] = useState<W1['mode']>('single_task')
  const [pace, setPace] = useState<W1['pace']>(w.data.execution_preferences.step_mode)
  const [text, setText] = useState('')
  const [answer, setAnswer] = useState('')
  const f = w.frame

  const aiReady = w.hasKey && w.data.settings.disclosure_accepted

  async function reply(val: string, skip = false) {
    await w.answer(val, skip)
    if (useWorkspace.getState().frame !== f) setAnswer('')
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
        <DraftEditor draft={w.draft} confirm={w.confirm} cancel={w.cancel} />
      ) : (
        <fieldset className="m-0 flex flex-col gap-5 border-0 p-0" disabled={w.loading}>
          {f?.type === 'skeleton_card' ? (
            <>
              <div className="flex items-center justify-between">
                <span className="focus-meta-pill">长期目标 · 第 1 步</span>
                <button type="button" className="icon-btn" aria-label="取消" onClick={w.cancel}>
                  <X size={16} />
                </button>
              </div>
              <SkeletonEditor value={f} />
            </>
          ) : f?.type === 'question' ? (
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
              <div className="flex items-center gap-2">
                <input
                  className="field-input flex-1"
                  placeholder="也可以直接用自己的话说…"
                  value={answer}
                  onChange={(e) => setAnswer(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && answer.trim()) reply(answer)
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
                        onClick={async () => {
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
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h2 className="m-0 text-lg font-semibold">挑一件此刻最想先动起来的</h2>
                <button type="button" className="icon-btn" aria-label="取消" onClick={w.cancel}>
                  <X size={16} />
                </button>
              </div>
              <div className="flex flex-col gap-2">
                {f.items.map((x) => (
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
                        onClick={() => w.pick(x, 'single_task')}
                      >
                        眼前的事
                      </button>
                      <button
                        type="button"
                        className="btn btn-glass btn-sm"
                        onClick={() => w.pick(x, 'long_term_goal')}
                      >
                        长期目标
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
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
                    ? '把脑子里缠在一起的想法随手写下来…'
                    : mode === 'long_term_goal'
                      ? '写下想长期推进的目标…'
                      : '写下眼前想推进的那件事…'
                }
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && text.trim()) {
                    e.preventDefault()
                    if (aiReady) void w.begin(mode, text, pace)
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

                <label className="soft-switch">
                  <input
                    type="checkbox"
                    checked={pace === 'ultra_light'}
                    onChange={(e) => setPace(e.target.checked ? 'ultra_light' : 'standard')}
                  />
                  <span className="soft-switch-track">
                    <span className="soft-switch-thumb" />
                  </span>
                  <span>拆更细 · 3 分钟起</span>
                </label>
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
                    disabled={!text.trim()}
                    onClick={() => w.begin(mode, text, pace)}
                  >
                    <Sparkles size={14} />
                    AI 帮我梳理
                  </button>
                </div>
              </div>
            </div>
          )}
        </fieldset>
      )}

      {w.loading && (
        <div role="status" className="flex items-center gap-2.5 pt-1">
          <span className="guard-dot watching" />
          <span className="muted-text">正在帮你拆解步骤…</span>
        </div>
      )}
    </motion.section>
  )
}
