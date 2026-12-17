import { useState } from 'react'
import {
  Check,
  Plus,
  Trash2,
  Play,
  Sparkles,
  ChevronDown,
  ChevronRight,
  Pencil,
  Star,
} from 'lucide-react'
import { motion, AnimatePresence } from 'motion/react'
import { useWorkspace } from '../orchestrator/useFocusStore'
import { DraftEditor } from './PlanCards'

function InlineEdit({
  value,
  onSave,
  onCancel,
  multiline = false,
  placeholder,
  maxLength,
}: {
  value: string
  onSave: (next: string) => void
  onCancel: () => void
  multiline?: boolean
  placeholder?: string
  maxLength?: number
}) {
  const [draft, setDraft] = useState(value)

  function commit() {
    const trimmed = draft.trim()
    if (multiline) {
      if (draft !== value) onSave(draft)
    } else if (trimmed && trimmed !== value) {
      onSave(trimmed)
    }
    onCancel()
  }

  if (multiline) {
    return (
      <div className="flex flex-col gap-2">
        <textarea
          autoFocus
          className="field-textarea"
          placeholder={placeholder}
          maxLength={maxLength}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onCancel()
          }}
        />
      </div>
    )
  }

  return (
    <input
      autoFocus
      className="field-input flex-1"
      value={draft}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
        if (e.key === 'Escape') onCancel()
      }}
    />
  )
}

function ConfirmDelete({
  parent,
  id,
  label = '删除此项',
}: {
  parent: 'goal' | 'stage' | 'task'
  id: string
  label?: string
}) {
  const change = useWorkspace((w) => w.change)
  const [sure, ask] = useState(false)

  if (!sure) {
    return (
      <button type="button" className="icon-btn danger" aria-label={label} onClick={() => ask(true)}>
        <Trash2 size={14} />
      </button>
    )
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="subtle-text">同时删除里面的内容？（已专注时长会保留）</span>
      <button
        type="button"
        className="btn btn-danger btn-sm"
        onClick={() => change({ kind: 'delete_parent', parent, id })}
      >
        确认
      </button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => ask(false)}>
        取消
      </button>
    </div>
  )
}

function TaskCard({ taskId }: { taskId: string }) {
  const w = useWorkspace()
  const task = w.data.tasks.find((t) => t.id === taskId)
  const [expanded, setExpanded] = useState(false)
  const [editingTitle, setEditingTitle] = useState(false)
  const [editingBg, setEditingBg] = useState(false)
  const [editingStepId, setEditingStepId] = useState<string | null>(null)
  const [confirmDeleteStepId, setConfirmDeleteStepId] = useState<string | null>(null)
  const [addingStep, setAddingStep] = useState(false)
  const [newStep, setNewStep] = useState('')

  if (!task || task.is_deleted) return null

  const steps = w.data.micro_steps.filter((s) => s.task_id === task.id && !s.is_deleted)
  const doneCount = steps.filter((s) => s.status === 'completed').length
  const nextStep = steps.find((s) => s.status !== 'completed')
  const pendingSplit = task.status === 'pending_split'

  return (
    <div className="plan-item-card flex flex-col gap-3">
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          className="icon-btn"
          aria-label={expanded ? '收起任务详情' : '展开任务详情'}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        </button>

        <div className="min-w-0 flex-1">
          {editingTitle ? (
            <InlineEdit
              value={task.title}
              onSave={(title) => w.change({ kind: 'task_title', id: task.id, title })}
              onCancel={() => setEditingTitle(false)}
            />
          ) : (
            <button
              type="button"
              className="flex w-full items-center gap-2 bg-transparent p-0 text-left"
              style={{ color: 'var(--text-1)' }}
              onClick={() => setExpanded(!expanded)}
            >
              <span className="truncate text-[15px] font-medium">{task.title}</span>
              {task.is_today_focus && (
                <span
                  className="inline-flex flex-shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
                  style={{ background: 'var(--accent-soft)', color: 'var(--accent-solid)' }}
                >
                  <Star size={10} />
                  今日焦点
                </span>
              )}
              {pendingSplit ? (
                <span className="subtle-text flex-shrink-0">待拆解</span>
              ) : (
                <span className="subtle-text flex-shrink-0">
                  {doneCount}/{steps.length} 步
                </span>
              )}
            </button>
          )}
        </div>

        <div className="flex flex-shrink-0 items-center gap-1">
          {pendingSplit && task.goal_id ? (
            <button
              type="button"
              className="btn btn-glass btn-sm"
              onClick={() => w.expand(task.goal_id!, task.stage_id ?? '', task.id)}
            >
              <Sparkles size={13} />
              拆解步骤
            </button>
          ) : (
            <>
              {nextStep && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={!!w.source}
                  onClick={() => w.start(nextStep.id)}
                >
                  <Play size={12} />
                  {nextStep.status === 'running' ? '回到此刻' : '开始'}
                </button>
              )}
              <button
                type="button"
                className="icon-btn"
                title={task.is_today_focus ? '移出今日焦点' : '加入今日焦点'}
                aria-label={task.is_today_focus ? '移出今日焦点' : '加入今日焦点'}
                onClick={() => w.change({ kind: 'focus', id: task.id, value: !task.is_today_focus })}
              >
                <Star
                  size={14}
                  fill={task.is_today_focus ? 'currentColor' : 'none'}
                  style={task.is_today_focus ? { color: 'var(--accent-solid)' } : undefined}
                />
              </button>
            </>
          )}
          <button
            type="button"
            className="icon-btn"
            aria-label="编辑任务标题"
            onClick={() => {
              setExpanded(true)
              setEditingTitle(true)
            }}
          >
            <Pencil size={13} />
          </button>
          <ConfirmDelete parent="task" id={task.id} label="删除任务" />
        </div>
      </div>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden"
          >
            <div className="flex flex-col gap-2 pl-8 pt-1">
              {editingBg ? (
                <InlineEdit
                  multiline
                  maxLength={300}
                  placeholder="补充一点任务背景（可选）…"
                  value={task.background_summary}
                  onSave={(title) => w.change({ kind: 'task_background', id: task.id, title })}
                  onCancel={() => setEditingBg(false)}
                />
              ) : (
                <button
                  type="button"
                  className="self-start rounded-lg bg-transparent px-1 py-0.5 text-left text-xs transition hover:opacity-80"
                  style={{ color: 'var(--text-3)' }}
                  onClick={() => setEditingBg(true)}
                >
                  {task.background_summary ? task.background_summary : '+ 添加背景备注'}
                </button>
              )}

              {steps.map((s) => (
                <div key={s.id} className="plan-step-row">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span
                      className="inline-flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full"
                      style={{
                        background: s.status === 'completed' ? 'var(--accent-soft)' : 'var(--surface-subtle)',
                        color: s.status === 'completed' ? 'var(--accent-solid)' : 'var(--text-3)',
                      }}
                    >
                      {s.status === 'completed' ? <Check size={12} /> : <span className="h-1.5 w-1.5 rounded-full bg-current" />}
                    </span>

                    {editingStepId === s.id ? (
                      <InlineEdit
                        value={s.title}
                        onSave={(title) => w.change({ kind: 'step_title', id: s.id, title })}
                        onCancel={() => setEditingStepId(null)}
                      />
                    ) : (
                      <span
                        className={`min-w-0 flex-1 truncate text-sm ${s.status === 'completed' ? 'line-through opacity-55' : ''}`}
                      >
                        {s.title}
                      </span>
                    )}
                    <span className="subtle-text flex-shrink-0">{s.est_minutes} 分</span>
                  </div>

                  <div
                    className={`flex flex-shrink-0 items-center gap-1 ${
                      confirmDeleteStepId === s.id ? '' : 'hover-actions'
                    }`}
                  >
                    {confirmDeleteStepId === s.id ? (
                      <>
                        <span className="subtle-text">确认删除？（保留时长）</span>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          disabled={w.source === s.id}
                          onClick={() => {
                            setConfirmDeleteStepId(null)
                            w.change({ kind: 'delete', id: s.id })
                          }}
                        >
                          确认
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => setConfirmDeleteStepId(null)}
                        >
                          取消
                        </button>
                      </>
                    ) : (
                      <>
                        {s.status !== 'completed' && (
                          <button
                            type="button"
                            className="btn btn-glass btn-sm"
                            disabled={!!w.source}
                            onClick={() => w.start(s.id)}
                          >
                            {s.status === 'running' ? '回到此刻' : '开始'}
                          </button>
                        )}
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label="编辑步骤"
                          onClick={() => setEditingStepId(s.id)}
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn danger"
                          disabled={w.source === s.id}
                          aria-label="删除步骤"
                          onClick={() => setConfirmDeleteStepId(s.id)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}

              {!pendingSplit && (
                <div className="pt-1">
                  {addingStep ? (
                    <form
                      className="flex items-center gap-2"
                      onSubmit={(e) => {
                        e.preventDefault()
                        const trimmed = newStep.trim()
                        if (trimmed) {
                          w.add(task.id, trimmed)
                          setNewStep('')
                          setAddingStep(false)
                        }
                      }}
                    >
                      <input
                        autoFocus
                        className="field-input flex-1"
                        placeholder="写下新的一小步…"
                        value={newStep}
                        onChange={(e) => setNewStep(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            setNewStep('')
                            setAddingStep(false)
                          }
                        }}
                      />
                      <button type="submit" className="btn btn-primary btn-sm" disabled={!newStep.trim()}>
                        添加
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          setNewStep('')
                          setAddingStep(false)
                        }}
                      >
                        取消
                      </button>
                    </form>
                  ) : (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAddingStep(true)}>
                      <Plus size={13} />
                      加一步
                    </button>
                  )}
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function GoalCard({ goalId }: { goalId: string }) {
  const w = useWorkspace()
  const goal = w.data.goals.find((g) => g.id === goalId)
  const [expanded, setExpanded] = useState(true)
  const [editingTitle, setEditingTitle] = useState(false)
  const [editingBg, setEditingBg] = useState(false)
  const [editingStageId, setEditingStageId] = useState<string | null>(null)

  if (!goal || goal.is_deleted) return null

  const stages = w.data.stages.filter((s) => !s.is_deleted && s.goal_id === goal.id)
  const directTasks = w.data.tasks.filter((t) => !t.is_deleted && t.goal_id === goal.id && t.stage_id === null)

  return (
    <div className="glass-soft flex flex-col gap-3 p-5">
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="icon-btn"
          aria-label={expanded ? '收起目标' : '展开目标'}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        </button>

        <div className="min-w-0 flex-1">
          {editingTitle ? (
            <InlineEdit
              value={goal.title}
              onSave={(title) => w.change({ kind: 'goal', id: goal.id, title })}
              onCancel={() => setEditingTitle(false)}
            />
          ) : (
            <button
              type="button"
              className="flex w-full items-center gap-2 bg-transparent p-0 text-left"
              style={{ color: 'var(--text-1)' }}
              onClick={() => setExpanded(!expanded)}
            >
              <span className="truncate text-base font-semibold">{goal.title}</span>
              <span className="subtle-text flex-shrink-0">{stages.length} 个阶段</span>
            </button>
          )}
        </div>

        <button
          type="button"
          className="icon-btn"
          aria-label="编辑目标标题"
          onClick={() => setEditingTitle(true)}
        >
          <Pencil size={13} />
        </button>
        <ConfirmDelete parent="goal" id={goal.id} label="删除目标" />
      </div>

      {expanded && (
        <div className="flex flex-col gap-3 pl-3">
          {editingBg ? (
            <InlineEdit
              multiline
              maxLength={300}
              placeholder="补充目标背景（最多 300 字）…"
              value={goal.background_summary}
              onSave={(title) => w.change({ kind: 'goal_background', id: goal.id, title })}
              onCancel={() => setEditingBg(false)}
            />
          ) : (
            <button
              type="button"
              className="self-start bg-transparent px-1 py-0 text-left text-xs transition hover:opacity-80"
              style={{ color: 'var(--text-3)' }}
              onClick={() => setEditingBg(true)}
            >
              {goal.background_summary ? goal.background_summary : '+ 补充目标背景'}
            </button>
          )}

          {stages.map((st) => {
            const stageTasks = w.data.tasks.filter(
              (t) => !t.is_deleted && t.goal_id === goal.id && t.stage_id === st.id,
            )
            return (
              <div key={st.id} className="flex flex-col gap-2.5 pl-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="guard-dot on flex-shrink-0" />
                    {editingStageId === st.id ? (
                      <InlineEdit
                        value={st.title}
                        onSave={(title) => w.change({ kind: 'stage_title', id: st.id, title })}
                        onCancel={() => setEditingStageId(null)}
                      />
                    ) : (
                      <span className="truncate text-sm font-medium">{st.title}</span>
                    )}
                    {st.status === 'unexpanded' && <span className="subtle-text">未展开</span>}
                  </div>
                  <div className="flex items-center gap-1">
                    {st.status === 'unexpanded' && (
                      <button
                        type="button"
                        className="btn btn-glass btn-sm"
                        onClick={() => w.expand(goal.id, st.id)}
                      >
                        <Sparkles size={13} />
                        展开阶段
                      </button>
                    )}
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="编辑阶段名称"
                      onClick={() => setEditingStageId(st.id)}
                    >
                      <Pencil size={13} />
                    </button>
                    <ConfirmDelete parent="stage" id={st.id} label="删除阶段" />
                  </div>
                </div>
                {stageTasks.map((t) => (
                  <TaskCard key={t.id} taskId={t.id} />
                ))}
              </div>
            )
          })}

          {directTasks.map((t) => (
            <TaskCard key={t.id} taskId={t.id} />
          ))}
        </div>
      )}
    </div>
  )
}

export function GoalTree() {
  const w = useWorkspace()
  const goals = w.data.goals.filter((g) => !g.is_deleted)
  const standaloneTasks = w.data.tasks.filter((t) => !t.is_deleted && t.goal_id === null)
  const hasAny = goals.length > 0 || standaloneTasks.length > 0

  return (
    <div className="planner-view scroll-area">
      <div className="planner-inner">
        <div className="flex items-center justify-between gap-3 px-1 pb-1">
          <div>
            <h1 className="m-0 text-xl font-semibold tracking-tight">规划箱</h1>
            <p className="subtle-text m-0">需要调整目标、展开下一阶段或切换今日焦点时，来这里就好。</p>
          </div>
          <button
            type="button"
            className="btn btn-glass btn-sm"
            disabled={w.refining}
            title={w.refining ? '正在调整步骤，请等待完成或先取消本次调整' : undefined}
            onClick={() => w.navigate('今日焦点')}
          >
            回到此刻
          </button>
        </div>

        {(w.target || (w.loading && !w.source && !w.flow)) && (
          <motion.section
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="glass-card p-6"
          >
            {w.draft && w.target ? (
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
            ) : (
              <div className="flex items-center justify-between gap-3">
                <span role="status" className="muted-text">
                  正在展开这个阶段的具体步骤…
                </span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={w.cancel}>
                  取消
                </button>
              </div>
            )}
          </motion.section>
        )}

        {!hasAny ? (
          <div className="glass-card flex flex-col items-center gap-3 px-6 py-14 text-center">
            <p className="m-0 text-base font-medium">这里还很安静</p>
            <p className="muted-text m-0">回到「此刻」，写下一件眼前想动起来的事即可开始。</p>
            <button
              type="button"
              className="btn btn-primary mt-1"
              disabled={w.refining}
              title={w.refining ? '正在调整步骤，请等待完成或先取消本次调整' : undefined}
              onClick={() => w.navigate('今日焦点')}
            >
              回到此刻
            </button>
          </div>
        ) : (
          <>
            {standaloneTasks.length > 0 && (
              <div className="flex flex-col gap-3">
                {standaloneTasks.map((t) => (
                  <TaskCard key={t.id} taskId={t.id} />
                ))}
              </div>
            )}
            {goals.map((g) => (
              <GoalCard key={g.id} goalId={g.id} />
            ))}
          </>
        )}
      </div>
    </div>
  )
}
