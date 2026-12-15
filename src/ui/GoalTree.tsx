import { useState } from 'react'
import { Check, Plus, Trash2 } from 'lucide-react'
import { motion } from 'motion/react'
import { useWorkspace } from '../orchestrator/useFocusStore'
import { DraftEditor } from './PlanCards'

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

function Remove({ parent, id }: { parent: 'goal' | 'stage' | 'task'; id: string }) {
  const change = useWorkspace((w) => w.change)
  const [sure, ask] = useState(false)
  return sure ? (
    <div className="actions">
      <small>一并删除下级内容？已投入时长会保留。</small>
      <button onClick={() => change({ kind: 'delete_parent', parent, id })}>确认删除</button>
      <button onClick={() => ask(false)}>取消</button>
    </div>
  ) : (
    <button aria-label="删除此项" onClick={() => ask(true)}>
      <Trash2 />
    </button>
  )
}
function Background({ value, save }: { value: string; save: (title: string) => void }) {
  return (
    <textarea
      aria-label="编辑背景"
      key={value}
      placeholder="补充背景…"
      maxLength={300}
      defaultValue={value}
      onBlur={(e) => {
        if (e.target.value !== value) save(e.target.value)
      }}
    />
  )
}
export function GoalTree() {
  const w = useWorkspace(),
    d = w.data
  function tasks(goal: string | null, stage: string | null = null) {
    return d.tasks
      .filter((t) => !t.is_deleted && t.goal_id === goal && t.stage_id === stage)
      .map((t) => (
        <section className="stack" key={t.id}>
          <div className="row">
            <Title value={t.title} save={(title) => w.change({ kind: 'task_title', id: t.id, title })} />
            <Remove parent="task" id={t.id} />
            {t.status === 'pending_split' && t.goal_id ? (
              <button onClick={() => w.expand(t.goal_id!, t.stage_id ?? '', t.id)}>帮我拆解</button>
            ) : (
              <button onClick={() => w.change({ kind: 'focus', id: t.id, value: !t.is_today_focus })}>
                {t.is_today_focus ? '移出今日' : '加入今日焦点'}
              </button>
            )}
          </div>
          <Background
            value={t.background_summary}
            save={(title) => w.change({ kind: 'task_background', id: t.id, title })}
          />
          {w.data.micro_steps
            .filter((s) => s.task_id === t.id && !s.is_deleted)
            .map((s) => (
              <div className="row" key={s.id}>
                <small>{s.est_minutes} 分</small>
                <Title value={s.title} save={(title) => w.change({ kind: 'step_title', id: s.id, title })} />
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
          {t.status !== 'pending_split' && (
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
          )}
        </section>
      ))
  }
  if (w.target && (w.loading || w.draft))
    return (
      <motion.section className="stack" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
        {w.draft ? (
          <DraftEditor draft={w.draft} confirm={w.confirm} cancel={w.cancel} />
        ) : (
          <>
            <p>正在拆解这一项…</p>
            <button onClick={w.cancel}>取消</button>
          </>
        )}
      </motion.section>
    )
  return (
    <div className="stack">
      {d.goals
        .filter((g) => !g.is_deleted)
        .map((g) => (
          <section className="stack" key={g.id}>
            <div className="row">
              <strong>目标</strong>
              <Title value={g.title} save={(title) => w.change({ kind: 'goal', id: g.id, title })} />
              <Remove parent="goal" id={g.id} />
            </div>
            <Background
              value={g.background_summary}
              save={(title) => w.change({ kind: 'goal_background', id: g.id, title })}
            />
            {d.stages
              .filter((s) => !s.is_deleted && s.goal_id === g.id)
              .sort((a, b) => a.sort_order - b.sort_order)
              .map((s) => (
                <div className="stack border-l-2 border-teal-100 pl-4" key={s.id}>
                  <div className="row">
                    <small>阶段 {s.sort_order + 1}</small>
                    <Title
                      value={s.title}
                      save={(title) => w.change({ kind: 'stage_title', id: s.id, title })}
                    />
                    {s.status === 'unexpanded' && (
                      <button onClick={() => w.expand(g.id, s.id)}>帮我拆解</button>
                    )}
                    <Remove parent="stage" id={s.id} />
                  </div>
                  {tasks(g.id, s.id)}
                </div>
              ))}
            {tasks(g.id)}
          </section>
        ))}
      <h2>日常零散</h2>
      {tasks(null)}
    </div>
  )
}
