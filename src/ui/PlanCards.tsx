import { useState } from 'react'
import { motion } from 'motion/react'
import { useWorkspace, type Draft, type W1, type Skeleton } from '../orchestrator/useFocusStore'

const labels = { single_task: '眼前一件事', brain_dump: '脑子很乱', long_term_goal: '长期大目标' }
const modes = Object.keys(labels) as W1['mode'][]

function SkeletonEditor({ value }: { value: Skeleton }) {
  const [card, set] = useState(value)
  const refine = useWorkspace((w) => w.refine)
  return (
    <>
      <h2>目标骨架 · 选一个主攻阶段</h2>
      <input
        aria-label="目标标题"
        value={card.title}
        onChange={(e) => set({ ...card, title: e.target.value })}
      />
      <textarea
        aria-label="目标背景"
        maxLength={300}
        value={card.background_summary}
        onChange={(e) => set({ ...card, background_summary: e.target.value })}
      />
      {card.stages.map((stage, i) => (
        <div key={i} className="row">
          <button
            aria-pressed={card.recommended_stage_index === i}
            onClick={() => set({ ...card, recommended_stage_index: i })}
          >
            {card.recommended_stage_index === i ? '主攻' : '选为主攻'}
          </button>
          <input
            aria-label={'阶段' + (i + 1)}
            value={stage.title}
            onChange={(e) =>
              set({ ...card, stages: card.stages.map((x, j) => (i === j ? { title: e.target.value } : x)) })
            }
          />
        </div>
      ))}
      <button
        className="primary"
        disabled={!card.title.trim() || card.stages.some((s) => !s.title.trim())}
        onClick={() => refine(card)}
      >
        确认骨架，继续细化（暂不保存）
      </button>
    </>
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
      {card.type === 'goal_detail_card' ? (
        card.tasks.map((t, i) => (
          <div key={i} className="stack">
            <small>{t.steps ? '首选任务 · 下方是它的第一组步骤' : '待拆任务'}</small>
            <input
              aria-label={'任务' + (i + 1)}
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
              placeholder="任务背景"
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
        ))
      ) : card.type === 'action_card' ? (
        <>
          <input
            aria-label="任务标题"
            value={card.title}
            onChange={(e) => edit({ ...card, title: e.target.value })}
          />
          <textarea
            aria-label="任务背景"
            maxLength={300}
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
      {steps.map((step, i) => (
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
            onChange={(e) => changeStep(i, { title: e.target.value })}
          />
          <input
            aria-label="预计分钟"
            type="number"
            min={min}
            max={max}
            value={step.est_minutes || ''}
            onChange={(e) => changeStep(i, { est_minutes: Number(e.target.value) })}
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
export function Icebreaker() {
  const w = useWorkspace()
  const [mode, setMode] = useState<W1['mode']>('single_task')
  const [text, setText] = useState(''),
    [answer, setAnswer] = useState('')
  const [override, setPace] = useState<W1['pace']>()
  const pace = override ?? w.data.execution_preferences.step_mode
  const f = w.frame
  async function reply(value: string, skip = false) {
    await w.answer(value, skip)
    if (useWorkspace.getState().frame !== f) setAnswer('')
  }
  if (w.target) return null
  return (
    <div className="stack">
      <motion.div
        layoutId={w.draft ? 'ice-to-today' : undefined}
        key={w.flow?.history.length + ':' + f?.type}
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
      >
        {w.draft ? (
          <DraftEditor draft={w.draft} confirm={w.confirm} cancel={w.cancel} />
        ) : (
          <fieldset className="stack" disabled={w.loading}>
            {f?.type === 'skeleton_card' ? (
              <SkeletonEditor value={f} />
            ) : f?.type === 'question' ? (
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
                  {modes
                    .filter((m) => m !== w.flow?.mode)
                    .map((m) => (
                      <button
                        key={m}
                        onClick={async () => {
                          await w.switchFlow(answer, m)
                          if (useWorkspace.getState().frame !== f) setAnswer('')
                        }}
                      >
                        切换到{labels[m]}
                      </button>
                    ))}
                </div>
              </>
            ) : f?.type === 'brain_dump_pick' ? (
              <>
                <h2>先挑一件想做的</h2>
                {f.items.map((x) => (
                  <div className="between" key={x}>
                    <strong>{x}</strong>
                    <div className="actions">
                      <button onClick={() => w.pick(x, 'single_task')}>眼前一件事</button>
                      <button onClick={() => w.pick(x, 'long_term_goal')}>长期大目标</button>
                    </div>
                  </div>
                ))}
              </>
            ) : (
              <>
                <div className="actions">
                  {modes.map((m) => (
                    <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>
                      {labels[m]}
                    </button>
                  ))}
                </div>
                <textarea
                  autoFocus
                  placeholder={
                    mode === 'brain_dump' ? '把脑子里的待办都放在这里…' : '想做什么？哪怕只有一个念头。'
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
                  <button
                    className="primary"
                    disabled={!text.trim()}
                    onClick={() => w.begin(mode, text, pace)}
                  >
                    帮我梳理
                  </button>
                </div>
              </>
            )}
          </fieldset>
        )}
      </motion.div>
      {w.loading && <p role="status">正在梳理，一会儿就好…</p>}
    </div>
  )
}
