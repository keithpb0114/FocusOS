import { createRoot } from 'react-dom/client'
import { Component, useEffect, useLayoutEffect, useState, useRef, type ReactNode } from 'react'
import { ExecutionPrefs } from './ExecutionPrefs'
import { GoalTree } from './GoalTree'
import {
  DraftEditor,
  HealthSignalBanner,
  Icebreaker,
  ReplanPanel,
  type EditorActions,
} from './PlanCards'
import {
  AnimatePresence,
  motion,
  MotionConfig,
  useSpring,
  useReducedMotion,
  useTransform,
} from 'motion/react'
import {
  X,
  Leaf,
  Settings2,
  Play,
  Pause,
  Check,
  Scissors,
  Minus,
  Square,
  Sun,
  Moon,
  KeyRound,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Layers,
  Plus,
  Maximize2,
  AlertCircle,
  Compass,
  ArrowRight,
  RotateCcw,
  RefreshCw,
  Sparkles,
} from 'lucide-react'
import { useWorkspace, progress, reasons, type Draft } from '../orchestrator/useFocusStore'
import { desktop, resizePill, sendPill, sendCard, subscribeView, simulate } from '../orchestrator/windowSync'
import type { CardView, CardIntent, PillView, PillIntent } from '../orchestrator/distractionGuardController'
import { GuardSettings, GuardSwitch, IdlePauseSettings, Backup } from './GuardSettings'
import { OnboardingTour } from './OnboardingTour'
import './styles.css'

function clock(sec: number) {
  return [Math.floor(sec / 60), sec % 60].map((x) => String(x).padStart(2, '0')).join(':')
}

function Pill({ pill, standalone = false }: { pill: PillView; standalone?: boolean }) {
  const capsuleRef = useRef<HTMLElement>(null)
  const lastHeightRef = useRef(0)
  const send = (action: PillIntent['action']) => sendPill({ id: pill.id, action })

  useLayoutEffect(() => {
    if (!standalone) return
    const el = capsuleRef.current
    if (!el) return
    let rafId = 0
    const sync = () => {
      rafId = 0
      const height = el.getBoundingClientRect().height
      const target = Math.ceil(height) + 10
      if (target > 0 && target !== lastHeightRef.current) {
        lastHeightRef.current = target
        void resizePill(target)
      }
    }
    const schedule = () => {
      if (!rafId) rafId = requestAnimationFrame(sync)
    }
    sync()
    if (typeof ResizeObserver === 'undefined') {
      return () => {
        if (rafId) cancelAnimationFrame(rafId)
      }
    }
    const ro = new ResizeObserver(schedule)
    ro.observe(el)
    return () => {
      ro.disconnect()
      if (rafId) cancelAnimationFrame(rafId)
    }
  }, [standalone, pill.id, pill.mode, pill.title, pill.completed_title, pill.est_minutes, pill.notice])

  return (
    <div className="pill-shell">
      <motion.aside
        ref={capsuleRef}
        key={`${pill.mode}-${pill.id}`}
        initial={{ opacity: 0, y: 8, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.18 }}
        className={`pill-capsule mode-${pill.mode}`}
      >
        {pill.mode === 'next_prompt' ? (
          <>
            <div data-tauri-drag-region className="pill-drag pill-drag-stack" title={pill.title}>
              <div className="pill-done-line" style={{ pointerEvents: 'none' }}>
                <span className="pill-done-badge">
                  <Check size={10} strokeWidth={2.8} />
                </span>
                <span className="truncate">刚完成：{pill.completed_title || '上一步'}</span>
              </div>
              <div className="pill-next-line" style={{ pointerEvents: 'none' }}>
                <span className="pill-title">{pill.title}</span>
                {pill.est_minutes != null && pill.est_minutes > 0 && (
                  <span className="pill-est-chip">约 {pill.est_minutes} 分钟</span>
                )}
              </div>
              {pill.notice && (
                <span className="pill-notice-text" title={pill.notice} style={{ pointerEvents: 'none' }}>
                  {pill.notice}
                </span>
              )}
            </div>

            <div className="flex flex-shrink-0 items-center gap-1.5">
              <button type="button" className="btn btn-primary btn-sm" onClick={() => send('start_next')}>
                <Play size={12} />
                开始下一步
              </button>
              <button type="button" className="btn btn-glass btn-sm" onClick={() => send('dismiss_next')}>
                先休息
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label="回主窗"
                title="回主窗"
                onClick={() => send('main')}
              >
                <Maximize2 size={14} />
              </button>
            </div>
          </>
        ) : pill.mode === 'all_done' ? (
          <>
            <div data-tauri-drag-region className="pill-drag pill-drag-stack" title={pill.completed_title || pill.title}>
              <div className="pill-done-line" style={{ pointerEvents: 'none' }}>
                <span className="pill-done-badge">
                  <Sparkles size={10} />
                </span>
                <span className="text-[13.5px] font-semibold" style={{ color: 'var(--text-1)' }}>
                  这个任务全部完成了
                </span>
              </div>
              <span className="pill-title pill-subtitle" style={{ pointerEvents: 'none' }}>
                刚完成：{pill.completed_title || pill.title}
              </span>
            </div>

            <div className="flex flex-shrink-0 items-center gap-1.5">
              <button type="button" className="btn btn-primary btn-sm" onClick={() => send('main')}>
                回主窗
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => send('dismiss_next')}>
                收起
              </button>
            </div>
          </>
        ) : (
          <>
            <div data-tauri-drag-region className="pill-drag" title={pill.title}>
              <span className="guard-dot watching mt-1 flex-shrink-0 self-start" style={{ pointerEvents: 'none' }} />
              <div className="flex min-w-0 flex-1 flex-col gap-1" style={{ pointerEvents: 'none' }}>
                <span className="pill-title">{pill.title}</span>
                {pill.notice && (
                  <span className="pill-notice-text" title={pill.notice}>
                    {pill.notice}
                  </span>
                )}
              </div>
            </div>

            <span className="font-mono text-sm font-medium tabular-nums flex-shrink-0" style={{ color: 'var(--accent-solid)' }}>
              {clock(pill.seconds)}
            </span>

            <div className="flex flex-shrink-0 items-center gap-1">
              <button type="button" className="btn btn-primary btn-sm" onClick={() => send('complete')}>
                完成
              </button>
              <button type="button" className="btn btn-glass btn-sm" onClick={() => send('stuck')}>
                卡住了
              </button>
              <button type="button" className="icon-btn" aria-label="暂停计时" title="暂停" onClick={() => send('pause')}>
                <Pause size={14} />
              </button>
              <button type="button" className="icon-btn" aria-label="展开主窗" title="展开主窗" onClick={() => send('main')}>
                <Maximize2 size={14} />
              </button>
            </div>
          </>
        )}
      </motion.aside>
    </div>
  )
}

function PillWindow() {
  const [pill, set] = useState<PillView | null>(null)
  useEffect(() => subscribeView<PillView | null>('pill', set), [])
  useEffect(() => {
    document.documentElement.dataset.theme = pill?.theme ?? 'light'
  }, [pill?.theme])
  return pill ? <Pill pill={pill} standalone /> : null
}

function CardWindow() {
  const [card, set] = useState<CardView | null>(null)
  useEffect(() => subscribeView<CardView | null>('card', set), [])
  useEffect(() => {
    document.documentElement.dataset.theme = card?.theme ?? 'light'
  }, [card?.theme])
  return card ? <Pullback view={card} key={card.token} /> : null
}

function Pullback({ view }: { view: CardView }) {
  const send = (action: CardIntent['action'], extra: Partial<CardIntent> = {}) =>
    sendCard({ token: view.token, action, ...extra })

  return (
    <div className="pullback-shell">
      <motion.div
        initial={{ opacity: 0, y: 14, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        className="pullback-glass scroll-area"
      >
        {view.error && (
          <div className="floating-banner m-0">
            <span>{view.error}</span>
          </div>
        )}

        {view.mode === 'split' ? (
          <SplitPanel
            source={view.id}
            step={view}
            loading={!!view.loading}
            activityMessage={view.activity?.message}
            traceSteps={view.traceSteps}
            evidenceWarning={view.evidenceWarning}
            draft={view.draft}
            cancel={() => send('cancel')}
            confirm={(draft, _exit, card) => send('confirm', { card: card ?? draft.card })}
            split={(_, reason) => send('ask', { reason })}
            chooseReason={(reason) => send('reason', { reason })}
            embedded
          />
        ) : (
          <div className="flex flex-1 flex-col justify-between gap-5">
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="focus-meta-pill">
                  <span className="guard-dot on" />
                  FocusOS · 轻提醒
                </span>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="先暂停并收起"
                  onClick={() => send('cancel')}
                >
                  <X size={15} />
                </button>
              </div>
              <h2 className="m-0 pt-2 text-lg font-semibold leading-snug">{view.message}</h2>
              <p className="muted-text m-0 truncate">当前一步：{view.title}</p>
            </div>

            {view.mode === 'choice' ? (
              <div className="flex flex-col gap-2.5">
                <button type="button" className="btn btn-primary btn-lg w-full" onClick={() => send('restore')}>
                  拉我回去继续这一步
                </button>
                <button type="button" className="btn btn-glass w-full" onClick={() => send('stuck')}>
                  <Scissors size={14} />
                  其实刚才那步卡住了，帮我拆小
                </button>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button type="button" className="btn btn-ghost w-full" onClick={() => send('rest')}>
                    先歇 5 分钟
                  </button>
                  <button type="button" className="btn btn-ghost w-full" onClick={() => send('allow')}>
                    这次不算走神
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2.5">
                <button type="button" className="btn btn-primary flex-1" onClick={() => send('resume')}>
                  <Play size={14} />
                  继续这一步
                </button>
                <button type="button" className="btn btn-glass" onClick={() => send('cancel')}>
                  先暂停
                </button>
              </div>
            )}
          </div>
        )}
      </motion.div>
    </div>
  )
}

function Achievement({ seconds, done }: { seconds: number; done: number }) {
  const reduced = useReducedMotion()
  const smooth = useSpring(seconds, { stiffness: 150, damping: 25 })
  useEffect(() => {
    if (reduced) smooth.jump(seconds)
    else smooth.set(seconds)
  }, [seconds, reduced, smooth])
  const label = useTransform(smooth, (n) => clock(Math.round(n)))

  return (
    <span className="inline-flex items-center gap-2 text-[13px] tabular-nums" style={{ color: 'var(--text-2)' }}>
      <Leaf size={14} style={{ color: 'var(--accent-solid)' }} />
      <span>
        今日已专注 <strong style={{ color: 'var(--text-1)', fontWeight: 600 }}><motion.span>{label}</motion.span></strong>
      </span>
      <span style={{ opacity: 0.4 }}>·</span>
      <span>完成 {done} 步</span>
      {done > 0 && (
        <motion.span
          key={done}
          initial={{ scale: 0.4, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 420, damping: 14 }}
          className="inline-flex items-center"
          style={{ color: 'var(--accent-solid)' }}
        >
          <Check size={14} />
        </motion.span>
      )}
    </span>
  )
}

function SplitPanel(
  w: EditorActions & {
    source: string
    taskId?: string
    step: { title: string; stuck_count: number }
    loading: boolean
    activityMessage?: string
    traceSteps?: ReturnType<typeof useWorkspace.getState>['traceSteps']
    evidenceWarning?: string
    draft?: Draft | null
    split: (id: string, reason?: string) => unknown
    chooseReason: (reason: string) => unknown
    onReplanTask?: (taskId: string) => unknown
    embedded?: boolean
  },
) {
  const [reason, choose] = useState('')
  const [extra, setExtra] = useState('')
  const step = w.step

  const content = w.draft ? (
    <DraftEditor
      key={w.draft.id ?? 'draft'}
      draft={w.draft}
      confirm={w.confirm}
      cancel={w.cancel}
      traceSteps={w.traceSteps}
      evidenceWarning={w.evidenceWarning}
      activityMessage={w.activityMessage}
    />
  ) : (
    <div className="flex flex-col gap-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="focus-meta-pill self-start">
            <Scissors size={12} />
            把阻力变小
          </span>
          <h2 className="m-0 pt-1 text-xl font-semibold leading-snug">{step.title}</h2>
        </div>
        <button type="button" className="icon-btn" aria-label="回到原步骤" onClick={w.cancel}>
          <X size={16} />
        </button>
      </div>

      {w.loading ? (
        <div className="flex flex-col gap-4 py-2">
          <span role="status" className="muted-text">
            {w.activityMessage || '正在把这一步拆成 2–3 个极轻的小动作…'}
          </span>
          <div className="split-pieces">
            {[0, 1, 2].map((i) => (
              <motion.div
                key={i}
                className="split-piece"
                animate={{ y: [0, -7, 0], opacity: [0.45, 1, 0.45] }}
                transition={{ duration: 1.35, delay: i * 0.18, repeat: Infinity }}
              />
            ))}
          </div>
        </div>
      ) : step.stuck_count ? (
        <div className="flex flex-col gap-3.5">
          <span className="muted-text">感觉卡在哪一点？选一个最贴近的：</span>
          <div className="flex flex-wrap gap-2">
            {reasons.map((x) => (
              <button
                key={x}
                type="button"
                className="btn btn-glass btn-sm"
                aria-pressed={reason === x}
                onClick={() => {
                  choose(x)
                  w.chooseReason(x)
                }}
              >
                {x}
              </button>
            ))}
          </div>
          <input
            className="field-input"
            placeholder="补充一句细节（可选）"
            value={extra}
            onChange={(e) => setExtra(e.target.value)}
          />
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div>
              {!w.embedded && w.taskId && w.onReplanTask && (
                <button
                  type="button"
                  className="btn btn-glass btn-sm"
                  onClick={() => w.onReplanTask!(w.taskId!)}
                >
                  <RefreshCw size={12.5} />
                  顺手重排剩下几步
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button type="button" className="btn btn-ghost" onClick={w.cancel}>
                回到原步骤
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!reason}
                onClick={() => w.split(w.source, (reason + ' ' + extra).trim())}
              >
                再拆细一点
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            {!w.embedded && w.taskId && w.onReplanTask && (
              <button
                type="button"
                className="btn btn-glass btn-sm"
                onClick={() => w.onReplanTask!(w.taskId!)}
              >
                <RefreshCw size={12.5} />
                顺手重排剩下几步
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="btn btn-ghost" onClick={w.cancel}>
              回到原步骤
            </button>
            <button type="button" className="btn btn-primary" onClick={() => w.split(w.source)}>
              再试一次
            </button>
          </div>
        </div>
      )}
    </div>
  )

  if (w.embedded) return content

  return (
    <motion.section
      layoutId={'step-' + w.source}
      className="glass-card stage-card-compact scroll-area"
    >
      {content}
    </motion.section>
  )
}

function FocusStage() {
  const w = useWorkspace()
  const { data: d } = w
  const [switchOpen, setSwitchOpen] = useState(false)

  const active = d.active_timer_state?.micro_step_id
  const focusTasks = d.tasks.filter((t) => !t.is_deleted && t.is_today_focus)
  const steps = d.micro_steps.filter((s) => !s.is_deleted && s.status !== 'completed')
  const firstStepOf = (taskId: string) => steps.find((s) => s.task_id === taskId)

  const currentStep =
    steps.find((s) => s.id === (active || w.selected)) ?? focusTasks.map((t) => firstStepOf(t.id)).find(Boolean)
  const currentTask = currentStep ? d.tasks.find((t) => t.id === currentStep.task_id) : undefined

  const { duration, done } = progress(w)
  const totalTodaySteps = done + steps.filter((s) => focusTasks.some((t) => t.id === s.task_id)).length
  const pct = totalTodaySteps > 0 ? Math.min(100, Math.round((done / totalTodaySteps) * 100)) : 0

  const isRunning = !!(active && !w.waiting && currentStep?.id === active)
  const isAnyTimerRunning = !!(active && !w.waiting)
  const splitStep = w.source ? d.micro_steps.find((s) => s.id === w.source) : undefined
  const hasPendingTarget = !w.source && !!w.target
  const inReplan = !!(w.replanGoalId || w.replanTaskId || w.replanDraft || w.replanTaskDraft)
  const inW1Flow =
    !w.source && !w.target && !inReplan && (w.composeOpen || !currentStep || !!w.flow || !!w.frame || !!w.draft)
  const stageHealthSignal =
    !isAnyTimerRunning && !inReplan && !inW1Flow && !w.source && !hasPendingTarget && currentTask
      ? (w.healthSignals.find((h) => h.entity === 'task' && h.entity_id === currentTask.id) ??
        (currentTask.goal_id
          ? w.healthSignals.find((h) => h.entity === 'goal' && h.entity_id === currentTask.goal_id)
          : undefined))
      : undefined

  return (
    <div className="stage-container">
      {/* 顶部温润状态浮条（断电恢复检查点） */}
      {w.waiting && active && !w.card && (
        <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} className="floating-banner">
          <span>上次未完成的计时已帮你保留，要接着继续吗？</span>
          <div className="flex items-center gap-2">
            <button type="button" className="btn btn-primary btn-sm" onClick={() => w.start(active)}>
              继续计时
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={w.pause}>
              先保存进度
            </button>
          </div>
        </motion.div>
      )}

      {/* 顶部轻量横幅：有此刻任务且规划箱有待确认展开草案 */}
      {hasPendingTarget && currentStep && (
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          className="floating-banner flex-wrap"
        >
          <span className="inline-flex items-center gap-2">
            <Compass size={15} className="flex-shrink-0" />
            <span>规划箱有待确认的展开草案</span>
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              className="btn btn-glass btn-sm"
              disabled={w.refining}
              onClick={() => w.openPlanner('goals')}
            >
              去查看
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={w.cancel}>
              取消
            </button>
          </div>
        </motion.div>
      )}

      {/* 中央绝对主角：同一时刻只呈现一件事 */}
      <div className="stage-center">
        <AnimatePresence mode="wait">
          {inReplan ? (
            <ReplanPanel key="replan" />
          ) : w.source ? (
            splitStep ? (
              <SplitPanel
                key={'split-' + w.source}
                {...w}
                taskId={splitStep.task_id}
                onReplanTask={w.openReplanTask}
                activityMessage={w.activity?.message}
                step={splitStep}
              />
            ) : (
              <motion.section
                key="split-missing"
                initial={{ opacity: 0, y: 12, scale: 0.985 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.98 }}
                className="glass-card stage-card-compact flex flex-col items-center gap-4 text-center"
              >
                <div className="stage-notice-orb">
                  <AlertCircle size={20} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <h2 className="m-0 text-lg font-semibold">找不到要拆解的步骤</h2>
                  <p className="muted-text m-0 max-w-[360px]">
                    这个步骤可能已被更新或移除，点一下返回即可恢复当前视图。
                  </p>
                </div>
                <button type="button" className="btn btn-primary" onClick={w.cancel}>
                  返回
                </button>
              </motion.section>
            )
          ) : hasPendingTarget && !currentStep ? (
            <motion.section
              key="pending-target"
              initial={{ opacity: 0, y: 12, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.98 }}
              className="glass-card stage-card-compact flex flex-col items-center gap-5 text-center"
            >
              <div className="stage-notice-orb">
                <Compass size={22} />
              </div>
              <div className="flex flex-col gap-1.5">
                <h2 className="m-0 text-xl font-semibold tracking-tight">
                  规划箱里有一份待确认的展开计划
                </h2>
                <p className="muted-text m-0 max-w-[390px]">
                  去规划箱确认后即可开始专注，或者先取消这份展开，回到这里重新开启规划。
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={w.refining}
                  onClick={() => w.openPlanner('goals')}
                >
                  去规划箱查看
                  <ArrowRight size={14} />
                </button>
                <button type="button" className="btn btn-ghost" onClick={w.cancel}>
                  取消这份展开
                </button>
              </div>
            </motion.section>
          ) : inW1Flow ? (
            <Icebreaker
              key="icebreaker"
              onClose={currentStep ? w.closeNewPlanning : undefined}
            />
          ) : (
            currentStep && (
              <motion.section
                key={'step-' + currentStep.id}
                layoutId={'step-' + currentStep.id}
                data-tour-target="stage-card"
                initial={{ opacity: 0, y: 14, scale: 0.985 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -10, scale: 0.98 }}
                className="glass-card stage-card scroll-area flex flex-col items-center gap-6"
              >
                <div className="flex w-full flex-shrink-0 items-center justify-between gap-3">
                  <span className="focus-meta-pill max-w-[70%]">
                    <span className="truncate">{currentTask?.title ?? '此刻聚焦'}</span>
                    <span style={{ opacity: 0.45 }}>·</span>
                    <span className="flex-shrink-0">约 {currentStep.est_minutes} 分钟</span>
                  </span>

                  <button
                    type="button"
                    className="btn btn-new-plan btn-sm"
                    disabled={w.waiting || !!w.target}
                    onClick={() => w.openNewPlanning()}
                  >
                    <Plus size={14} strokeWidth={2.2} />
                    新建规划
                  </button>
                </div>

                <div className="flex w-full min-h-0 flex-col items-center gap-4 py-1">
                  <div className="focus-step-title-wrap scroll-area" title={currentStep.title}>
                    <h1 className="focus-step-title">{currentStep.title}</h1>
                  </div>
                  <div className={`focus-timer-display flex-shrink-0 ${isRunning ? 'running' : ''}`}>
                    {clock(duration(currentStep.id))}
                  </div>
                </div>

                <div className="flex flex-shrink-0 flex-wrap items-center justify-center gap-3">
                  {isRunning ? (
                    <button type="button" className="btn btn-primary btn-lg" onClick={w.pause}>
                      <Pause size={17} />
                      暂停这一步
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-primary btn-lg"
                      onClick={() => w.start(currentStep.id)}
                    >
                      <Play size={17} />
                      {duration(currentStep.id) || w.waiting ? '继续专注' : '开始这一步'}
                    </button>
                  )}

                  <button
                    type="button"
                    className="btn btn-glass"
                    onClick={() => w.complete(currentStep.id)}
                  >
                    <Check size={15} />
                    完成了
                  </button>

                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={w.waiting || !!w.target}
                    onClick={() => w.split(currentStep.id)}
                  >
                    <Scissors size={14} />
                    太难了，再拆小
                  </button>
                </div>

                <div
                  className="flex w-full flex-wrap items-center justify-between gap-3 pt-4"
                  style={{ borderTop: '1px solid var(--divider)' }}
                >
                  <GuardSwitch label="轻提醒 · 走神时轻声拉回" />

                  <div className="flex flex-wrap items-center gap-1.5">
                    {!isAnyTimerRunning && currentTask && currentTask.status === 'active' && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        disabled={w.waiting || !!w.target}
                        onClick={() => w.openReplanTask(currentTask.id)}
                      >
                        <RefreshCw size={12.5} />
                        调整剩余步骤
                      </button>
                    )}

                    {!desktop && (
                      <>
                        {w.guardState === 'watching' && w.data.settings.guard_enabled_default && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => simulate('distraction')}
                          >
                            模拟走神
                          </button>
                        )}
                        {w.guardState === 'watching' && w.data.settings.idle_pause_min > 0 && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => simulate('idle')}
                          >
                            模拟空闲
                          </button>
                        )}
                        {w.guardState === 'idle_paused' && !w.card && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => simulate('returned')}
                          >
                            模拟归来
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </motion.section>
            )
          )}
        </AnimatePresence>

        {/* 自然断点轻健康建议条（计时中绝对隐藏） */}
        <AnimatePresence>
          {stageHealthSignal && (
            <div className="w-full">
              <HealthSignalBanner key={stageHealthSignal.key} signal={stageHealthSignal} compact />
            </div>
          )}
        </AnimatePresence>
      </div>

      {/* 底部极简柔光反馈条 + 多任务轻切换胶囊 */}
      <footer className="stage-footer relative">
        <Achievement seconds={duration()} done={done} />

        <div className="flex items-center gap-3">
          <div className="glow-track hidden sm:block" aria-hidden="true">
            <div className="glow-fill" style={{ width: `${pct}%` }} />
          </div>

          {focusTasks.length > 1 && (
            <div className="relative">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                aria-expanded={switchOpen}
                onClick={() => setSwitchOpen(!switchOpen)}
              >
                <Layers size={13} />
                切换此刻任务（{focusTasks.length}）
                {switchOpen ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
              </button>

              <AnimatePresence>
                {switchOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 8, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 6, scale: 0.97 }}
                    className="glass-card absolute right-0 bottom-11 z-30 flex w-72 flex-col gap-1.5 p-2.5"
                  >
                    {focusTasks.map((t) => {
                      const next = firstStepOf(t.id)
                      const isCurrent = next && currentStep?.id === next.id
                      return (
                        <button
                          key={t.id}
                          type="button"
                          disabled={!next || !!w.source || isCurrent}
                          className="flex w-full flex-col items-start gap-0.5 rounded-xl bg-transparent px-3 py-2 text-left transition hover:bg-black/5 disabled:opacity-55"
                          style={{ color: 'var(--text-1)' }}
                          onClick={() => {
                            if (next) {
                              setSwitchOpen(false)
                              w.closeNewPlanning()
                              void w.start(next.id)
                            }
                          }}
                        >
                          <span className="w-full truncate text-xs font-semibold">{t.title}</span>
                          <span className="subtle-text w-full truncate">
                            {isCurrent ? '正在进行' : next ? next.title : '步骤已全部完成'}
                          </span>
                        </button>
                      )
                    })}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}
        </div>
      </footer>
    </div>
  )
}

function SettingsDrawer() {
  const w = useWorkspace()
  const [keyInput, setKeyInput] = useState('')
  const [disclosureDetailOpen, setDisclosureDetailOpen] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)

  const accepted = w.data.settings.disclosure_accepted
  const currentTheme = w.data.settings.theme

  function close() {
    w.setSettingsOpen(false)
    if (w.page === '设置中心') w.navigate('今日焦点')
  }

  useEffect(() => {
    if (!w.settingsOpen || w.tourOpen) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [w.settingsOpen, w.tourOpen, w.page])

  return (
    <AnimatePresence>
      {w.settingsOpen && !w.tourOpen && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="drawer-scrim"
            onClick={close}
          />
          <motion.aside
            role="dialog"
            aria-label="设置抽屉"
            initial={{ x: '100%', opacity: 0.7 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: '100%', opacity: 0.7 }}
            transition={{ type: 'spring', stiffness: 320, damping: 32 }}
            className="settings-drawer"
          >
            <div className="drawer-header">
              <div className="flex items-center gap-2">
                <Settings2 size={16} style={{ color: 'var(--accent-solid)' }} />
                <h2 className="m-0 text-base font-semibold">设置</h2>
              </div>
              <button type="button" className="icon-btn" aria-label="关闭设置" onClick={close}>
                <X size={16} />
              </button>
            </div>

            <div className="drawer-content scroll-area">
              {/* 1. 外观主题双选（一键切换并同步三窗） */}
              <div className="drawer-section">
                <h3 className="drawer-section-title">
                  {currentTheme === 'dark' ? <Moon size={15} /> : <Sun size={15} />}
                  外观质感
                </h3>
                <div className="theme-choice-grid" role="group" aria-label="界面主题">
                  <button
                    type="button"
                    className="theme-choice-card"
                    aria-pressed={currentTheme === 'light'}
                    onClick={() => w.configure({ theme: 'light' })}
                  >
                    <div className="theme-swatch light-preview">
                      <span className="h-2.5 w-2.5 rounded-full bg-[#256858]" />
                      <span className="h-2 w-10 rounded-full bg-white/90" />
                    </div>
                    <span className="text-[13px] font-medium">晨雾暖玻璃</span>
                    <span className="subtle-text">柔和浅色 · 温和通透</span>
                  </button>

                  <button
                    type="button"
                    className="theme-choice-card"
                    aria-pressed={currentTheme === 'dark'}
                    onClick={() => w.configure({ theme: 'dark' })}
                  >
                    <div className="theme-swatch dark-preview">
                      <span className="h-2.5 w-2.5 rounded-full bg-[#53bea5]" />
                      <span className="h-2 w-10 rounded-full bg-white/15" />
                    </div>
                    <span className="text-[13px] font-medium">静谧深空微光</span>
                    <span className="subtle-text">护眼暗色 · 沉静专注</span>
                  </button>
                </div>

                <div
                  className="flex items-center justify-between gap-2 pt-2"
                  style={{ borderTop: '1px solid var(--divider)' }}
                >
                  <span className="subtle-text">想快速回顾上手方式与轻提醒用法？</span>
                  <button
                    type="button"
                    className="btn btn-glass btn-sm flex-shrink-0"
                    onClick={() => {
                      if (!w.openTour()) close()
                    }}
                  >
                    <Compass size={13} />
                    重看使用引导
                  </button>
                </div>
              </div>

              {/* 2. DeepSeek API Key 与极简联网开关 */}
              <div className="drawer-section">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="drawer-section-title">
                    <KeyRound size={15} />
                    AI 服务设置（DeepSeek）
                  </h3>
                  {w.hasKey && (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={accepted}
                      aria-label="AI 联网"
                      className={`drawer-inline-switch ${accepted ? 'on' : ''}`}
                      title={accepted ? '已开启 AI 联网（点击可临时暂停）' : '已暂停 AI 联网（点击开启）'}
                      onClick={() => w.consent(!accepted)}
                    >
                      <span>AI 联网</span>
                      <span className="topbar-switch-track" aria-hidden="true">
                        <span className="topbar-switch-thumb" />
                      </span>
                    </button>
                  )}
                </div>

                <p className="subtle-text m-0">
                  {w.encrypted ? '已由 Windows 凭据管理器加密存储' : '浏览器开发模式，无加密'}
                </p>

                <div className="flex items-center gap-2">
                  <input
                    type="password"
                    autoComplete="off"
                    aria-label="DeepSeek API Key"
                    className="field-input flex-1"
                    placeholder={w.hasKey ? '已配置 · 输入新 Key 替换' : '输入 DeepSeek API Key，保存即启用'}
                    value={keyInput}
                    onChange={(e) => setKeyInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing && keyInput.trim()) {
                        e.preventDefault()
                        w.saveKey(keyInput.trim())
                        setKeyInput('')
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={!keyInput.trim()}
                    onClick={() => {
                      w.saveKey(keyInput.trim())
                      setKeyInput('')
                    }}
                  >
                    保存
                  </button>
                  {w.hasKey && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => w.saveKey('')}>
                      移除
                    </button>
                  )}
                </div>

                {w.hasKey && !accepted && (
                  <div className="ai-offline-note">
                    已暂停 AI 联网，本地计时照常使用
                  </div>
                )}

                <div className="flex flex-col gap-1.5">
                  <p className="subtle-text m-0 leading-relaxed">
                    保存 Key 会启用 AI 联网；主动使用 AI 及默认开启的「每周自动整理」均可能向 DeepSeek 发送数据并产生 API 费用。{' '}
                    <button
                      type="button"
                      className="inline-detail-link"
                      aria-expanded={disclosureDetailOpen}
                      onClick={() => setDisclosureDetailOpen((v) => !v)}
                    >
                      {disclosureDetailOpen ? '收起详情' : '了解详情'}
                    </button>
                  </p>

                  <AnimatePresence initial={false}>
                    {disclosureDetailOpen && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        className="overflow-hidden"
                      >
                        <div className="disclosure-detail-box">
                          <p className="m-0">
                            开启「AI 联网」并主动调用时，会按当前场景向你配置的 DeepSeek API 发送用户输入、近期对话、精简个人画像、相关沉淀经验与执行偏好、当前任务或目标进展、本次显式附加材料，以及开启「允许 AI 按需查阅资料库」后按需翻阅到的节选（可能产生 API 费用）。
                          </p>
                          <p className="m-0">
                            「每周自动整理」默认开启，满足周期与素材条件时，应用会在启动后的空闲时段自动向 DeepSeek 发送脱敏画像、记忆、活跃目标及近期完成摘要，以及资料库名称与用途备注，<strong className="font-medium" style={{ color: 'var(--text-1)' }}>不会读取文件正文</strong>，同样可能产生 API 费用。
                          </p>
                          <p className="m-0">
                            普通图片可能原样发送（超限时缩放/转码），长图可能分段发送，均不会自动遮盖画面中的敏感信息，发送前请确认不含密码或密钥。基于资料生成的回复、计划与经验仅保存在本机并可能被后续对话引用或随备份导出，随时可编辑或删除；可在下方「我的画像与记忆」关闭「每周自动整理」（关闭后主动调用仍会按需发送上述上下文），或在设置页「AI 服务设置」关闭「AI 联网」（保存 Key 后显示）以停止所有新增外发。
                          </p>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>

              {/* 3. 轻提醒 */}
              <GuardSettings />

              {/* 4. 离开电脑自动暂停（独立功能块） */}
              <IdlePauseSettings />

              {/* 5. 精简执行偏好 */}
              <ExecutionPrefs />

              {/* 5. 高级与本地数据（默认折叠） */}
              <div className="drawer-section">
                <button
                  type="button"
                  className="flex w-full items-center justify-between bg-transparent p-0 text-left"
                  style={{ color: 'var(--text-1)' }}
                  onClick={() => setAdvancedOpen(!advancedOpen)}
                >
                  <span className="drawer-section-title">高级与本地数据</span>
                  {advancedOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                </button>

                <AnimatePresence initial={false}>
                  {advancedOpen && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      className="flex flex-col gap-4 overflow-hidden pt-1"
                    >
                      <Backup clearKey={() => setKeyInput('')} />

                      <div className="flex flex-col gap-2">
                        <div className="flex items-center justify-between">
                          <span className="muted-text font-medium">AI 请求记录（最近 50 条）</span>
                          {w.data.debug_logs.length > 0 && (
                            <button type="button" className="btn btn-ghost btn-sm" onClick={w.clearLogs}>
                              清空日志
                            </button>
                          )}
                        </div>
                        {w.data.debug_logs.length === 0 ? (
                          <p className="subtle-text m-0">暂无调用记录</p>
                        ) : (
                          <div className="logs-list scroll-area">
                            {w.data.debug_logs.map((l) => (
                              <div key={l.id} className="log-row">
                                <div>
                                  {new Date(l.created_at).toLocaleTimeString()} · {l.workflow} #{l.attempt} ·{' '}
                                  {l.local_ms}ms / {l.api_ms}ms · {l.result}
                                </div>
                                {l.trace && (
                                  <div className="log-trace" title={l.trace}>
                                    {l.trace}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-col gap-2">
                        <span className="muted-text font-medium">清空任务与计时</span>
                        {confirmClear ? (
                          <div className="flex flex-col gap-2 rounded-2xl p-3" style={{ background: 'var(--danger-bg)' }}>
                            <span className="text-xs" style={{ color: 'var(--danger-text)' }}>
                              将停止计时并永久删除所有目标、任务、步骤、计时记录及理清思绪聊天记录（保留设置、偏好与跨目标 AI 记忆）。确定继续？
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                className="btn btn-danger btn-sm"
                                onClick={() => {
                                  w.clear()
                                  setConfirmClear(false)
                                }}
                              >
                                确认永久清空
                              </button>
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                onClick={() => setConfirmClear(false)}
                              >
                                取消
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm self-start"
                            onClick={() => setConfirmClear(true)}
                          >
                            清空所有任务与计时记录
                          </button>
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  )
}

function Dashboard() {
  const w = useWorkspace()
  const shellRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    w.init()
    const t = setInterval(w.tick, 1000)
    return () => {
      clearInterval(t)
      w.dispose()
    }
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = w.data.settings.theme
  }, [w.data.settings.theme])

  const guardOn = w.data.settings.guard_enabled_default
  const guardWatching = w.guardState === 'watching' && guardOn
  const hasPendingConsolidation = !!w.data.user_profile.pending_consolidation
  const activeTab = w.page === '目标清单' ? '目标清单' : '今日焦点'
  const fullBleed = !desktop || w.windowMaximized

  return (
    <div className={`window-frame ${fullBleed ? 'maximized' : ''}`}>
      <div ref={shellRef} className={`app-shell ${fullBleed ? 'maximized' : ''}`}>
      {/* 柔和呼吸环境光晕背景 */}
      <div className="ambient-layer" aria-hidden="true">
        <div className="ambient-orb ambient-orb-a" />
        <div className="ambient-orb ambient-orb-b" />
        <div className="ambient-orb ambient-orb-c" />
      </div>

      {/* 一体化无边框顶栏（空白区域支持原生拖拽与双击最大化） */}
      <header className="titlebar" data-tauri-drag-region inert={w.tourOpen}>
        <div className="brand-mark">
          <span className="brand-orb" />
          <span>FocusOS</span>
        </div>

        <nav className="nav-capsule" aria-label="主视图切换">
          {(
            [
              { key: '今日焦点', label: '此刻', tour: undefined },
              { key: '目标清单', label: '规划箱', tour: 'topbar-plan' },
            ] as const
          ).map((item) => {
            const active = activeTab === item.key
            return (
              <button
                key={item.key}
                type="button"
                data-tour-target={item.tour}
                className="nav-pill-btn"
                aria-pressed={active}
                disabled={w.refining}
                title={w.refining ? '正在调整步骤，请等待完成或先取消本次调整' : undefined}
                onClick={() => w.navigate(item.key)}
              >
                {active && <motion.span layoutId="nav-pill-active" className="nav-pill-indicator" />}
                <span>{item.label}</span>
              </button>
            )
          })}
        </nav>

        <div className="titlebar-right">
          <button
            type="button"
            role="switch"
            aria-checked={guardOn}
            aria-label="轻提醒开关"
            data-tour-target="topbar-reminder"
            className={`topbar-switch-btn ${guardOn ? 'on' : ''} ${guardWatching ? 'watching' : ''}`}
            title={guardWatching ? '轻提醒运行中（点击关闭）' : guardOn ? '轻提醒已开启（点击关闭）' : '点击开启轻提醒'}
            onClick={() => w.configure({ guard_enabled_default: !guardOn })}
          >
            <span className="hidden sm:inline">轻提醒</span>
            <span className="topbar-switch-track" aria-hidden="true">
              <span className="topbar-switch-thumb" />
            </span>
          </button>

          <button
            type="button"
            data-tour-target="topbar-settings"
            className="icon-btn relative"
            aria-label={hasPendingConsolidation ? '打开设置（有新的画像与记忆整理建议）' : '打开设置'}
            title={hasPendingConsolidation ? '设置 · 有新的画像与记忆整理建议' : '设置'}
            onClick={() => w.setSettingsOpen(!w.settingsOpen)}
          >
            <Settings2 size={15} />
            {hasPendingConsolidation && <span className="settings-dot-badge" aria-hidden="true" />}
          </button>

          {desktop && (
            <>
              <span className="win-sep" aria-hidden="true" />
              <button
                type="button"
                className="icon-btn"
                aria-label="最小化窗口"
                title="最小化"
                onClick={() => w.minimizeWindow()}
              >
                <Minus size={15} />
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label="切换最大化"
                title="最大化 / 还原"
                onClick={() => w.toggleMaximizeWindow()}
              >
                <Square size={12} />
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label="收进系统托盘"
                title="隐藏到系统托盘"
                onClick={() => w.hideMainWindow()}
              >
                <X size={15} />
              </button>
            </>
          )}
        </div>
      </header>

      {/* 主内容区 */}
      <main className="workspace-body" inert={w.tourOpen}>
        <AnimatePresence>
          {w.error && (
            <motion.div
              role="alert"
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className="floating-banner"
            >
              <span className="inline-flex items-center gap-2">
                <AlertCircle size={15} className="flex-shrink-0" />
                {w.error}
              </span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={w.dismiss}>
                知道了
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {w.ready ? (
          <>
            {!desktop && w.pill && (
              <div className="mx-auto w-full max-w-[620px] px-4 pb-1">
                <Pill pill={w.pill} />
              </div>
            )}
            {w.card &&
              (!desktop ? (
                <div className="mx-auto w-full max-w-[490px] px-4 pb-2">
                  <Pullback key={w.card.token} view={w.card} />
                </div>
              ) : (
                <div className="floating-banner">
                  <span>轻提醒已弹出，请在提醒卡中选择下一步。</span>
                </div>
              ))}

            {activeTab === '目标清单' ? <GoalTree /> : <FocusStage />}
          </>
        ) : (
          <div className="stage-container">
            <div className="stage-center">
              <div className="my-auto flex items-center gap-2.5">
                <span className="guard-dot watching" />
                <span className="muted-text">正在打开专注空间…</span>
              </div>
            </div>
          </div>
        )}
      </main>

      <SettingsDrawer />
      <OnboardingTour shellRef={shellRef} />
      </div>
    </div>
  )
}

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  render() {
    if (!this.state.error) return this.props.children
    const summary = this.state.error.message?.trim() || String(this.state.error)
    const fullBleed = !desktop
    return (
      <div className={`window-frame ${fullBleed ? 'maximized' : ''}`}>
        <div className={`app-shell ${fullBleed ? 'maximized' : ''} error-boundary-shell`}>
          <div className="ambient-layer" aria-hidden="true">
            <div className="ambient-orb ambient-orb-a" />
            <div className="ambient-orb ambient-orb-b" />
          </div>
          <section role="alert" className="glass-card error-boundary-card">
            <div className="stage-notice-orb error">
              <AlertCircle size={22} />
            </div>
            <div className="flex flex-col gap-1.5">
              <h1 className="m-0 text-xl font-semibold tracking-tight">界面遇到一点小异常</h1>
              <p className="muted-text m-0">
                本地任务和计时记录均已保留，刷新界面即可恢复使用。
              </p>
            </div>
            {summary && (
              <div className="error-boundary-summary scroll-area" title={summary}>
                {summary}
              </div>
            )}
            <button type="button" className="btn btn-primary" onClick={() => location.reload()}>
              <RotateCcw size={14} />
              刷新恢复
            </button>
          </section>
        </div>
      </div>
    )
  }
}

const view = new URLSearchParams(location.search).get('window')
if (desktop || view === 'pill' || view === 'pullback') {
  document.documentElement.classList.add('window-float')
}

createRoot(document.getElementById('root')!).render(
  <MotionConfig transition={{ type: 'spring', stiffness: 280, damping: 28 }} reducedMotion="user">
    {view === 'pill' ? (
      <PillWindow />
    ) : view === 'pullback' ? (
      <CardWindow />
    ) : (
      <ErrorBoundary>
        <Dashboard />
      </ErrorBoundary>
    )}
  </MotionConfig>,
)
