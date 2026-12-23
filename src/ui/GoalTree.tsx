import { useEffect, useRef, useState } from 'react'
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
  CalendarRange,
  Compass,
  Flag,
  Repeat,
  ListTodo,
  Target,
  MessageCircle,
  FolderOpen,
  RefreshCw,
  Layers,
  ArrowRight,
} from 'lucide-react'
import { motion, AnimatePresence } from 'motion/react'
import { effectiveProgressState } from '../domain/taskContinuity'
import { useWorkspace, type PlannerTab } from '../orchestrator/useFocusStore'
import { DraftEditor, HealthSignalBanner } from './PlanCards'
import { ThoughtChat } from './ThoughtChat'
import { MaterialLibrary } from './MaterialLibrary'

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

  const steps = w.data.micro_steps
    .filter((s) => s.task_id === task.id && !s.is_deleted)
    .sort((a, b) => a.sort_order - b.sort_order)
  const doneCount = steps.filter((s) => s.status === 'completed').length
  const nextStep = steps.find((s) => s.status !== 'completed')
  const pendingSplit = task.status === 'pending_split'
  const progressState = effectiveProgressState(task, steps)
  const isSegmentDone = !pendingSplit && progressState === 'segment_done'
  const isCompleted = !pendingSplit && progressState === 'completed'
  const isEmptyActive = !pendingSplit && progressState === 'active' && !nextStep
  const outline = task.outline ?? []
  const nextPlanned = outline.find((o) => o.status === 'planned')
  const isSnoozedToday = task.snoozed_date === w.today
  const isTimerRunning = !!(w.data.active_timer_state && !w.waiting)
  const taskSignal = !isTimerRunning
    ? w.healthSignals.find((h) => h.entity === 'task' && h.entity_id === task.id)
    : undefined
  const canReplanTask = task.status === 'active' && !!nextStep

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
              className="flex w-full flex-wrap items-center gap-2 bg-transparent p-0 text-left"
              style={{ color: 'var(--text-1)' }}
              onClick={() => setExpanded(!expanded)}
            >
              <span className="truncate text-[15px] font-medium">{task.title}</span>
              {task.is_today_focus && !isCompleted && (
                <span
                  className="inline-flex flex-shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
                  style={{ background: 'var(--accent-soft)', color: 'var(--accent-solid)' }}
                >
                  <Star size={10} />
                  此刻
                </span>
              )}
              {isSegmentDone && (
                <span className="outline-status-pill status-planned flex-shrink-0">
                  本段完成 · 待续
                </span>
              )}
              {isCompleted && (
                <span className="outline-status-pill status-done flex-shrink-0">
                  已完成
                </span>
              )}
              {isSnoozedToday && !isCompleted && (
                <span className="home-folded-kind is-snoozed flex-shrink-0">
                  今天先到这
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
          {!editingTitle && !expanded && nextPlanned && !isCompleted && (
            <div className="subtle-text mt-0.5 flex items-center gap-1 truncate text-[12px]">
              <Layers size={11} className="flex-shrink-0" style={{ color: 'var(--accent-solid)' }} />
              <span className="truncate">
                后续轮廓（{outline.filter((o) => o.status === 'planned').length} 段待续）：下段「{nextPlanned.title}」
              </span>
            </div>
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
              {nextStep ? (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={!!w.source}
                  onClick={() => w.start(nextStep.id)}
                >
                  <Play size={12} />
                  {nextStep.status === 'running' ? '回到此刻' : '开始'}
                </button>
              ) : (isSegmentDone || isEmptyActive) ? (
                <button
                  type="button"
                  className="btn btn-glass btn-sm"
                  disabled={isTimerRunning || w.refining}
                  onClick={() => w.selectHomeTask(task.id)}
                >
                  <Sparkles size={12} />
                  {isSegmentDone ? '去此刻续拆' : '去此刻继续'}
                  <ArrowRight size={12} />
                </button>
              ) : null}
              <button
                type="button"
                className="icon-btn"
                title={task.is_today_focus ? '移出此刻' : '加入此刻'}
                aria-label={task.is_today_focus ? '移出此刻' : '加入此刻'}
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

      {taskSignal && <HealthSignalBanner signal={taskSignal} compact />}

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

              {task.goal_note && (
                <div className="subtle-text px-1 text-[12px]">
                  目标方向：{task.goal_note}
                </div>
              )}

              {outline.length > 0 && (
                <div className="planner-outline-summary">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[12px] font-medium" style={{ color: 'var(--text-2)' }}>
                      <Layers size={12} style={{ color: 'var(--accent-solid)' }} />
                      后续轮廓（{outline.length} 段）
                    </span>
                    {!isCompleted && !isTimerRunning && (
                      <button
                        type="button"
                        className="inline-detail-link text-[12px]"
                        onClick={() => w.selectHomeTask(task.id)}
                      >
                        去此刻查看或续拆
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {outline.map((o) => (
                      <span key={o.id} className={`planner-outline-chip status-${o.status}`}>
                        <span>
                          {o.status === 'done'
                            ? '✓'
                            : o.status === 'in_progress'
                              ? '●'
                              : o.status === 'skipped'
                                ? '—'
                                : '○'}
                        </span>
                        <span className={o.status === 'done' || o.status === 'skipped' ? 'line-through opacity-75' : ''}>
                          {o.title}
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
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
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  {addingStep ? (
                    <form
                      className="flex flex-1 items-center gap-2"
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

                  {canReplanTask && !addingStep && (
                    <button
                      type="button"
                      className="btn btn-glass btn-sm"
                      disabled={isTimerRunning || w.refining}
                      title={isTimerRunning ? '暂停计时后可调整剩余步骤' : '结合近况与资料重新调整未完成的步骤'}
                      onClick={() => w.openReplanTask(task.id)}
                    >
                      <RefreshCw size={12.5} />
                      调整剩余步骤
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
  const goalTasks = w.data.tasks.filter((t) => !t.is_deleted && t.goal_id === goal.id)
  const directTasks = goalTasks.filter((t) => t.stage_id === null)
  const hasUnexpandedStage = stages.some(
    (st) => st.status === 'unexpanded' && !goalTasks.some((t) => t.stage_id === st.id),
  )
  const isTimerRunning = !!(w.data.active_timer_state && !w.waiting)
  const goalSignal = !isTimerRunning
    ? w.healthSignals.find((h) => h.entity === 'goal' && h.entity_id === goal.id)
    : undefined
  const horizon = goal.horizon?.trim()
  const feasibility = goal.feasibility_note?.trim()

  return (
    <div className="glass-soft flex flex-col gap-3.5 p-5">
      <div className="flex flex-wrap items-center gap-2">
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
              className="flex w-full flex-wrap items-center gap-2 bg-transparent p-0 text-left"
              style={{ color: 'var(--text-1)' }}
              onClick={() => setExpanded(!expanded)}
            >
              <span className="truncate text-base font-semibold">{goal.title}</span>
              {horizon && (
                <span className="goal-horizon-pill">
                  <CalendarRange size={11.5} />
                  {horizon}
                </span>
              )}
              <span className="subtle-text flex-shrink-0">{stages.length} 个阶段</span>
            </button>
          )}
        </div>

        <div className="flex flex-shrink-0 items-center gap-1">
          {goal.status === 'active' && hasUnexpandedStage && (
            <button
              type="button"
              className="btn btn-glass btn-sm"
              disabled={w.refining}
              title="补充近期进展，请 AI 评估是否需要调整后续阶段路线"
              onClick={() => w.openReplanGoal(goal.id)}
            >
              <RefreshCw size={12.5} />
              补充进展 / 调整路线
            </button>
          )}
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
      </div>

      {goalSignal && <HealthSignalBanner signal={goalSignal} compact />}

      {expanded && (
        <div className="flex flex-col gap-3.5 pl-3">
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
              className="self-start bg-transparent px-1 py-0 text-left text-xs leading-relaxed transition hover:opacity-80"
              style={{ color: 'var(--text-3)' }}
              onClick={() => setEditingBg(true)}
            >
              {goal.background_summary ? goal.background_summary : '+ 补充目标背景'}
            </button>
          )}

          {feasibility && (
            <div className="goal-feasibility-card">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold" style={{ color: 'var(--accent-solid)' }}>
                <Compass size={13} />
                <span>现实校准与节奏总览</span>
              </div>
              <p className="m-0 text-[13px] leading-relaxed" style={{ color: 'var(--text-2)' }}>
                {feasibility}
              </p>
            </div>
          )}

          <div className="flex flex-col gap-3">
            {stages.map((st) => {
              const stageTasks = w.data.tasks.filter(
                (t) => !t.is_deleted && t.goal_id === goal.id && t.stage_id === st.id,
              )
              const timeframe = st.timeframe?.trim()
              const milestone = st.milestone?.trim()
              const rhythm = st.rhythm?.trim()

              return (
                <div key={st.id} className="goal-stage-block">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="guard-dot on flex-shrink-0" />
                        {timeframe && (
                          <span className="stage-timeframe-badge">{timeframe}</span>
                        )}
                        {editingStageId === st.id ? (
                          <InlineEdit
                            value={st.title}
                            onSave={(title) => w.change({ kind: 'stage_title', id: st.id, title })}
                            onCancel={() => setEditingStageId(null)}
                          />
                        ) : (
                          <span className="min-w-0 truncate text-[14.5px] font-medium" style={{ color: 'var(--text-1)' }}>
                            {st.title}
                          </span>
                        )}
                        {st.status === 'unexpanded' && <span className="subtle-text">未展开</span>}
                      </div>

                      {(milestone || rhythm) && (
                        <div className="stage-meta-list">
                          {milestone && (
                            <div className="stage-meta-row">
                              <Flag size={11.5} className="mt-0.5 flex-shrink-0" style={{ color: 'var(--accent-solid)' }} />
                              <span>
                                <strong className="stage-meta-label">过关标准：</strong>
                                {milestone}
                              </span>
                            </div>
                          )}
                          {rhythm && (
                            <div className="stage-meta-row">
                              <Repeat size={11.5} className="mt-0.5 flex-shrink-0" style={{ color: 'var(--accent-solid)' }} />
                              <span>
                                <strong className="stage-meta-label">推进节奏：</strong>
                                {rhythm}
                              </span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-shrink-0 items-center gap-1">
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
          </div>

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
  const scrollRef = useRef<HTMLDivElement>(null)
  const goals = w.data.goals.filter((g) => !g.is_deleted)
  const standaloneTasks = w.data.tasks.filter((t) => !t.is_deleted && t.goal_id === null)
  const threadCount = w.data.thought_threads.length
  const libraryCount = w.data.material_library.length
  const isChat = w.plannerTab === 'chat'
  const isLibrary = w.plannerTab === 'library'
  const lockHint = w.refining ? '正在调整步骤，请等待完成或先取消本次调整' : undefined
  const targetKey = w.target
    ? `${w.target.goal_id}:${w.target.stage_id ?? ''}:${w.target.task_id ?? ''}`
    : ''

  useEffect(() => {
    if (targetKey && !isChat && !isLibrary) {
      scrollRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' })
    }
  }, [targetKey, isChat, isLibrary])

  const tabs: {
    key: PlannerTab
    label: string
    icon: typeof ListTodo
    count: number
    pulse?: boolean
  }[] = [
    { key: 'tasks', label: '眼前的事', icon: ListTodo, count: standaloneTasks.length },
    { key: 'goals', label: '长期目标', icon: Target, count: goals.length },
    { key: 'chat', label: '理清思绪', icon: MessageCircle, count: threadCount, pulse: w.thoughtSending },
    { key: 'library', label: '资料库', icon: FolderOpen, count: libraryCount },
  ]

  return (
    <div ref={scrollRef} className={`planner-view ${isChat ? 'is-chat' : 'scroll-area'}`}>
      <div className={`planner-inner ${isChat ? 'is-chat' : ''}`}>
        <div className="flex flex-shrink-0 items-center justify-between gap-3 px-1">
          <div>
            <h1 className="m-0 text-xl font-semibold tracking-tight">规划箱</h1>
            <p className="subtle-text m-0">
              {w.plannerTab === 'tasks'
                ? '管理眼前要推进的独立事务，随时加入此刻专注。'
                : w.plannerTab === 'goals'
                  ? '查看多尺度长期路线图、阶段里程碑与节奏安排。'
                  : w.plannerTab === 'library'
                    ? '集中管理常用文档、项目目录、截图与文字备忘，全部保存在本地。'
                    : '把杂乱念头摊开聊透，有眉目后再带着上下文转入规划。'}
            </p>
          </div>
          <button
            type="button"
            className="btn btn-glass btn-sm"
            disabled={w.refining}
            title={lockHint}
            onClick={() => w.navigate('今日焦点')}
          >
            回到此刻
          </button>
        </div>

        {/* 三段式目录胶囊 + 对应快捷新建 */}
        <div className="planner-nav-bar flex-shrink-0">
          <div className="planner-tabs" role="tablist" aria-label="规划箱目录">
            {tabs.map((tab) => {
              const Icon = tab.icon
              const active = w.plannerTab === tab.key
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  disabled={w.refining}
                  title={lockHint}
                  className="planner-tab-btn"
                  onClick={() => w.setPlannerTab(tab.key)}
                >
                  {active && (
                    <motion.span
                      layoutId="planner-tab-active"
                      className="planner-tab-indicator"
                    />
                  )}
                  <Icon size={14} className="flex-shrink-0" />
                  <span>{tab.label}</span>
                  {tab.pulse ? (
                    <span className="guard-dot watching ml-0.5 flex-shrink-0" aria-label="回复中" />
                  ) : (
                    <span className="planner-tab-count">{tab.count}</span>
                  )}
                </button>
              )
            })}
          </div>

          {w.plannerTab === 'tasks' && (
            <button
              type="button"
              className="btn btn-new-plan btn-sm"
              disabled={w.refining}
              title={lockHint}
              onClick={() => w.openNewPlanning('single_task')}
            >
              <Plus size={14} strokeWidth={2.2} />
              新建眼前的事
            </button>
          )}
          {w.plannerTab === 'goals' && (
            <button
              type="button"
              className="btn btn-new-plan btn-sm"
              disabled={w.refining}
              title={lockHint}
              onClick={() => w.openNewPlanning('long_term_goal')}
            >
              <Plus size={14} strokeWidth={2.2} />
              新建长期目标
            </button>
          )}
        </div>

        {/* 规划箱局部展开草案（tasks / goals 下可见） */}
        {!isChat && !isLibrary && (w.target || (w.loading && !w.source && !w.flow)) && (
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
                traceSteps={w.traceSteps}
                evidenceWarning={w.evidenceWarning}
                activityMessage={w.activity?.message}
              />
            ) : (
              <div className="flex items-center justify-between gap-3">
                <span role="status" className="muted-text">
                  {w.activity?.message || '正在展开这个阶段的具体步骤…'}
                </span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={w.cancel}>
                  取消
                </button>
              </div>
            )}
          </motion.section>
        )}

        {/* 目录内容区 */}
        {w.plannerTab === 'tasks' ? (
          standaloneTasks.length === 0 ? (
            <div className="glass-card flex flex-col items-center gap-3 px-6 py-14 text-center">
              <div className="planner-empty-icon">
                <ListTodo size={20} />
              </div>
              <p className="m-0 text-base font-medium">眼前的事还空着</p>
              <p className="muted-text m-0 max-w-[360px]">
                有一件今天或近期想推进的独立任务？点一下新建，AI 会帮你拆成顺手的小步。
              </p>
              <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={w.refining}
                  onClick={() => w.openNewPlanning('single_task')}
                >
                  <Plus size={14} />
                  新建眼前的事
                </button>
                <button
                  type="button"
                  className="btn btn-glass"
                  disabled={w.refining}
                  onClick={() => w.setPlannerTab('chat')}
                >
                  <MessageCircle size={14} />
                  先去理清思绪聊聊
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {standaloneTasks.map((t) => (
                <TaskCard key={t.id} taskId={t.id} />
              ))}
            </div>
          )
        ) : w.plannerTab === 'goals' ? (
          goals.length === 0 ? (
            <div className="glass-card flex flex-col items-center gap-3 px-6 py-14 text-center">
              <div className="planner-empty-icon">
                <Target size={20} />
              </div>
              <p className="m-0 text-base font-medium">还没有长期目标路线图</p>
              <p className="muted-text m-0 max-w-[380px]">
                跨周、跨月的学习或项目可以建在这里，把大目标拆清阶段周期、过关标准和日常节奏。
              </p>
              <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={w.refining}
                  onClick={() => w.openNewPlanning('long_term_goal')}
                >
                  <Plus size={14} />
                  新建长期目标
                </button>
                <button
                  type="button"
                  className="btn btn-glass"
                  disabled={w.refining}
                  onClick={() => w.setPlannerTab('chat')}
                >
                  <MessageCircle size={14} />
                  先去理清思绪聊聊
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3.5">
              {goals.map((g) => (
                <GoalCard key={g.id} goalId={g.id} />
              ))}
            </div>
          )
        ) : w.plannerTab === 'library' ? (
          <MaterialLibrary />
        ) : (
          <ThoughtChat />
        )}
      </div>
    </div>
  )
}
