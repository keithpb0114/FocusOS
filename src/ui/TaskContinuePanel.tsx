import { useEffect, useMemo, useRef, useState, type ClipboardEvent } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardType,
  FilePlus2,
  FileSearch,
  FolderPlus,
  History,
  Image as ImageIcon,
  Layers,
  Paperclip,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  SendHorizontal,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import type {
  Task,
  TaskContinuationSnapshot,
  TaskOutlineItem,
} from '../domain/entities'
import { taskContinuationSnapshot } from '../domain/taskContinuity'
import {
  useWorkspace,
  type ContextSourceMeta,
  type TaskContinueDraft,
  type TaskProposal,
} from '../orchestrator/useFocusStore'
import { MaterialPreviewModal, SourceKindIcon } from './MaterialLibrary'

const OUTLINE_STATUS_LABEL: Record<TaskOutlineItem['status'], string> = {
  done: '已完成',
  in_progress: '进行中',
  planned: '待续',
  skipped: '已跳过',
}

type EditableOutlineRow = {
  key: string
  id?: string
  title: string
  status: TaskOutlineItem['status']
  originalStatus?: TaskOutlineItem['status']
}

function formatEffortShort(totalSec: number) {
  if (totalSec <= 0) return '0 分钟'
  const min = Math.max(1, Math.round(totalSec / 60))
  if (min < 60) return `${min} 分钟`
  const h = Math.floor(min / 60)
  const rem = min % 60
  return rem ? `${h} 小时 ${rem} 分钟` : `${h} 小时`
}

/* ============================================================================
   任务内后续轮廓查看与手动编辑（开始编辑时采样快照，提交时原样传回）
   ============================================================================ */
function TaskOutlineSection({
  task,
  disabled,
}: {
  task: Task
  disabled: boolean
}) {
  const w = useWorkspace()
  const outline = task.outline ?? []
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [baseSnapshot, setBaseSnapshot] = useState<TaskContinuationSnapshot | null>(null)
  const [rows, setRows] = useState<EditableOutlineRow[]>([])
  const [restoreIds, setRestoreIds] = useState<Set<string>>(() => new Set())

  useEffect(() => {
    setEditing(false)
    setBaseSnapshot(null)
    setRestoreIds(new Set())
  }, [task.id])

  if (outline.length === 0) return null

  const doneCount = outline.filter((o) => o.status === 'done').length
  const inProgressItem = outline.find((o) => o.status === 'in_progress')
  const plannedCount = outline.filter((o) => o.status === 'planned').length

  function startEdit() {
    if (disabled) return
    // 严格在开始编辑时采样任务联合快照，提交时原样回传，防止并发覆盖
    const snap = taskContinuationSnapshot(useWorkspace.getState().data, task)
    setBaseSnapshot(snap)
    setRows(
      outline.map((o) => ({
        key: o.id,
        id: o.id,
        title: o.title,
        status: o.status,
        originalStatus: o.status,
      })),
    )
    setRestoreIds(new Set())
    setOpen(true)
    setEditing(true)
  }

  function cancelEdit() {
    setEditing(false)
    setBaseSnapshot(null)
    setRestoreIds(new Set())
  }

  function toggleRestoreSkipped(row: EditableOutlineRow) {
    if (!row.id || row.originalStatus !== 'skipped') return
    const nextRestore = new Set(restoreIds)
    const restoring = !nextRestore.has(row.id)
    if (restoring) nextRestore.add(row.id)
    else nextRestore.delete(row.id)
    setRestoreIds(nextRestore)
    setRows(
      rows.map((r) =>
        r.key === row.key ? { ...r, status: restoring ? 'planned' : 'skipped' } : r,
      ),
    )
  }

  function toggleSkipPlanned(row: EditableOutlineRow) {
    if (row.originalStatus !== 'planned') return
    setRows(
      rows.map((r) =>
        r.key === row.key
          ? { ...r, status: r.status === 'skipped' ? 'planned' : 'skipped' }
          : r,
      ),
    )
  }

  const invalid =
    rows.length === 0 ||
    rows.length > 8 ||
    rows.some((r) => !r.title.trim())

  async function saveEdit() {
    if (!baseSnapshot || invalid || saving) return
    setSaving(true)
    try {
      const items: (TaskOutlineItem | { title: string; id?: never; status?: 'planned' })[] =
        rows.map((r) =>
          r.id
            ? { id: r.id, title: r.title.trim(), status: r.status }
            : { title: r.title.trim(), status: 'planned' },
        )
      await w.updateTaskOutline(task.id, items, baseSnapshot, [...restoreIds])
      if (!useWorkspace.getState().error) {
        setEditing(false)
        setBaseSnapshot(null)
        setRestoreIds(new Set())
      }
    } finally {
      setSaving(false)
    }
  }

  const summaryBits: string[] = []
  if (doneCount > 0) summaryBits.push(`已完成 ${doneCount}`)
  if (inProgressItem) summaryBits.push(`当前：${inProgressItem.title}`)
  if (plannedCount > 0) summaryBits.push(`待续 ${plannedCount}`)

  return (
    <div className="task-outline-strip">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          className="task-outline-toggle"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <Layers size={13} className="flex-shrink-0" style={{ color: 'var(--accent-solid)' }} />
          <span className="text-[12.5px] font-medium" style={{ color: 'var(--text-1)' }}>
            后续轮廓
          </span>
          {summaryBits.length > 0 && (
            <span className="subtle-text truncate">{summaryBits.join(' · ')}</span>
          )}
          <span className="subtle-text ml-auto inline-flex flex-shrink-0 items-center gap-0.5">
            {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </span>
        </button>

        {open && !editing && (
          <button
            type="button"
            className="btn btn-ghost btn-sm flex-shrink-0"
            disabled={disabled}
            onClick={startEdit}
          >
            <Pencil size={12} />
            编辑轮廓
          </button>
        )}
      </div>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden"
          >
            {editing ? (
              <div className="task-outline-editor">
                <span className="subtle-text">
                  已完成与已跳过的历史轮廓会保留记录；已跳过项可点击「恢复待续」重新推进。
                </span>
                <div className="flex flex-col gap-1.5">
                  {rows.map((row) => {
                    const isDone = row.originalStatus === 'done'
                    const isOrigSkipped = row.originalStatus === 'skipped'
                    const isInProgress = row.originalStatus === 'in_progress'
                    const canEditTitle = !isDone && !isOrigSkipped
                    const canDelete = !isDone && !isOrigSkipped && !isInProgress

                    return (
                      <div key={row.key} className="flex items-center gap-1.5">
                        <span className={`outline-status-pill status-${row.status}`}>
                          {OUTLINE_STATUS_LABEL[row.status]}
                        </span>

                        {canEditTitle ? (
                          <input
                            aria-label="轮廓标题"
                            maxLength={60}
                            disabled={saving}
                            className="field-input flex-1 text-[12.5px]"
                            style={{ padding: '5px 9px' }}
                            placeholder="写下这一段的主题…"
                            value={row.title}
                            onChange={(e) =>
                              setRows(
                                rows.map((r) =>
                                  r.key === row.key ? { ...r, title: e.target.value } : r,
                                ),
                              )
                            }
                          />
                        ) : (
                          <span
                            className={`min-w-0 flex-1 truncate px-1 text-[12.5px] ${
                              isDone ? 'line-through opacity-65' : 'opacity-80'
                            }`}
                            style={{ color: 'var(--text-1)' }}
                            title={row.title}
                          >
                            {row.title}
                          </span>
                        )}

                        {isOrigSkipped && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm flex-shrink-0"
                            disabled={saving}
                            onClick={() => toggleRestoreSkipped(row)}
                          >
                            <RotateCcw size={11.5} />
                            {row.status === 'planned' ? '撤回恢复' : '恢复待续'}
                          </button>
                        )}

                        {row.originalStatus === 'planned' && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm flex-shrink-0"
                            disabled={saving}
                            onClick={() => toggleSkipPlanned(row)}
                          >
                            {row.status === 'skipped' ? '取消跳过' : '跳过'}
                          </button>
                        )}

                        {canDelete && rows.length > 1 && (
                          <button
                            type="button"
                            className="icon-btn danger flex-shrink-0"
                            style={{ width: 24, height: 24 }}
                            aria-label="删除该轮廓项"
                            disabled={saving}
                            onClick={() => setRows(rows.filter((r) => r.key !== row.key))}
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  {rows.length < 8 ? (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={saving}
                      onClick={() =>
                        setRows([
                          ...rows,
                          {
                            key: `new-${Date.now()}-${Math.random()}`,
                            title: '',
                            status: 'planned',
                          },
                        ])
                      }
                    >
                      <Plus size={12.5} />
                      加一段
                    </button>
                  ) : (
                    <span className="subtle-text">最多 8 段轮廓</span>
                  )}

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={saving}
                      onClick={cancelEdit}
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={saving || invalid}
                      onClick={() => void saveEdit()}
                    >
                      <Check size={12.5} />
                      {saving ? '保存中…' : '保存轮廓'}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <ul className="task-outline-list">
                {outline.map((item) => (
                  <li key={item.id} className={`task-outline-row status-${item.status}`}>
                    <span className={`outline-status-pill status-${item.status}`}>
                      {OUTLINE_STATUS_LABEL[item.status]}
                    </span>
                    <span
                      className={`min-w-0 flex-1 break-words text-[13px] ${
                        item.status === 'done' || item.status === 'skipped'
                          ? 'line-through opacity-65'
                          : ''
                      }`}
                    >
                      {item.title}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/* ============================================================================
   单任务续推可编辑差异确认卡（四类 proposal + externalDoneIds 提示）
   ============================================================================ */
function TaskContinueDiffCard({
  task,
  draft,
  replyText,
  disabled,
}: {
  task: Task
  draft: TaskContinueDraft
  replyText: string
  disabled: boolean
}) {
  const w = useWorkspace()
  const proposal = draft.proposal
  const currentOutline = task.outline ?? []
  const currentOutlineMap = useMemo(
    () => new Map(currentOutline.map((o) => [o.id, o])),
    [currentOutline],
  )
  const externalDoneSet = useMemo(() => new Set(draft.externalDoneIds), [draft.externalDoneIds])

  const [steps, setSteps] = useState<{ title: string; est_minutes: number }[]>(() =>
    'steps' in proposal ? proposal.steps.map((s) => ({ ...s })) : [],
  )
  const [outlineRows, setOutlineRows] = useState<EditableOutlineRow[]>(() =>
    'outline' in proposal && proposal.outline
      ? proposal.outline.map((o, idx) => ({
          key: o.id ?? `draft-new-${idx}`,
          id: o.id,
          title: o.title,
          status: o.status,
          originalStatus: o.id ? currentOutlineMap.get(o.id)?.status : undefined,
        }))
      : [],
  )
  const [oldStepsOpen, setOldStepsOpen] = useState(false)

  useEffect(() => {
    setSteps('steps' in proposal ? proposal.steps.map((s) => ({ ...s })) : [])
    setOutlineRows(
      'outline' in proposal && proposal.outline
        ? proposal.outline.map((o, idx) => ({
            key: o.id ?? `draft-new-${idx}`,
            id: o.id,
            title: o.title,
            status: o.status,
            originalStatus: o.id ? currentOutlineMap.get(o.id)?.status : undefined,
          }))
        : [],
    )
    setOldStepsOpen(false)
  }, [draft])

  const busy = disabled || w.taskContinuePending || !!draft.pending
  const hasSteps = proposal.kind === 'append_segment' || proposal.kind === 'adjust_remaining'
  const hasOutline =
    proposal.kind === 'update_outline' ||
    ('outline' in proposal && Array.isArray(proposal.outline))
  const isTimerRunning = !!(w.data.active_timer_state && !w.waiting)

  const existingRemainingSteps = useMemo(
    () =>
      w.data.micro_steps
        .filter((s) => s.task_id === task.id && !s.is_deleted && s.status !== 'completed')
        .sort((a, b) => a.sort_order - b.sort_order),
    [w.data.micro_steps, task.id],
  )
  const taskStepIds = useMemo(
    () => new Set(w.data.micro_steps.filter((s) => s.task_id === task.id).map((s) => s.id)),
    [w.data.micro_steps, task.id],
  )
  const effectiveSec = useMemo(
    () =>
      w.data.step_sessions.reduce(
        (sum, s) =>
          sum + (!s.deducted_for_distraction && taskStepIds.has(s.micro_step_id) ? s.duration_sec : 0),
        0,
      ),
    [w.data.step_sessions, taskStepIds],
  )

  const totalMinutes = steps.reduce(
    (sum, s) => sum + (Number.isFinite(s.est_minutes) && s.est_minutes > 0 ? s.est_minutes : 0),
    0,
  )

  // 与 mergeTaskOutline 完全同口径推导本次实际会被置为 in_progress 的轮廓项
  const effectiveOutlineForTarget = hasOutline
    ? outlineRows
    : currentOutline.map((o) => ({ key: o.id, id: o.id, title: o.title, status: o.status }))

  const resolvedTargetOutline =
    proposal.kind === 'append_segment'
      ? effectiveOutlineForTarget.find(
          (o) =>
            o.status === 'planned' &&
            (proposal.target_outline_id === undefined || o.id === proposal.target_outline_id),
        )
      : undefined
  const targetOutlineTitle = resolvedTargetOutline?.title.trim() || undefined

  const keptOutlineIds = useMemo(
    () => new Set(outlineRows.flatMap((r) => (r.id ? [r.id] : []))),
    [outlineRows],
  )
  const removedOutlineItems = useMemo(
    () => (hasOutline ? currentOutline.filter((old) => !keptOutlineIds.has(old.id)) : []),
    [hasOutline, currentOutline, keptOutlineIds],
  )
  const outlineHasDiff = useMemo(() => {
    if (!hasOutline) return false
    if (proposal.kind === 'update_outline') return true
    if (removedOutlineItems.length > 0) return true
    if (outlineRows.length !== currentOutline.length) return true
    return outlineRows.some((r, idx) => {
      const old = currentOutline[idx]
      return !old || r.id !== old.id || r.title.trim() !== old.title || r.status !== old.status
    })
  }, [hasOutline, proposal.kind, removedOutlineItems.length, outlineRows, currentOutline])
  const showOutlineDiffSection =
    hasOutline && (outlineRows.length > 0 || removedOutlineItems.length > 0 || outlineHasDiff)

  const skippedByFinish =
    proposal.kind === 'finish_task'
      ? currentOutline.filter((o) => o.status === 'planned' || o.status === 'in_progress')
      : []

  const externalDoneRows = outlineRows.filter(
    (r) => r.id && externalDoneSet.has(r.id) && r.status === 'done',
  )

  const stepsInvalid =
    hasSteps &&
    (steps.length < 2 ||
      steps.length > 6 ||
      steps.some(
        (s) =>
          !s.title.trim() ||
          !Number.isInteger(s.est_minutes) ||
          s.est_minutes < 2 ||
          s.est_minutes > 60,
      ))

  const outlineInvalid =
    hasOutline &&
    ((proposal.kind === 'update_outline' && outlineRows.length === 0) ||
      outlineRows.length > 8 ||
      outlineRows.some((r) => !r.title.trim()))

  const invalid = stepsInvalid || outlineInvalid

  function buildEditedProposal(): TaskProposal {
    const strictOutline = () =>
      outlineRows.map((r) => ({
        ...(r.id ? { id: r.id } : {}),
        title: r.title.trim(),
        status: r.status,
      }))
    const strictSteps = () =>
      steps.map((s) => ({ title: s.title.trim(), est_minutes: s.est_minutes }))

    if (proposal.kind === 'finish_task') {
      return {
        kind: 'finish_task',
        summary: proposal.summary,
        ...(proposal.adjustment_note ? { adjustment_note: proposal.adjustment_note } : {}),
      }
    }
    if (proposal.kind === 'update_outline') {
      return {
        kind: 'update_outline',
        summary: proposal.summary,
        outline: strictOutline(),
      }
    }
    if (proposal.kind === 'append_segment') {
      return {
        kind: 'append_segment',
        summary: proposal.summary,
        steps: strictSteps(),
        ...(proposal.adjustment_note ? { adjustment_note: proposal.adjustment_note } : {}),
        ...(proposal.target_outline_id ? { target_outline_id: proposal.target_outline_id } : {}),
        ...(hasOutline ? { outline: strictOutline() } : {}),
      }
    }
    return {
      kind: 'adjust_remaining',
      summary: proposal.summary,
      steps: strictSteps(),
      ...(proposal.adjustment_note ? { adjustment_note: proposal.adjustment_note } : {}),
      ...(hasOutline ? { outline: strictOutline() } : {}),
    }
  }

  async function handleConfirm(exit: 'today' | 'start') {
    if (busy || invalid) return
    await w.confirmTaskContinueProposal(draft, buildEditedProposal(), exit)
  }

  const kindLabel: Record<TaskProposal['kind'], string> = {
    append_segment: '建议续拆下一段',
    adjust_remaining: '建议调整剩余步骤',
    update_outline: '建议更新后续轮廓',
    finish_task: '建议标记这件事完成',
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      className="task-diff-card"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-col gap-1">
          <span className="focus-meta-pill self-start">
            <Sparkles size={11.5} />
            {kindLabel[proposal.kind]}
          </span>
          <p className="m-0 pt-0.5 text-[13.5px] font-medium leading-relaxed" style={{ color: 'var(--text-1)' }}>
            {proposal.summary}
          </p>
        </div>
        <button
          type="button"
          className="icon-btn flex-shrink-0"
          aria-label="放弃这份修改建议"
          disabled={busy}
          onClick={() => w.cancelTaskContinue()}
        >
          <X size={15} />
        </button>
      </div>

      {replyText && replyText.trim() !== proposal.summary.trim() && (
        <p className="muted-text m-0 whitespace-pre-wrap leading-relaxed">{replyText}</p>
      )}

      {/* 保留进度与计时护盾提示 */}
      <div className="replan-protect-note">
        <ShieldCheck size={13.5} className="mt-0.5 flex-shrink-0" style={{ color: 'var(--accent-solid)' }} />
        <span>
          已完成的 {draft.base_snapshot.completed_step_ids.length} 步和累计投入的{' '}
          {formatEffortShort(effectiveSec)} 计时会完整保留，确认后才生效。
        </span>
      </div>

      {/* externalDoneIds 显式核对提示 */}
      {externalDoneRows.length > 0 && (
        <div className="task-external-done-note">
          <AlertTriangle size={13.5} className="mt-0.5 flex-shrink-0" />
          <span>
            <strong>依据你刚补充的进展标记为已完成：</strong>
            {externalDoneRows.map((r) => `「${r.title}」`).join('、')}。如尚未做完，可在下方改回待续。
          </span>
        </div>
      )}

      {/* 目标展开轮廓提示 */}
      {targetOutlineTitle && (
        <div className="subtle-text flex items-center gap-1.5">
          <Layers size={12} style={{ color: 'var(--accent-solid)' }} />
          <span>本次展开轮廓：「{targetOutlineTitle}」</span>
        </div>
      )}

      <fieldset disabled={busy} className="m-0 flex flex-col gap-3 border-0 p-0">
        {/* 步骤编辑区（append_segment / adjust_remaining） */}
        {hasSteps && (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12.5px] font-semibold" style={{ color: 'var(--text-1)' }}>
                {proposal.kind === 'append_segment' ? '将追加的新步骤' : '将替换后的剩余步骤'}（2–6 步 · 共 {totalMinutes} 分钟）
              </span>
            </div>

            {steps.map((s, idx) => (
              <div key={idx} className="flex items-start gap-2">
                <span
                  className="mt-1.5 inline-flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full text-[11px] font-medium"
                  style={{ background: 'var(--accent-soft)', color: 'var(--accent-solid)' }}
                >
                  {idx + 1}
                </span>
                <input
                  aria-label={`建议步骤${idx + 1}`}
                  className="field-input flex-1 text-[13px]"
                  style={{ padding: '6px 10px' }}
                  value={s.title}
                  onChange={(e) =>
                    setSteps(
                      steps.map((x, j) => (j === idx ? { ...x, title: e.target.value } : x)),
                    )
                  }
                />
                <div className="flex flex-shrink-0 items-center gap-1">
                  <input
                    type="number"
                    min={2}
                    max={60}
                    aria-label="预计分钟"
                    className="field-input text-center text-[13px] tabular-nums"
                    style={{ width: 56, padding: '6px 4px' }}
                    value={s.est_minutes}
                    onChange={(e) =>
                      setSteps(
                        steps.map((x, j) =>
                          j === idx ? { ...x, est_minutes: Number(e.target.value) } : x,
                        ),
                      )
                    }
                  />
                  <span className="subtle-text">分</span>
                </div>
                {steps.length > 2 && (
                  <button
                    type="button"
                    aria-label="移除该建议步骤"
                    className="icon-btn mt-0.5"
                    style={{ width: 26, height: 26 }}
                    onClick={() => setSteps(steps.filter((_, j) => j !== idx))}
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            ))}

            {steps.length < 6 && (
              <button
                type="button"
                className="btn btn-ghost btn-sm self-start"
                onClick={() => setSteps([...steps, { title: '', est_minutes: 5 }])}
              >
                <Plus size={13} />
                加一步
              </button>
            )}

            {/* adjust_remaining 时对照被替换的旧步骤 */}
            {proposal.kind === 'adjust_remaining' && existingRemainingSteps.length > 0 && (
              <div className="deferred-box">
                <button
                  type="button"
                  className="deferred-toggle"
                  aria-expanded={oldStepsOpen}
                  onClick={() => setOldStepsOpen((v) => !v)}
                >
                  <span className="inline-flex items-center gap-1.5">
                    {oldStepsOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    <span>对照将被替换的原剩余步骤（{existingRemainingSteps.length}）</span>
                  </span>
                  <span className="subtle-text">确认后替换为上方步骤</span>
                </button>
                <AnimatePresence initial={false}>
                  {oldStepsOpen && (
                    <motion.ul
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      className="deferred-list"
                    >
                      {existingRemainingSteps.map((old) => (
                        <li key={old.id} className="deferred-item">
                          <span className="deferred-dot" aria-hidden="true" />
                          <span className="line-through opacity-75">
                            {old.title}（{old.est_minutes} 分）
                          </span>
                        </li>
                      ))}
                    </motion.ul>
                  )}
                </AnimatePresence>
              </div>
            )}
          </div>
        )}

        {/* 轮廓改动区（覆盖新增、改名、跳过、恢复、删除及清空为空数组） */}
        {showOutlineDiffSection && (
          <div className="flex flex-col gap-1.5">
            <span className="text-[12.5px] font-semibold" style={{ color: 'var(--text-1)' }}>
              后续轮廓变更
            </span>

            {outlineRows.length === 0 && removedOutlineItems.length > 0 ? (
              <div className="task-finish-preview">
                <span className="text-[12.5px]" style={{ color: 'var(--text-2)' }}>
                  确认后将清空以下剩余后续轮廓（共 {removedOutlineItems.length} 项）：
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {removedOutlineItems.map((old) => (
                    <span key={old.id} className="outline-diff-tag is-removed">
                      <span className="line-through">{old.title}</span>
                      <span>· 将移除</span>
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {outlineRows.map((row) => {
                  const oldItem = row.id ? currentOutlineMap.get(row.id) : undefined
                  const lockedHistory = row.originalStatus === 'done' || row.originalStatus === 'skipped'
                  const isExternalDone =
                    !!row.id && externalDoneSet.has(row.id) && row.status === 'done'
                  const isNew = !row.id
                  const isRestored =
                    row.originalStatus === 'skipped' && row.status === 'planned'
                  const isSkippedNow =
                    row.status === 'skipped' && !lockedHistory
                  const isTargetNow =
                    resolvedTargetOutline !== undefined && resolvedTargetOutline.key === row.key
                  const titleChanged = !!oldItem && row.title.trim() !== oldItem.title
                  const canEditTitle = !lockedHistory
                  const canRemove =
                    !lockedHistory &&
                    row.originalStatus !== 'in_progress' &&
                    !(
                      proposal.kind === 'append_segment' &&
                      proposal.target_outline_id &&
                      row.id === proposal.target_outline_id
                    ) &&
                    (proposal.kind !== 'update_outline' || outlineRows.length > 1)

                  return (
                    <div key={row.key} className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`outline-status-pill status-${isTargetNow ? 'in_progress' : row.status}`}
                      >
                        {isTargetNow ? '将展开' : OUTLINE_STATUS_LABEL[row.status]}
                      </span>

                      {canEditTitle ? (
                        <input
                          aria-label="建议轮廓标题"
                          maxLength={60}
                          className="field-input min-w-[140px] flex-1 text-[12.5px]"
                          style={{ padding: '5px 9px' }}
                          value={row.title}
                          onChange={(e) =>
                            setOutlineRows(
                              outlineRows.map((r) =>
                                r.key === row.key ? { ...r, title: e.target.value } : r,
                              ),
                            )
                          }
                        />
                      ) : (
                        <span
                          className="min-w-0 flex-1 truncate px-1 text-[12.5px] opacity-75"
                          style={{ color: 'var(--text-1)' }}
                        >
                          {row.title}
                        </span>
                      )}

                      {isNew && <span className="outline-diff-tag is-new">新增</span>}
                      {isTargetNow && <span className="outline-diff-tag is-new">本次展开</span>}
                      {isRestored && <span className="outline-diff-tag is-new">恢复待续</span>}
                      {isSkippedNow && (
                        <span className="outline-diff-tag is-skipped">跳过（不算完成）</span>
                      )}
                      {titleChanged && oldItem && (
                        <span className="subtle-text text-[11px]">原：{oldItem.title}</span>
                      )}
                      {isExternalDone && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          title="改为待续，不标为已完成"
                          onClick={() =>
                            setOutlineRows(
                              outlineRows.map((r) =>
                                r.key === row.key ? { ...r, status: 'planned' } : r,
                              ),
                            )
                          }
                        >
                          改回待续
                        </button>
                      )}
                      {canRemove && (
                        <button
                          type="button"
                          className="icon-btn danger"
                          style={{ width: 24, height: 24 }}
                          aria-label="移除该轮廓项"
                          onClick={() =>
                            setOutlineRows(outlineRows.filter((r) => r.key !== row.key))
                          }
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  )
                })}

                {removedOutlineItems.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="subtle-text text-[11.5px]">将移除：</span>
                    {removedOutlineItems.map((old) => (
                      <span key={old.id} className="outline-diff-tag is-removed">
                        <span className="line-through">{old.title}</span>
                      </span>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* finish_task 专属影响说明 */}
        {proposal.kind === 'finish_task' && (
          <div className="task-finish-preview">
            {existingRemainingSteps.length > 0 && (
              <p className="m-0 text-[12.5px]" style={{ color: 'var(--text-2)' }}>
                · 尚未执行的 {existingRemainingSteps.length} 个剩余步骤将被收起移除，任务将移出首页主动推荐。
              </p>
            )}
            {skippedByFinish.length > 0 ? (
              <div className="flex flex-col gap-1">
                <span className="text-[12.5px]" style={{ color: 'var(--text-2)' }}>
                  · 以下未推进的后续轮廓将标记为<strong>已跳过（不算完成）</strong>：
                </span>
                <div className="flex flex-wrap gap-1.5 pl-2">
                  {skippedByFinish.map((o) => (
                    <span key={o.id} className="outline-diff-tag is-skipped">
                      {o.title}
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <p className="m-0 text-[12.5px]" style={{ color: 'var(--text-2)' }}>
                · 任务将标记为已完成并移出首页主动推荐；如日后想到新内容，仍可通过「还有后续？」继续追加。
              </p>
            )}
          </div>
        )}
      </fieldset>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={busy}
          onClick={() => w.cancelTaskContinue()}
        >
          放弃修改
        </button>

        <div className="flex flex-wrap items-center gap-2">
          {hasSteps && !isTimerRunning && (
            <button
              type="button"
              className="btn btn-glass btn-sm"
              disabled={busy || invalid}
              onClick={() => void handleConfirm('start')}
            >
              <Play size={12.5} />
              确认并立刻开始
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy || invalid}
            onClick={() => void handleConfirm('today')}
          >
            <Check size={13} />
            {busy ? '正在保存…' : hasSteps ? '确认更新' : '确认保存'}
          </button>
        </div>
      </div>
    </motion.div>
  )
}

/* ============================================================================
   TaskContinuePanel：卡片内统一续推对话、0–2 建议、关联核对、临时附件与近 8 条历史
   ============================================================================ */
export function TaskContinuePanel({
  task,
  disabled = false,
  placeholder = '告诉 AI 近况、时间变化、卡点，或问个问题…',
  focusSignal = 0,
  hideOutline = false,
}: {
  task: Task
  disabled?: boolean
  placeholder?: string
  focusSignal?: number
  hideOutline?: boolean
}) {
  const w = useWorkspace()
  const [input, setInput] = useState('')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [attachMenuOpen, setAttachMenuOpen] = useState(false)
  const [pasteOpen, setPasteOpen] = useState(false)
  const [pasteName, setPasteName] = useState('')
  const [pasteText, setPasteText] = useState('')
  const [imageTipVisible, setImageTipVisible] = useState(false)
  const [browserDragOver, setBrowserDragOver] = useState(false)
  const [previewMaterial, setPreviewMaterial] = useState<ContextSourceMeta | null>(null)

  const inputRef = useRef<HTMLInputElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const attachMenuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setInput('')
    setHistoryOpen(false)
    setAttachMenuOpen(false)
    setPasteOpen(false)
  }, [task.id])

  useEffect(() => {
    if (focusSignal > 0) {
      inputRef.current?.focus()
    }
  }, [focusSignal])

  useEffect(() => {
    if (!attachMenuOpen) return
    function onDown(e: MouseEvent) {
      if (attachMenuRef.current && !attachMenuRef.current.contains(e.target as Node)) {
        setAttachMenuOpen(false)
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setAttachMenuOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [attachMenuOpen])

  if (task.status === 'pending_split') return null

  const isHere = w.taskContinueTaskId === task.id
  const sending = isHere && w.taskContinueSending
  const pending = isHere && w.taskContinuePending
  const draft = isHere ? w.taskContinueDraft : null
  const reply = isHere ? w.taskContinueReply : ''
  const suggestions = isHere ? w.taskContinueSuggestions : []
  const errorText = isHere ? w.taskContinueError : ''
  const warningText = isHere ? w.taskContinueWarning : ''
  const activity = isHere ? w.taskContinueActivity : null

  const history = task.task_messages ?? []
  const attachedSources = w.taskAttachmentTaskId === task.id ? w.taskSources : []

  const linkedMaterials = w.data.material_library.filter(
    (m) => m.persisted && m.linked_task_ids?.includes(task.id),
  )
  const readyLinkedMaterials = linkedMaterials.filter((m) => m.availability === 'ready')
  const missingLinkedMaterials = linkedMaterials.filter((m) => m.availability === 'missing')

  const aiReady = w.hasKey && w.data.settings.disclosure_accepted
  const busy = disabled || sending || pending

  // 避免把已落入 task_messages 末条的纯答疑回复重复展示两遍
  const lastHistoryMsg = history.at(-1)
  const replyAlreadyInHistory =
    !draft &&
    !!reply &&
    lastHistoryMsg?.role === 'assistant' &&
    lastHistoryMsg.content === reply
  const showStandaloneReply = !!reply && !draft && !(historyOpen && replyAlreadyInHistory)

  function ensureAttachmentTarget() {
    if (useWorkspace.getState().taskAttachmentTaskId !== task.id) {
      w.setTaskAttachmentTarget(task.id)
    }
  }

  async function handleSend(text: string, checkLinked = false) {
    const trimmed = text.trim()
    if ((!trimmed && !checkLinked) || busy) return
    if (!aiReady) {
      w.setSettingsOpen(true)
      return
    }
    const ok = await w.sendTaskMessage(task.id, trimmed, { checkLinkedMaterials: checkLinked })
    if (ok && trimmed === input.trim()) {
      setInput('')
    }
  }

  async function handlePickImages(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (!files.length) return
    ensureAttachmentTarget()
    setImageTipVisible(true)
    for (const file of files) {
      if (useWorkspace.getState().taskAttachmentTaskId !== task.id) break
      const ok = await w.addContextImage(file)
      if (!ok) break
    }
  }

  async function handleAddPaste(e: React.FormEvent) {
    e.preventDefault()
    if (!pasteText.trim()) return
    ensureAttachmentTarget()
    const ok = await w.addContextPaste(pasteText.trim(), pasteName.trim() || undefined)
    if (ok) {
      setPasteName('')
      setPasteText('')
      setPasteOpen(false)
    }
  }

  function handlePaste(e: ClipboardEvent<HTMLInputElement>) {
    const items = Array.from(e.clipboardData?.items ?? [])
    const imgItem = items.find((item) => item.type.startsWith('image/'))
    if (imgItem) {
      const file = imgItem.getAsFile()
      if (file) {
        e.preventDefault()
        ensureAttachmentTarget()
        setImageTipVisible(true)
        void w.addContextImage(file)
        return
      }
    }
    const text = e.clipboardData?.getData('text') ?? ''
    if (text.length > 400) {
      e.preventDefault()
      ensureAttachmentTarget()
      void w.addContextPaste(text)
    }
  }

  const isDragging =
    browserDragOver ||
    (w.dragHover &&
      w.activeContextTarget.scope === 'task_continue' &&
      w.activeContextTarget.threadId === task.id)

  return (
    <div
      className={`task-continue-panel ${isDragging ? 'drag-active' : ''}`}
      onDragOver={(e) => {
        if (busy) return
        e.preventDefault()
        setBrowserDragOver(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setBrowserDragOver(false)
        }
      }}
      onDrop={(e) => {
        e.preventDefault()
        setBrowserDragOver(false)
        if (busy) return
        if (e.dataTransfer?.files?.length) {
          ensureAttachmentTarget()
          void w.dropContextFiles(e.dataTransfer)
        }
      }}
    >
      {/* 1. 后续轮廓精简条（展开可手动编辑） */}
      {!hideOutline && <TaskOutlineSection task={task} disabled={busy} />}

      {/* 2. 近期对话（最多 8 条）轻柔折叠展开 */}
      {history.length > 0 && (
        <div className="task-dialogue-history-wrap">
          <button
            type="button"
            className="task-dialogue-toggle"
            aria-expanded={historyOpen}
            onClick={() => setHistoryOpen((v) => !v)}
          >
            <History size={12.5} />
            <span>任务内对话（{history.length} 条）</span>
            {historyOpen ? <ChevronDown size={12.5} /> : <ChevronRight size={12.5} />}
          </button>

          <AnimatePresence initial={false}>
            {historyOpen && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="overflow-hidden"
              >
                <div className="task-dialogue-list scroll-area">
                  {history.map((msg) => (
                    <div key={msg.id} className={`task-dialogue-bubble role-${msg.role}`}>
                      <span className="task-dialogue-role">
                        {msg.role === 'user' ? '你' : 'AI'}
                      </span>
                      <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
                        {msg.content}
                      </span>
                    </div>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* 3. 警告与错误条 */}
      {warningText && (
        <div className="material-warning-bar">
          <AlertTriangle size={13} className="mt-0.5 flex-shrink-0" />
          <span className="flex-1">{warningText}</span>
        </div>
      )}
      {errorText && (
        <div className="task-continue-error" role="alert">
          <AlertTriangle size={13} className="mt-0.5 flex-shrink-0" />
          <span className="flex-1">{errorText}</span>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 22, height: 22 }}
            aria-label="关闭提示"
            onClick={() => w.cancelTaskContinue()}
          >
            <X size={12} />
          </button>
        </div>
      )}

      {/* 4. 正在思考进度条 */}
      {sending && (
        <div role="status" className="refine-status-bar">
          <div className="flex min-w-0 items-center gap-2">
            <span className="guard-dot watching flex-shrink-0" />
            <span className="muted-text truncate">
              {activity?.message || '正在结合当前任务进展思考回复…'}
            </span>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm flex-shrink-0"
            onClick={() => w.cancelTaskContinue()}
          >
            取消
          </button>
        </div>
      )}

      {/* 5. 纯文字回应或可编辑差异确认卡 */}
      <AnimatePresence mode="wait">
        {draft ? (
          <TaskContinueDiffCard
            key={`diff-${draft.taskId}-${draft.base_snapshot.plan_revision}-${draft.proposal.kind}`}
            task={task}
            draft={draft}
            replyText={reply}
            disabled={disabled}
          />
        ) : showStandaloneReply ? (
          <motion.div
            key="standalone-reply"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            className="task-reply-card"
          >
            <div className="flex items-start justify-between gap-2">
              <p className="m-0 whitespace-pre-wrap text-[13.5px] leading-relaxed" style={{ color: 'var(--text-1)' }}>
                {reply}
              </p>
              <button
                type="button"
                className="icon-btn flex-shrink-0"
                style={{ width: 22, height: 22 }}
                aria-label="收起这条回复"
                onClick={() => w.cancelTaskContinue()}
              >
                <X size={12} />
              </button>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {/* 6. 0–2 条语境建议气泡（无则不占空间） */}
      {!draft && !sending && suggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {suggestions.slice(0, 2).map((sg) => (
            <button
              key={sg}
              type="button"
              className="refine-chip"
              disabled={busy}
              onClick={() => void handleSend(sg)}
            >
              {sg}
            </button>
          ))}
        </div>
      )}

      {/* 7. 本轮临时附件芯片条 */}
      {attachedSources.length > 0 && (
        <div className="materials-chips-wrap">
          {attachedSources.map((s) => (
            <div key={s.id} className="material-chip">
              <button
                type="button"
                className="material-chip-main"
                title={`点击预览「${s.name}」`}
                onClick={() => setPreviewMaterial(s)}
              >
                {s.kind === 'image' && s.image_data_url ? (
                  <img src={s.image_data_url} alt={s.name} className="material-chip-thumb" />
                ) : (
                  <span className="material-chip-icon">
                    <SourceKindIcon kind={s.kind} size={12} />
                  </span>
                )}
                <span className="max-w-[130px] truncate">{s.name}</span>
              </button>
              <button
                type="button"
                className="material-chip-action remove"
                disabled={busy}
                aria-label={`移除临时附件${s.name}`}
                onClick={() => w.removeContextSource(s.id)}
              >
                <X size={11.5} />
              </button>
            </div>
          ))}
        </div>
      )}

      {imageTipVisible && (
        <div className="material-warning-bar">
          <AlertTriangle size={12.5} className="mt-0.5 flex-shrink-0" />
          <span className="flex-1">
            普通图片可能原样发送，长图可能分段发送，均不会自动遮盖画面中的敏感信息，发送前请确认安全。
          </span>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 20, height: 20 }}
            aria-label="关闭图片提示"
            onClick={() => setImageTipVisible(false)}
          >
            <X size={11.5} />
          </button>
        </div>
      )}

      {/* 粘贴临时文本小表单 */}
      <AnimatePresence initial={false}>
        {pasteOpen && (
          <motion.form
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden"
            onSubmit={(e) => void handleAddPaste(e)}
          >
            <div className="materials-paste-box">
              <div className="flex items-center gap-2">
                <input
                  maxLength={60}
                  disabled={busy}
                  className="field-input flex-1 text-[12.5px]"
                  style={{ padding: '5px 9px' }}
                  placeholder="给这段临时材料起个名字（可选）"
                  value={pasteName}
                  onChange={(e) => setPasteName(e.target.value)}
                />
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 24, height: 24 }}
                  aria-label="收起粘贴框"
                  onClick={() => setPasteOpen(false)}
                >
                  <X size={12.5} />
                </button>
              </div>
              <textarea
                autoFocus
                rows={2}
                maxLength={20000}
                disabled={busy}
                className="field-textarea text-[12.5px]"
                style={{ minHeight: 56 }}
                placeholder="粘贴报错、笔记片段或临时进展（仅本轮使用，不会存入资料库）…"
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
              />
              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setPasteOpen(false)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={busy || !pasteText.trim()}
                >
                  附到本轮
                </button>
              </div>
            </div>
          </motion.form>
        )}
      </AnimatePresence>

      {/* 8. 统一单行轻量对话输入框 + 本轮附件 + 「帮我看看最新进展」 */}
      <div className="task-continue-composer">
        <div ref={attachMenuRef} className="relative flex-shrink-0">
          <button
            type="button"
            className={`icon-btn ${attachedSources.length > 0 ? 'has-attach' : ''}`}
            style={{ width: 32, height: 32 }}
            disabled={busy || attachedSources.length >= 8}
            aria-label="添加本轮临时附件"
            aria-expanded={attachMenuOpen}
            title="附带本轮临时材料（不自动读关联资料库）"
            onClick={() => {
              ensureAttachmentTarget()
              setAttachMenuOpen((v) => !v)
            }}
          >
            <Paperclip size={14} />
          </button>

          <AnimatePresence>
            {attachMenuOpen && (
              <motion.div
                initial={{ opacity: 0, y: 6, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 4, scale: 0.98 }}
                transition={{ duration: 0.14 }}
                className="materials-popover task-attach-popover"
              >
                <button
                  type="button"
                  className="materials-popover-item"
                  onClick={() => {
                    setAttachMenuOpen(false)
                    ensureAttachmentTarget()
                    void w.pickContextFiles()
                  }}
                >
                  <FilePlus2 size={13.5} />
                  <span>本轮临时文件</span>
                </button>
                <button
                  type="button"
                  className="materials-popover-item"
                  onClick={() => {
                    setAttachMenuOpen(false)
                    ensureAttachmentTarget()
                    void w.pickContextFolder()
                  }}
                >
                  <FolderPlus size={13.5} />
                  <span>本轮临时文件夹</span>
                </button>
                <button
                  type="button"
                  className="materials-popover-item"
                  onClick={() => {
                    setAttachMenuOpen(false)
                    ensureAttachmentTarget()
                    imageInputRef.current?.click()
                  }}
                >
                  <ImageIcon size={13.5} />
                  <span>本轮截图 / 图片</span>
                </button>
                <button
                  type="button"
                  className="materials-popover-item"
                  onClick={() => {
                    setAttachMenuOpen(false)
                    ensureAttachmentTarget()
                    setPasteOpen(true)
                  }}
                >
                  <ClipboardType size={13.5} />
                  <span>粘贴临时文字</span>
                </button>
                <div className="materials-popover-foot">
                  仅本轮使用，不会自动写入资料库
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => void handlePickImages(e)}
          />
        </div>

        <input
          ref={inputRef}
          aria-label="和 AI 聊聊这件事的进展或调整"
          className="field-input flex-1 text-[13.5px]"
          style={{ padding: '7px 12px' }}
          disabled={busy}
          placeholder={
            draft
              ? '再补充一句，会替换上方未确认的建议…'
              : placeholder
          }
          value={input}
          onPaste={handlePaste}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === 'Enter' &&
              !e.nativeEvent.isComposing &&
              e.keyCode !== 229 &&
              input.trim()
            ) {
              e.preventDefault()
              void handleSend(input)
            }
          }}
        />

        <button
          type="button"
          className="btn btn-glass btn-sm flex-shrink-0"
          disabled={busy || !input.trim()}
          onClick={() => void handleSend(input)}
        >
          <SendHorizontal size={13} />
          发送
        </button>

        {readyLinkedMaterials.length > 0 && (
          <button
            type="button"
            className="btn btn-ghost btn-sm flex-shrink-0"
            disabled={busy}
            title={`点击后才会查阅已关联的 ${readyLinkedMaterials.length} 份本地资料：${readyLinkedMaterials.map((m) => m.name).join('、')}`}
            onClick={() => void handleSend(input, true)}
          >
            <FileSearch size={13} />
            帮我看看最新进展
          </button>
        )}
      </div>

      {/* 关联资料全部失效时的温和找回提示 */}
      {readyLinkedMaterials.length === 0 && missingLinkedMaterials.length > 0 && (
        <div className="flex items-center justify-between gap-2 px-1">
          <span className="subtle-text">
            已关联的 {missingLinkedMaterials.length} 份资料找不到原位置，需重新关联后才能核对进展。
          </span>
          <button
            type="button"
            className="inline-detail-link flex-shrink-0 text-[12px]"
            onClick={() => w.openPlanner('library')}
          >
            去资料库重新关联
          </button>
        </div>
      )}

      <MaterialPreviewModal source={previewMaterial} onClose={() => setPreviewMaterial(null)} />
    </div>
  )
}
