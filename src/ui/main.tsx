import { createRoot } from 'react-dom/client'
import { useEffect, useState, useRef } from 'react'
import { motion, MotionConfig } from 'motion/react'
import {
  X,
  Focus,
  Leaf,
  ListChecks,
  Settings2,
  Sparkles,
  Play,
  Pause,
  Check,
  Scissors,
  Plus,
  Trash2,
} from 'lucide-react'
import { useWorkspace, progress, reasons, type Draft, type W1 } from '../orchestrator/useFocusStore'
import { desktop, sendPill, sendCard, subscribeView, simulate } from '../orchestrator/windowSync'
import type { CardView, CardIntent, PillView, PillIntent } from '../orchestrator/distractionGuardController'
import { GuardSettings, GuardSwitch, Backup } from './GuardSettings'
import './styles.css'

function Pill({ pill }: { pill: PillView }) {
  const send = (action: PillIntent['action']) => sendPill({ id: pill.id, action })
  return (
    <aside className="flex h-16 select-none items-center gap-2 rounded-3xl bg-slate-900/95 px-3 text-sm text-white backdrop-blur">
      <span data-tauri-drag-region className="flex-1 cursor-move truncate py-4" title={pill.title}>
        ⠿　{pill.title}
      </span>
      <span className="font-mono">{clock(pill.seconds)}</span>
      <button onClick={() => send('complete')}>完成</button>
      <button onClick={() => send('stuck')}>卡住了</button>
      <button onClick={() => send('pause')}>暂停</button>
      <button onClick={() => send('main')}>展开主窗</button>
    </aside>
  )
}
function PillWindow() {
  const [pill, set] = useState<PillView | null>(null)
  useEffect(() => subscribeView<PillView>('pill', set), [])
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
    <div className="stack p-3">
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
    </div>
  )
}
function clock(sec: number) {
  return [Math.floor(sec / 60), sec % 60].map((x) => String(x).padStart(2, '0')).join(':')
}
type EditorActions = Pick<ReturnType<typeof useWorkspace.getState>, 'confirm' | 'cancel'>
function DraftEditor({ draft, confirm, cancel }: { draft: Draft } & EditorActions) {
  const [card, edit] = useState(draft.card)
  const split = card.type === 'split_card'
  const min = split ? 2 : draft.mode === 'standard' ? 5 : 3,
    max = split ? 5 : 15
  const [saving, setSaving] = useState(false)
  async function save(exit?: 'start' | 'today' | 'later') {
    draft.card = card
    setSaving(true)
    await confirm(draft, exit)
    setSaving(false)
  }
  return (
    <fieldset disabled={saving} className="stack">
      <h2>{split ? '换成几个小动作' : '确认行动草案'}</h2>
      <p>
        可以直接改。确认前不会写入计划，每步 {min}–{max} 分钟。
      </p>
      {card.type === 'action_card' ? (
        <>
          <input
            aria-label="任务标题"
            value={card.title}
            onChange={(e) => edit({ ...card, title: e.target.value })}
          />
          <textarea
            aria-label="任务背景"
            placeholder="任务背景（可选）"
            value={card.background_summary}
            onChange={(e) => edit({ ...card, background_summary: e.target.value })}
          />
        </>
      ) : (
        card.background_patch !== undefined && (
          <input
            aria-label="补充背景"
            value={card.background_patch}
            onChange={(e) => edit({ ...card, background_patch: e.target.value })}
          />
        )
      )}
      {card.steps.map((step, i) => (
        <motion.div
          key={i}
          layoutId={split && i === 0 ? 'step-' + draft.source : undefined}
          className="row fragment"
          initial={i ? { opacity: 0, y: -24 } : false}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: i * 0.08, type: 'spring', damping: 22 }}
        >
          <span>{i + 1}</span>
          <input
            aria-label={'步骤' + (i + 1)}
            value={step.title}
            onChange={(e) =>
              edit({
                ...card,
                steps: card.steps.map((s, j) => (i === j ? { ...s, title: e.target.value } : s)),
              })
            }
          />
          <input
            aria-label="预计分钟"
            type="number"
            min={min}
            max={max}
            value={step.est_minutes || ''}
            onChange={(e) =>
              edit({
                ...card,
                steps: card.steps.map((s, j) =>
                  i === j ? { ...s, est_minutes: Number(e.target.value) } : s,
                ),
              })
            }
          />
          分钟
        </motion.div>
      ))}
      <div className="actions">
        {split ? (
          <button className="primary" onClick={() => save()}>
            确认替换
          </button>
        ) : (
          <>
            <button className="primary" onClick={() => save('start')}>
              立刻开始第一步
            </button>
            <button onClick={() => save('today')}>排入今日焦点</button>
            <button onClick={() => save('later')}>先存着</button>
          </>
        )}
        <button onClick={cancel}>{split ? '取消，回到原步骤' : '取消'}</button>
      </div>
    </fieldset>
  )
}
function Icebreaker() {
  const w = useWorkspace()
  const [mode, setMode] = useState<W1['mode']>('single_task')
  const [text, setText] = useState(''),
    [answer, setAnswer] = useState('')
  const [pace, setPace] = useState<W1['pace']>('standard')
  const f = w.frame
  async function reply(value: string, skip = false) {
    await w.answer(value, skip)
    if (useWorkspace.getState().frame !== f) setAnswer('')
  }
  if (w.draft) return <DraftEditor draft={w.draft} confirm={w.confirm} cancel={w.cancel} />
  return (
    <div className="stack">
      <fieldset className="stack" disabled={w.loading}>
        {f?.type === 'question' ? (
          <>
            <h2>{f.question}</h2>
            <div className="actions">
              {f.options.map((o) => (
                <button key={o} onClick={() => reply(o)}>
                  {o}
                </button>
              ))}
            </div>
            <div className="row">
              <input
                placeholder="也可以自己说…"
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
              />
              <button disabled={!answer.trim()} onClick={() => reply(answer)}>
                继续
              </button>
            </div>
            <div className="actions">
              <button onClick={() => reply(answer, true)}>不用问了，先出草案</button>
              <button
                onClick={async () => {
                  await w.switchFlow(answer)
                  if (useWorkspace.getState().frame !== f) setAnswer('')
                }}
              >
                切换到{w.flow?.mode === 'brain_dump' ? '眼前一件事' : '脑子很乱'}
              </button>
            </div>
          </>
        ) : f?.type === 'brain_dump_pick' ? (
          <>
            <h2>先挑一件想做的</h2>
            {f.items.map((x) => (
              <button key={x} onClick={() => w.pick(x)}>
                {x}
              </button>
            ))}
          </>
        ) : (
          <>
            <div className="actions">
              {(['single_task', 'brain_dump'] as const).map((m) => (
                <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>
                  {m === 'single_task' ? '眼前一件事' : '脑子很乱'}
                </button>
              ))}
              <button disabled>长期大目标 · M3</button>
            </div>
            <textarea
              autoFocus
              placeholder={
                mode === 'single_task' ? '想做什么？哪怕只有一个念头。' : '把脑子里的待办都放在这里…'
              }
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <div className="actions">
              <label>
                <input
                  type="checkbox"
                  checked={pace === 'ultra_light'}
                  onChange={(e) => setPace(e.target.checked ? 'ultra_light' : 'standard')}
                />{' '}
                轻一点 · 从 3 分钟起
              </label>
              <button className="primary" disabled={!text.trim()} onClick={() => w.begin(mode, text, pace)}>
                帮我梳理
              </button>
            </div>
          </>
        )}
      </fieldset>
      {w.loading && <p role="status">正在梳理，一会儿就好…</p>}
    </div>
  )
}
function SplitPanel(
  w: EditorActions & {
    source: string
    step: { title: string; stuck_count: number }
    loading: boolean
    draft?: Draft | null
    split: (id: string, reason?: string) => unknown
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
              <button key={x} aria-pressed={reason === x} onClick={() => choose(x)}>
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
  const tasks = d.tasks.filter((t) => t.is_today_focus)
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
      {!w.source && (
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
          {open && <Icebreaker />}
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
              <button disabled={open || w.waiting} onClick={() => w.split(step.id)}>
                <Scissors />
                卡住了
              </button>
            </div>
          </motion.section>
        )
      )}
      <section className="stack">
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
      </section>
      <section className="stack">
        <div className="between">
          <h2>
            <Leaf />
            今日微成就
          </h2>
          <span>
            专注 {clock(duration())} · 完成 {done} 步
          </span>
        </div>
        <progress
          max={Math.max(1, done + steps.filter((s) => tasks.some((t) => t.id === s.task_id)).length)}
          value={done}
        />
      </section>
    </div>
  )
}
function Title({ value, save }: { value: string; save: (title: string) => void }) {
  return (
    <input
      className="inline"
      key={value}
      defaultValue={value}
      aria-label="编辑标题"
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
      onBlur={(e) => {
        const title = e.target.value.trim()
        if (title && title !== value) save(title)
        else e.target.value = value
      }}
    />
  )
}
function List() {
  const w = useWorkspace()
  return (
    <div className="stack">
      <h1>日常零散</h1>
      {!w.data.tasks.length && <p>确认过的任务会留在这里。</p>}
      {w.data.tasks.map((t) => (
        <section className="stack" key={t.id}>
          <div className="row">
            <Title value={t.title} save={(title) => w.change({ kind: 'task_title', id: t.id, title })} />
            <button onClick={() => w.change({ kind: 'focus', id: t.id, value: !t.is_today_focus })}>
              {t.is_today_focus ? '移出今日' : '加入今日焦点'}
            </button>
          </div>
          {t.background_summary && <p>{t.background_summary}</p>}
          {w.data.micro_steps
            .filter((s) => s.task_id === t.id && !s.is_deleted)
            .map((s) => (
              <div className="row" key={s.id}>
                <small>{s.est_minutes} 分</small>
                <Title
                  value={s.title}
                  save={(title) => w.change({ kind: 'step_title', id: s.id, title })}
                />
                {s.status === 'completed' ? (
                  <Check />
                ) : (
                  <button disabled={!!w.source} onClick={() => w.start(s.id)}>
                    {s.status === 'running' ? '回到当前' : '开始'}
                  </button>
                )}
                <button
                  disabled={w.source === s.id}
                  aria-label="删除步骤"
                  onClick={() => w.change({ kind: 'delete', id: s.id })}
                >
                  <Trash2 />
                </button>
              </div>
            ))}
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault()
              const form = e.currentTarget,
                title = String(new FormData(form).get('title')).trim()
              if (title) {
                w.add(t.id, title)
                form.reset()
              }
            }}
          >
            <input name="title" placeholder="手动加一步…" />
            <button>
              <Plus />
              添加
            </button>
          </form>
        </section>
      ))}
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
          使用 AI 梳理或再拆细时，输入、问答、任务背景、步骤和卡点将发送给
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
    <MotionConfig transition={{ type: 'spring', stiffness: 260, damping: 28 }} reducedMotion="user">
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
            {w.page === '目标清单' && <List />}
            {w.page === '设置中心' && <Settings />}
          </>
        ) : (
          <p>正在打开本地数据…</p>
        )}
      </main>
    </MotionConfig>
  )
}
const view = new URLSearchParams(location.search).get('window')
if (view === 'pill') document.documentElement.style.background = 'transparent'
createRoot(document.getElementById('root')!).render(
  view === 'pill' ? <PillWindow /> : view === 'pullback' ? <CardWindow /> : <Dashboard />,
)
