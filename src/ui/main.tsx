import { createRoot } from 'react-dom/client'
import { useEffect, useState, useRef } from 'react'
import { ExecutionPrefs } from './ExecutionPrefs'
import { GoalTree } from './GoalTree'
import { DraftEditor, Icebreaker, type EditorActions } from './PlanCards'
import {
  AnimatePresence,
  motion,
  MotionConfig,
  useSpring,
  useReducedMotion,
  useTransform,
} from 'motion/react'
import { X, Focus, Leaf, ListChecks, Settings2, Sparkles, Play, Pause, Check, Scissors } from 'lucide-react'
import { useWorkspace, progress, reasons, type Draft } from '../orchestrator/useFocusStore'
import { desktop, sendPill, sendCard, subscribeView, simulate } from '../orchestrator/windowSync'
import type { CardView, CardIntent, PillView, PillIntent } from '../orchestrator/distractionGuardController'
import { GuardSettings, GuardSwitch, Backup } from './GuardSettings'
import './styles.css'

function Pill({ pill }: { pill: PillView }) {
  const send = (action: PillIntent['action']) => sendPill({ id: pill.id, action })
  return (
    <motion.aside
      key={pill.id}
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex h-16 select-none items-center gap-2 rounded-3xl bg-slate-900/95 px-3 text-sm text-white backdrop-blur"
    >
      <span data-tauri-drag-region className="flex-1 cursor-move truncate py-4" title={pill.title}>
        ⠿　{pill.title}
      </span>
      <span className="font-mono">{clock(pill.seconds)}</span>
      <motion.div className="flex gap-1" initial={{ scale: 0.96 }} whileHover={{ scale: 1.025 }}>
        <button onClick={() => send('complete')}>完成</button>
        <button onClick={() => send('stuck')}>卡住了</button>
        <button onClick={() => send('pause')}>暂停</button>
        <button onClick={() => send('main')}>展开主窗</button>
      </motion.div>
    </motion.aside>
  )
}
function PillWindow() {
  const [pill, set] = useState<PillView | null>(null)
  useEffect(() => subscribeView<PillView | null>('pill', set), [])
  return pill && <Pill pill={pill} />
}
function CardWindow() {
  const [card, set] = useState<CardView | null>(null)
  useEffect(() => subscribeView<CardView | null>('card', set), [])
  return card && <Pullback view={card} key={card.token} />
}
function Pullback({ view }: { view: CardView }) {
  const send = (action: CardIntent['action'], extra: Partial<CardIntent> = {}) =>
    sendCard({ token: view.token, action, ...extra })
  return (
    <motion.div
      initial={{ opacity: 0, x: 14, y: 18 }}
      animate={{ opacity: 1, x: 0, y: 0 }}
      className="stack p-3"
    >
      {view.error && <p className="notice">{view.error}</p>}
      {view.mode === 'split' ? (
        <SplitPanel
          source={view.id}
          step={view}
          loading={!!view.loading}
          draft={view.draft}
          cancel={() => send('cancel')}
          confirm={(draft) => send('confirm', { card: draft.card })}
          split={(_, reason) => send('ask', { reason })}
          chooseReason={(reason) => send('reason', { reason })}
        />
      ) : (
        <section className="focus stack">
          <small>FocusOS · 护航盾</small>
          <h2 className="break-all">{view.message}</h2>
          <p className="truncate">{view.title}</p>
          {view.mode === 'choice' ? (
            <div className="grid gap-2">
              <button className="primary" onClick={() => send('restore')}>
                拉我回去
              </button>
              <button onClick={() => send('stuck')}>其实刚才那步卡住了</button>
              <div className="actions">
                <button onClick={() => send('rest')}>先歇 5 分钟</button>
                <button onClick={() => send('allow')}>本次放行</button>
              </div>
            </div>
          ) : (
            <div className="actions">
              <button className="primary" onClick={() => send('resume')}>
                继续
              </button>
              <button onClick={() => send('cancel')}>先暂停</button>
            </div>
          )}
        </section>
      )}
    </motion.div>
  )
}
function clock(sec: number) {
  return [Math.floor(sec / 60), sec % 60].map((x) => String(x).padStart(2, '0')).join(':')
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
    <span className="inline-flex items-center gap-2 tabular-nums">
      专注 <motion.span>{label}</motion.span> · 完成 {done} 步
      {done > 0 && (
        <motion.span
          key={done}
          initial={{ scale: 0.4, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 420, damping: 12 }}
        >
          <Check />
        </motion.span>
      )}
    </span>
  )
}
function SplitPanel(
  w: EditorActions & {
    source: string
    step: { title: string; stuck_count: number }
    loading: boolean
    draft?: Draft | null
    split: (id: string, reason?: string) => unknown
    chooseReason: (reason: string) => unknown
  },
) {
  const [reason, choose] = useState(''),
    [extra, setExtra] = useState('')
  const step = w.step
  if (w.draft)
    return (
      <section>
        <DraftEditor draft={w.draft} confirm={w.confirm} cancel={w.cancel} />
      </section>
    )
  return (
    <motion.section layoutId={'step-' + w.source} className="focus stack">
      <h2>{step.title}</h2>
      {w.loading ? (
        <>
          <p role="status">正在把这一步变小…</p>
          <div className="pieces">
            {[0, 1, 2].map((i) => (
              <motion.div
                key={i}
                animate={{ y: [0, -6, 0], opacity: [0.5, 1, 0.5] }}
                transition={{ duration: 1.4, delay: i * 0.2, repeat: Infinity }}
              />
            ))}
          </div>
        </>
      ) : step.stuck_count ? (
        <>
          <p>哪里不太顺手？</p>
          <div className="actions">
            {reasons.map((x) => (
              <button
                key={x}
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
          <input placeholder="自由补充（可选）" value={extra} onChange={(e) => setExtra(e.target.value)} />
          <button
            className="primary"
            disabled={!reason}
            onClick={() => w.split(w.source, reason + ' ' + extra)}
          >
            再拆细
          </button>
        </>
      ) : (
        <button onClick={() => w.split(w.source)}>再试一次</button>
      )}
      <button onClick={w.cancel}>回到原步骤</button>
    </motion.section>
  )
}
function Today() {
  const w = useWorkspace(),
    { data: d } = w
  const [open, setOpen] = useState(false)
  const active = d.active_timer_state?.micro_step_id
  const tasks = d.tasks.filter((t) => !t.is_deleted && t.is_today_focus)
  const steps = d.micro_steps.filter((s) => !s.is_deleted && s.status !== 'completed')
  const first = (id: string) => steps.find((s) => s.task_id === id)
  const step =
    steps.find((s) => s.id === (active || w.selected)) ?? tasks.map((t) => first(t.id)).find(Boolean)
  const { duration, done } = progress(w)
  const previous = useRef(w.draft)
  useEffect(() => {
    if (previous.current?.committed && !previous.current.source) setOpen(false)
    previous.current = w.draft
  }, [w.draft])
  return (
    <div className="stack">
      {!d.settings.onboarding_completed && !d.tasks.length && (
        <section className="stack">
          <h2>30 秒体验 · 从一件小事开始</h2>
          <p>
            载入论文、复盘和产品体验三个演示目标。选一步开始，微条会跟着你。护航盾可选，随时能暂停。无需 API
            Key。
          </p>
          <div className="actions">
            <button className="primary" onClick={() => w.onboard(true)}>
              载入 3 个演示目标
            </button>
            <button onClick={() => w.onboard(false)}>跳过</button>
          </div>
        </section>
      )}
      {!w.source && !w.target && (
        <section className="intro stack">
          <div className="between">
            <div>
              <h2>从一小步开始</h2>
              <p>不用想清全部，先做眼前这一点。</p>
            </div>
            <button
              className="primary"
              onClick={() => {
                if (open) w.cancel()
                setOpen(!open)
              }}
            >
              {open ? (
                <>
                  <X />
                  收起
                </>
              ) : (
                <>
                  <Sparkles />
                  帮我起个头
                </>
              )}
            </button>
          </div>
          <AnimatePresence>
            {open && !previous.current?.committed && (
              <motion.div
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.92, y: 22 }}
              >
                <Icebreaker />
              </motion.div>
            )}
          </AnimatePresence>
        </section>
      )}
      {w.waiting && active && !w.card && (
        <div className="actions notice">
          上次计时已保存到检查点，等待继续。<button onClick={() => w.start(active)}>继续</button>
          <button onClick={w.pause}>先结算</button>
        </div>
      )}
      {w.source ? (
        <SplitPanel {...w} step={d.micro_steps.find((s) => s.id === w.source)!} />
      ) : (
        step && (
          <motion.section layoutId={'step-' + step.id} className="focus stack">
            <div className="between">
              <small>当前一步 · 预计 {step.est_minutes} 分钟</small>
              <span className="time">{clock(duration(step.id))}</span>
            </div>
            <h1>{step.title}</h1>
            <GuardSwitch />
            {!desktop && (
              <div className="actions">
                {w.guardState === 'watching' && (
                  <>
                    <button onClick={() => simulate('distraction')}>模拟走神</button>
                    <button onClick={() => simulate('idle')}>模拟空闲</button>
                  </>
                )}
                {w.guardState === 'idle_paused' && !w.card && (
                  <button onClick={() => simulate('returned')}>模拟归来</button>
                )}
              </div>
            )}
            <div className="actions">
              {active && !w.waiting ? (
                <button className="primary" onClick={w.pause}>
                  <Pause />
                  暂停
                </button>
              ) : (
                <button className="primary" onClick={() => w.start(step.id)}>
                  <Play />
                  {duration(step.id) || w.waiting ? '继续' : '开始'}
                </button>
              )}
              <button onClick={() => w.complete(step.id)}>
                <Check />
                完成
              </button>
              <button disabled={open || w.waiting || !!w.target} onClick={() => w.split(step.id)}>
                <Scissors />
                卡住了
              </button>
            </div>
          </motion.section>
        )
      )}
      <motion.section layoutId={!open ? 'ice-to-today' : undefined} className="stack">
        <div className="between">
          <h2>今日焦点</h2>
          <small>推荐 1–3 件</small>
        </div>
        {!tasks.length && <p>这里还空着。可以先梳理一件事，或从目标清单加入。</p>}
        {tasks.map((t) => {
          const s = first(t.id)
          return (
            <div className="between" key={t.id}>
              <div>
                <strong>{t.title}</strong>
                <p>{s?.title ?? '暂无待做步骤'}</p>
              </div>
              {s && (
                <button disabled={!!w.source || active === s.id} onClick={() => w.start(s.id)}>
                  {active === s.id ? '当前步骤' : active ? '切换并开始' : '开始'}
                </button>
              )}
            </div>
          )
        })}
      </motion.section>
      <section className="stack">
        <div className="between">
          <h2>
            <Leaf />
            今日微成就
          </h2>
          <Achievement seconds={duration()} done={done} />
        </div>
        <progress
          max={Math.max(1, done + steps.filter((s) => tasks.some((t) => t.id === s.task_id)).length)}
          value={done}
        />
      </section>
    </div>
  )
}
function Settings() {
  const w = useWorkspace(),
    [key, setKey] = useState(''),
    [sure, ask] = useState(false)
  const accepted = w.data.settings.disclosure_accepted
  return (
    <div className="stack">
      <section className="stack">
        <h2>DeepSeek API Key</h2>
        <p>{w.encrypted ? '已由 Windows 凭据管理器加密存储' : '开发模式，无加密'}</p>
        <div className="row">
          <input
            type="password"
            autoComplete="off"
            aria-label="DeepSeek API Key"
            placeholder={w.hasKey ? '已配置 · 输入新 Key 替换' : '输入 API Key'}
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
          <button
            disabled={!key.trim()}
            onClick={() => {
              w.saveKey(key.trim())
              setKey('')
            }}
          >
            保存
          </button>
          {w.hasKey && <button onClick={() => w.saveKey('')}>移除</button>}
        </div>
        <h2>联网披露</h2>
        <p>
          使用 AI 梳理或再拆细时，输入、问答、目标与任务背景、进度、步骤、卡点和执行偏好将发送给
          DeepSeek，格式有误时可自动重试一次。可能产生 API 费用。撤回后停止后续请求，本地计时仍可使用。
        </p>
        <button className={accepted ? '' : 'primary'} onClick={() => w.consent(!accepted)}>
          {accepted ? '已同意 · 一键撤回' : '同意联网披露'}
        </button>
      </section>
      <section className="stack">
        <div className="between">
          <h2>AI 调试日志 · 最近 50 条</h2>
          <button onClick={w.clearLogs}>清空日志</button>
        </div>
        <div className="logs">
          {w.data.debug_logs.map((l) => (
            <p key={l.id}>
              {new Date(l.created_at).toLocaleString()} · {l.workflow} 第 {l.attempt} 次 · 本地 {l.local_ms}{' '}
              ms / API {l.api_ms} ms · {l.result}
            </p>
          ))}
        </div>
      </section>
      <section className="stack">
        <GuardSettings />
      </section>
      <ExecutionPrefs />
      <Backup clearKey={() => setKey('')} />
      <section className="stack">
        <h2>本地数据</h2>
        {sure ? (
          <>
            <p>将停止计时，永久删除所有任务、步骤和计时记录。保留设置、偏好和日志。确定继续？</p>
            <div className="actions">
              <button
                onClick={() => {
                  w.clear()
                  ask(false)
                }}
              >
                确认永久清空
              </button>
              <button onClick={() => ask(false)}>取消</button>
            </div>
          </>
        ) : (
          <button onClick={() => ask(true)}>清空业务数据</button>
        )}
      </section>
    </div>
  )
}
function Dashboard() {
  const w = useWorkspace()
  useEffect(() => {
    w.init()
    const t = setInterval(w.tick, 1000)
    return () => clearInterval(t)
  }, [])
  return (
    <main className="stack">
      <header className="between">
        <strong>
          <Focus /> FocusOS
        </strong>
        <nav>
          {(['今日焦点', '目标清单', '设置中心'] as const).map((p, i) => {
            const Icon = [Leaf, ListChecks, Settings2][i]
            return (
              <button key={p} aria-pressed={w.page === p} onClick={() => w.navigate(p)}>
                <Icon />
                {p}
              </button>
            )
          })}
        </nav>
      </header>
      {w.error && (
        <div role="alert" className="notice between">
          {w.error}
          <button onClick={w.dismiss}>知道了</button>
        </div>
      )}
      {w.ready ? (
        <>
          {!desktop && w.pill && <Pill pill={w.pill} />}
          {w.card &&
            (!desktop ? (
              <Pullback key={w.card.token} view={w.card} />
            ) : (
              <div className="notice">请在护航拉回卡中选择下一步。</div>
            ))}
          <div hidden={w.page !== '今日焦点'}>
            <Today />
          </div>
          <div hidden={w.page !== '目标清单'}>{(w.page === '目标清单' || w.target) && <GoalTree />}</div>
          {w.page === '设置中心' && <Settings />}
        </>
      ) : (
        <p>正在打开本地数据…</p>
      )}
    </main>
  )
}
const view = new URLSearchParams(location.search).get('window')
if (view === 'pill') document.documentElement.style.background = 'transparent'
createRoot(document.getElementById('root')!).render(
  <MotionConfig transition={{ type: 'spring', stiffness: 260, damping: 28 }} reducedMotion="user">
    {view === 'pill' ? <PillWindow /> : view === 'pullback' ? <CardWindow /> : <Dashboard />}
  </MotionConfig>,
)
