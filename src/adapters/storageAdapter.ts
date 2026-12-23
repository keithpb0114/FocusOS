import { invoke } from '@tauri-apps/api/core'
import { validThreadStance } from '../domain/threadStance'
import { hasSensitiveCredential, redactContext } from '../domain/memoryPrivacy'
import { emptyProfile } from '../domain/entities'
import { linkedTaskIds, type LibraryEdit } from '../domain/context'
import { z } from 'zod'
import {
  checkTaskText, continuityFields, mergeTaskOutline, taskContinuationSnapshot, taskMessages,
  taskOutlineSchema, type ContinueTask,
} from '../domain/taskContinuity'
import { goalFacts, goalSnapshot, taskFacts, taskSnapshot } from '../domain/planHealth'
import { browserMaterial, syncBrowserLibrary } from './contextBridge'
import type {
  Task, TaskDialogueMessage,
  UserProfile,
  GoalReplanSnapshot,
  TaskReplanSnapshot,
  ActiveTimerState,
  AiMemoryEntry,
  ThoughtThread,
  MemoryScope,
  Backup,
  AppSettings,
  DataState,
  DebugLogEntry,
  ExecutionPreferences,
  GoalPlan,
  StagePlan,
  Plan,
  Settlement,
  Split,
  StepInput,
} from '../domain/entities'

export type Parent = 'goal' | 'stage' | 'task'
export type Change =
  | { kind: 'delete_parent'; parent: Parent; id: string }
  | { kind: 'goal' | 'task_background' | 'stage_title'; id: string; title: string }
  | { kind: 'goal_background'; id: string; title: string }
  | { kind: 'task_title' | 'step_title'; id: string; title: string }
  | { kind: 'focus'; id: string; value: boolean }
  | { kind: 'add'; id: string; step: StepInput }
  | { kind: 'delete'; id: string }
  | { kind: 'complete'; id: string; at: number }
export type Mutation =
  | ['commit_continue_task', ContinueTask]
  | ['snooze_task_for_today', { id: string; snoozed_date: string | null }]
  | ['save_task_messages', { id: string; messages: TaskDialogueMessage[]; expected_messages?: TaskDialogueMessage[]; restore?: false }
      | { id: string; messages: TaskDialogueMessage[]; expected_messages: TaskDialogueMessage[]; restore: true }]
  | ['save_user_profile', UserProfile]
  | ['apply_consolidation', { profile: UserProfile; remove_ids: string[]; upsert: AiMemoryEntry[] }]
  | ['upsert_library_material', LibraryEdit]
  | ['delete_library_material', { id: string }]
  | ['commit_replan_task', { id: string; now: number; base_snapshot: TaskReplanSnapshot; steps: StepInput[] }]
  | [
      'commit_replan_goal',
      {
        id: string
        now: number
        reviewed_at?: number
        base_snapshot: GoalReplanSnapshot
        stages: GoalPlan['stages']
      } & Pick<GoalPlan, 'weekly_budget_min' | 'horizon' | 'feasibility_note'>,
    ]
  | [
      'acknowledge_plan_review',
      {
        entity: 'goal' | 'task'
        id: string
        expected_baseline_at: number | null
        base_snapshot?: GoalReplanSnapshot | TaskReplanSnapshot
        reviewed_at?: number
        now: number
        revised_weekly_budget_min?: number
      },
    ]
  | ['upsert_thought_thread', ThoughtThread]
  | ['delete_thought_thread', { id: string }]
  | ['clear_thought_threads']
  | ['upsert_ai_memory', AiMemoryEntry]
  | ['delete_ai_memory', { id: string }]
  | ['clear_ai_memories', { scope?: MemoryScope }]
  | ['boost_ai_memory_by_split_group', { split_group_id: string; at: number }]
  | ['quick_start', { task_id: string; step_id: string; title: string; est_minutes: number }]
  | ['commit_w1_single_task', Plan]
  | ['commit_w1_long_term_goal', GoalPlan]
  | ['commit_expand_stage', StagePlan]
  | ['commit_expand_task', Plan]
  | ['save_execution_preferences', ExecutionPreferences]
  | ['commit_w2_split', Split]
  | ['change', Change]
  | ['upsert_active_timer', ActiveTimerState]
  | ['settle_timer_sessions', Settlement]
  | ['save_settings', Partial<AppSettings>]
  | ['append_debug_log', DebugLogEntry]
  | ['clear_debug_logs']
  | ['clear_business_data']
  | ['clear_plaintext_api_key']
  | ['import_data', Backup]

function checkMemoryWrite([command, payload]: Mutation) {
  if (command === 'commit_continue_task' || command === 'save_task_messages' || command === 'commit_w1_single_task')
    checkTaskText(payload)
  if (command === 'import_data') checkTaskText([payload.tasks, payload.material_library])
  if (command === 'upsert_library_material') checkTaskText(payload.linked_task_ids)
  if (command === 'upsert_thought_thread') check(validThreadStance(payload))
  if (command === 'import_data') check((payload.thought_threads ?? []).every(validThreadStance))
  if (
    (command === 'apply_consolidation' && hasSensitiveCredential(payload)) ||
    ((command === 'upsert_ai_memory' || command === 'upsert_thought_thread') &&
      hasSensitiveCredential(payload)) ||
    (command === 'import_data' && hasSensitiveCredential([payload.ai_memories, payload.thought_threads]))
  )
    throw new Error('AI 记忆或聊天不能包含密钥、密码等敏感凭据')
}

export interface StorageAdapter {
  load(): Promise<DataState>
  write(...mutation: Mutation): Promise<void>
}
export class SqliteStorageAdapter implements StorageAdapter {
  load() {
    return invoke<DataState>('db_load_state')
  }
  async write(...mutation: Mutation) {
    checkMemoryWrite(mutation)
    const [command, payload] = mutation
    if (
      command === 'commit_continue_task' || command === 'snooze_task_for_today' || command === 'save_task_messages' ||
      command === 'save_user_profile' ||
      command === 'apply_consolidation' ||
      command.endsWith('_library_material') ||
      command.startsWith('commit_replan_') ||
      command === 'acknowledge_plan_review' ||
      command === 'upsert_ai_memory' ||
      command === 'upsert_thought_thread' ||
      command === 'delete_thought_thread' ||
      command === 'clear_thought_threads' ||
      command === 'delete_ai_memory' ||
      command === 'clear_ai_memories' ||
      command === 'boost_ai_memory_by_split_group' ||
      command.startsWith('commit_expand_') ||
      command === 'commit_w1_long_term_goal' ||
      command === 'save_execution_preferences'
    )
      return invoke<void>('db_change', { payload: { kind: command, payload } })
    return invoke<void>('db_' + command, { payload })
  }
}
export function emptyData(): DataState {
  return {
    user_profile: emptyProfile(),
    material_library: [],
    goals: [],
    stages: [],
    tasks: [],
    micro_steps: [],
    schedule_blocks: [],
    step_sessions: [],
    active_timer_state: null,
    settings: {
      theme: 'light',
      disclosure_accepted: false,
      api_key: null,
      guard_enabled_default: false,
      guard_grace_sec: 45,
      idle_pause_min: 0,
      distraction_keywords: ['bilibili', '哔哩哔哩', '抖音', '微博', 'Steam'],
      distraction_processes: ['douyin.exe', 'WeChat.exe', 'steam.exe'],
      onboarding_completed: false,
      false_positive_count: 0,
    },
    execution_preferences: { step_mode: 'standard', resistance: {}, habits: [] },
    debug_logs: [],
    ai_memories: [],
    thought_threads: [],
  }
}
function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('数据已变化，请刷新后重试')
}
function checkIdlePause(minutes: unknown) {
  if (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 0 || minutes > 120)
    throw new Error('离开暂停时长无效')
}

function checkTheme(theme: unknown) {
  if (theme !== 'light' && theme !== 'dark') throw new Error('主题无效')
}
function topMemories(entries: AiMemoryEntry[]) {
  return entries.sort((a, b) => b.use_count - a.use_count || b.updated_at - a.updated_at).slice(0, 50)
}
function recentThreads(threads: ThoughtThread[]) {
  return threads
    .slice()
    .sort((a, b) => b.updated_at - a.updated_at)
    .slice(0, 20)
    .map((thread) => ({ ...thread, messages: thread.messages.slice(-40),
      ...(validThreadStance(thread) ? { stance: thread.stance ?? null, stance_revision: thread.stance_revision ?? 0 }
        : { stance: null, stance_revision: 0 }),
    }))
}
function normalizeTopic(topic: string) {
  return topic.replace(/\s/g, '').toLowerCase()
}
function budget(n?: number | null) {
  check(n == null || (Number.isInteger(n) && n >= 1 && n <= 10080))
  return n ?? null
}
function compareSnapshot(actual: unknown, expected: unknown) {
  const stable = (v: unknown) =>
    JSON.stringify(v, (_, item) =>
      item && typeof item === 'object' && !Array.isArray(item)
        ? Object.fromEntries(
            Object.keys(item)
              .sort()
              .map((k) => [k, item[k]]),
          )
        : item,
    )
  if (stable(actual) !== stable(expected))
    throw new Error('刚才你的目标或进度已有新变化，为免覆盖请按最新状态重新评估')
}
const initialReview = { replan_count: 0, stalled_replan_streak: 0, replan_baseline_at: null }
const initialTask = {
  ...initialReview,
  plan_revision: 0,
  split_event_count: 0,
  replan_baseline_splits: 0,
  expected_total_min: null,
  last_progress_at: null,
  last_progress_splits: null,
  last_progress_effective_sec: null,
}

function apply(d: DataState, ...[command, p]: Mutation) {
  function goal(id: string) {
    const g = d.goals.find((g) => g.id === id && !g.is_deleted)
    check(g)
    return g
  }
  function stage(id: string) {
    const s = d.stages.find((s) => s.id === id && !s.is_deleted)
    check(s)
    goal(s.goal_id)
    return s
  }
  function task(id: string) {
    const t = d.tasks.find((t) => t.id === id)
    check(t && !t.is_deleted)
    if (t.goal_id) goal(t.goal_id)
    if (t.stage_id) check(stage(t.stage_id).goal_id === t.goal_id)
    return t
  }
  function step(id: string) {
    const s = d.micro_steps.find((s) => s.id === id && !s.is_deleted)
    check(s)
    task(s.task_id)
    return s
  }
  function add(
    task_id: string,
    input: StepInput,
    sort_order: number,
    stuck_count = 0,
    split_group_id: string | null = null,
  ) {
    task(task_id)
    check(
      input.title.trim() &&
        Number.isInteger(input.est_minutes) &&
        input.est_minutes > 0 &&
        !d.micro_steps.some((s) => s.id === input.id),
    )
    d.micro_steps.push({
      id: input.id,
      title: input.title,
      est_minutes: input.est_minutes,
      task_id,
      sort_order,
      stuck_count,
      split_group_id,
      is_deleted: false,
      status: 'todo',
      completed_at: null,
    })
  }
  function bump(t: Task) {
    t.plan_revision = (t.plan_revision ?? 0) + 1
  }
  function endStep(t: Task, deleted: boolean, at?: number) {
    if (at != null) t.last_engaged_at = at
    if (d.micro_steps.some((s) => s.task_id === t.id && !s.is_deleted && s.status !== 'completed')) return
    for (const item of t.outline ?? [])
      if (item.status === 'in_progress') item.status = deleted ? 'planned' : 'done'
    t.progress_state = t.outline?.some((o) => o.status === 'planned') ? 'segment_done' : deleted ? 'active' : 'completed'
    t.status = t.progress_state === 'completed' ? 'completed' : 'active'
  }
  function appendMessages(t: Task, messages: TaskDialogueMessage[]) {
    t.task_messages = [...(t.task_messages ?? []), ...taskMessages(messages, true)].slice(-8)
  }
  function upsert(t: ActiveTimerState) {
    const s = step(t.micro_step_id)
    check(
      s.status !== 'completed' &&
        (!d.active_timer_state || d.active_timer_state.micro_step_id === s.id) &&
        t.accumulated_sec >= 0,
    )
    if (!d.active_timer_state) bump(task(s.task_id))
    s.status = 'running'
    d.active_timer_state = t
  }
  function timed(id: string) {
    return d.micro_steps.some((s) => s.task_id === id && s.id === d.active_timer_state?.micro_step_id)
  }
  function reviewTask(id: string) {
    const t = task(id)
    check(t.status === 'active' && !timed(id))
    return t
  }
  function progress(id: string, completed: boolean, now: number) {
    const t = task(id)
    bump(t)
    if (completed) {
      endStep(t, false, now)
      t.stalled_replan_streak = 0
      t.last_progress_at = now
      t.last_progress_splits = t.split_event_count ?? 0
      t.last_progress_effective_sec = taskFacts(d, t).total
    }
    if (!t.goal_id) return
    const g = goal(t.goal_id)
    if (!g.stalled_replan_streak) return
    const f = goalFacts(d, g, now)
    if (completed || (f.observed && !f.isInputLow)) g.stalled_replan_streak = 0
  }
  function settle(seg: Settlement) {
    const s = step(seg.micro_step_id)
    check(
      d.active_timer_state?.micro_step_id === s.id &&
        seg.sessions.length &&
        seg.sessions.reduce((a, b) => a + b.duration_sec, 0) >=
          d.active_timer_state.accumulated_sec - (seg.idle_sec ?? 0),
    )
    for (const entry of seg.sessions) {
      check(
        entry.micro_step_id === s.id &&
          entry.duration_sec >= 0 &&
          !d.step_sessions.some((x) => x.id === entry.id),
      )
      d.step_sessions.push(entry)
    }
    s.status = seg.completed_at == null ? 'paused' : 'completed'
    if (seg.false_positive) d.settings.false_positive_count++
    s.completed_at = seg.completed_at ?? null
    progress(s.task_id, seg.completed_at != null, seg.completed_at ?? Date.now())
    d.active_timer_state = null
  }
  function expand(plan: Plan) {
    check(plan.steps.length >= 2 && plan.steps.length <= 6)
    const t = task(plan.id)
    t.expected_total_min = plan.steps.reduce((n, s) => n + s.est_minutes, 0)
    t.replan_baseline_at = Date.now()
    t.replan_baseline_splits = 0
    plan.steps.forEach((s, i) => {
      check(s.est_minutes >= 2 && s.est_minutes <= 60)
      add(plan.id, s, i)
    })
  }
  switch (command) {
    case 'snooze_task_for_today':
      task(p.id).snoozed_date = z.iso.date().nullable().parse(p.snoozed_date)
      break
    case 'save_task_messages': {
      const t = d.tasks.find((t) => t.id === p.id)
      check(t && (p.restore || !t.is_deleted))
      if (p.expected_messages !== undefined) compareSnapshot(t.task_messages ?? [], p.expected_messages)
      if (p.restore) {
        check(p.expected_messages !== undefined)
        t.task_messages = taskMessages(p.messages)
      } else appendMessages(t, p.messages)
      break
    }
    case 'commit_continue_task': {
      const t = task(p.id)
      check(t.status !== 'pending_split' && !timed(t.id) && Number.isSafeInteger(p.now) && p.now >= 0)
      const base = taskContinuationSnapshot(d, t)
      compareSnapshot(base, p.base_snapshot)
      const remaining = base.remaining_step_ids.length
      const outline = mergeTaskOutline(t.outline ?? [], p)
      if (p.kind === 'append_segment' || p.kind === 'adjust_remaining') {
        check(p.kind === 'append_segment' ? remaining === 0 : remaining > 0)
        check(p.steps.length >= 2 && p.steps.length <= 6)
        const total = taskFacts(d, t).total
        let order = 0
        for (const s of d.micro_steps) {
          if (s.task_id !== t.id) continue
          order = Math.max(order, s.sort_order + 1)
          if (s.status !== 'completed') s.is_deleted = true
        }
        for (const s of p.steps) {
          check(s.est_minutes >= 2 && s.est_minutes <= 60)
          add(t.id, { ...s, title: redactContext(s.title) }, order++)
        }
        t.expected_total_min = Math.ceil(total / 60) + p.steps.reduce((n, s) => n + s.est_minutes, 0)
        t.replan_baseline_at = t.last_progress_at = p.now
        t.replan_baseline_splits = t.last_progress_splits = t.split_event_count ?? 0
        t.stalled_replan_streak = 0
        t.last_progress_effective_sec = total
        t.progress_state = 'active'
        t.snoozed_date = null
      } else if (p.kind === 'finish_task') {
        check(!('steps' in p) && !('outline' in p) && base.progress_state !== 'completed')
        for (const s of d.micro_steps) if (s.task_id === t.id && s.status !== 'completed') s.is_deleted = true
        t.progress_state = 'completed'
        t.snoozed_date = null
      } else {
        check(p.kind === 'update_outline' && !('steps' in p) && p.outline?.length)
        t.progress_state = base.progress_state
        if (!remaining) {
          if (outline.some((o) => o.status === 'planned')) t.progress_state = 'segment_done'
          else if (base.progress_state === 'segment_done' && !outline.some((o) => o.status === 'in_progress'))
            t.progress_state = 'completed'
        }
      }
      t.status = t.progress_state === 'completed' ? 'completed' : 'active'
      t.outline = outline
      if (p.adjustment_note !== undefined)
        t.last_adjustment_note = continuityFields.shape.last_adjustment_note.parse(p.adjustment_note)
      if (p.messages !== undefined) appendMessages(t, p.messages)
      bump(t)
      break
    }
    case 'apply_consolidation':
      apply(d, 'save_user_profile', p.profile)
      d.ai_memories = d.ai_memories.filter((m) => !p.remove_ids.includes(m.id))
      // A retained memory may share the new note's topic.
      d.ai_memories = topMemories([...d.ai_memories, ...p.upsert])
      break
    case 'save_user_profile':
      check(
        p.role_stage.length <= 40 &&
          p.current_focus_note.length <= 160 &&
          p.common_blockers.length <= 6 &&
          p.common_blockers.every((s) => s.length <= 24) &&
          p.peak_periods.length <= 5 &&
          ['warm', 'direct', 'ultra_gentle'].includes(p.coach_tone) &&
          !hasSensitiveCredential(p),
      )
      d.user_profile = p
      break
    case 'upsert_library_material': {
      const old = d.material_library.find((m) => m.id === p.id)
      const row = browserMaterial(p, old)
      d.material_library = [row, ...d.material_library.filter((m) => m.id !== p.id)]
      break
    }
    case 'delete_library_material':
      d.material_library = d.material_library.filter((m) => m.id !== p.id)
      break
    case 'acknowledge_plan_review': {
      if (p.entity === 'task') {
        const t = reviewTask(p.id)
        bump(t)
        check((t.replan_baseline_at ?? null) === p.expected_baseline_at)
        if (p.base_snapshot) compareSnapshot(taskSnapshot(d, t), p.base_snapshot)
        const f = taskFacts(d, t)
        if (f.isOverrun)
          t.expected_total_min =
            Math.ceil(f.total / 60) +
            taskSnapshot(d, t).remaining_steps.reduce((n, s) => n + s.est_minutes, 0)
        t.replan_baseline_splits = t.split_event_count ?? 0
        t.replan_baseline_at = p.now
      } else {
        const g = goal(p.id)
        check(g.status === 'active' && (g.replan_baseline_at ?? null) === p.expected_baseline_at)
        if (p.base_snapshot) {
          check(!d.tasks.some((t) => t.goal_id === g.id && timed(t.id)))
          compareSnapshot(goalSnapshot(d, g, p.reviewed_at ?? p.now), p.base_snapshot)
        }
        g.split_event_count ??= 0
        g.replan_baseline_splits = g.split_event_count
        if (p.revised_weekly_budget_min != null) g.weekly_budget_min = budget(p.revised_weekly_budget_min)
        g.replan_baseline_at = p.now
      }
      break
    }
    case 'commit_replan_task': {
      const t = reviewTask(p.id)
      bump(t)
      const base = taskSnapshot(d, t)
      compareSnapshot(base, p.base_snapshot)
      check(base.remaining_steps.length && p.steps.length >= 2 && p.steps.length <= 6)
      if (taskFacts(d, t).hasTaskNewStallEvidence)
        t.stalled_replan_streak = (t.stalled_replan_streak ?? 0) + 1
      let order = 0
      for (const s of d.micro_steps)
        if (s.task_id === t.id && !s.is_deleted) {
          if (s.status === 'completed') order = Math.max(order, s.sort_order + 1)
          else s.is_deleted = true
        }
      for (const s of p.steps) {
        check(s.est_minutes >= 2 && s.est_minutes <= 60)
        add(t.id, s, order++)
      }
      t.expected_total_min =
        Math.ceil(base.effective_total_sec / 60) + p.steps.reduce((n, s) => n + s.est_minutes, 0)
      t.replan_count = (t.replan_count ?? 0) + 1
      t.replan_baseline_at = p.now
      t.replan_baseline_splits = base.split_event_count
      break
    }
    case 'commit_replan_goal': {
      const g = goal(p.id)
      const base = goalSnapshot(d, g, p.reviewed_at ?? p.now)
      compareSnapshot(base, p.base_snapshot)
      check(
        g.status === 'active' &&
          base.unexpanded_stages.length &&
          p.stages.length >= 1 &&
          p.stages.length <= 5,
      )
      check(!d.tasks.some((t) => t.goal_id === g.id && timed(t.id)))
      if (goalFacts(d, g, p.reviewed_at ?? p.now).hasGoalNewStallEvidence)
        g.stalled_replan_streak = (g.stalled_replan_streak ?? 0) + 1
      for (const s of base.unexpanded_stages) stage(s.id).is_deleted = true
      let order = d.stages.reduce(
        (n, s) => (s.goal_id === g.id && !s.is_deleted ? Math.max(n, s.sort_order + 1) : n),
        0,
      )
      for (const { id, title, timeframe = null, milestone = null, rhythm = null } of p.stages) {
        check(title.trim() && !d.stages.some((s) => s.id === id))
        d.stages.push({
          id,
          title,
          timeframe,
          milestone,
          rhythm,
          goal_id: g.id,
          sort_order: order++,
          status: 'unexpanded',
        })
      }
      if (p.horizon !== undefined) g.horizon = p.horizon
      if (p.feasibility_note !== undefined) g.feasibility_note = p.feasibility_note
      if (p.weekly_budget_min !== undefined) g.weekly_budget_min = budget(p.weekly_budget_min)
      g.replan_baseline_at = p.now
      g.split_event_count ??= 0
      g.replan_baseline_splits = g.split_event_count
      g.replan_count = (g.replan_count ?? 0) + 1
      break
    }
    case 'upsert_thought_thread':
      d.thought_threads = recentThreads([p, ...d.thought_threads.filter((t) => t.id !== p.id)])
      break
    case 'delete_thought_thread':
      d.thought_threads = d.thought_threads.filter((t) => t.id !== p.id)
      break
    case 'clear_thought_threads':
      d.thought_threads = []
      break
    case 'upsert_ai_memory': {
      check(
        p.topic.trim() &&
          p.topic.length <= 40 &&
          p.difficulty.length <= 80 &&
          p.effective_strategy.length <= 100 &&
          p.use_count >= 1 &&
          (p.scope === 'goal') === !!p.goal_id,
      )
      const old =
        d.ai_memories.find((m) => m.id === p.id) ??
        d.ai_memories.find(
          (m) =>
            m.scope === p.scope &&
            m.goal_id === p.goal_id &&
            normalizeTopic(m.topic) === normalizeTopic(p.topic) &&
            // Distinct W2 groups need separate completion counters even if their summaries match.
            (!m.source_split_group_id ||
              !p.source_split_group_id ||
              m.source_split_group_id === p.source_split_group_id),
        )
      if (old) {
        Object.assign(old, p, {
          id: old.id,
          created_at: old.created_at,
          use_count: old.use_count + Number(old.id !== p.id),
          source_split_group_id: p.source_split_group_id ?? old.source_split_group_id,
        })
      } else d.ai_memories.push(p)
      d.ai_memories = topMemories(d.ai_memories)
      break
    }
    case 'delete_ai_memory':
      d.ai_memories = d.ai_memories.filter((m) => m.id !== p.id)
      break
    case 'clear_ai_memories':
      d.ai_memories = d.ai_memories.filter((m) => p.scope && m.scope !== p.scope)
      break
    case 'boost_ai_memory_by_split_group':
      for (const m of d.ai_memories) {
        if (m.source_split_group_id !== p.split_group_id) continue
        m.use_count++
        m.updated_at = p.at
      }
      d.ai_memories = topMemories(d.ai_memories)
      break
    case 'save_execution_preferences':
      d.execution_preferences = p
      break
    case 'commit_w1_long_term_goal':
    case 'commit_expand_stage': {
      const { goal_id, stage_id, tasks } = p
      if (command === 'commit_w1_long_term_goal') {
        check(
          p.stages.length >= 2 &&
            p.stages.length <= 5 &&
            p.title.trim() &&
            p.background_summary.length <= 300 &&
            !d.goals.some((g) => g.id === goal_id) &&
            p.stages.some((s) => s.id === stage_id),
        )
        d.goals.push({
          ...initialReview,
          weekly_budget_min: budget(p.weekly_budget_min),
          replan_baseline_at: p.created_at,
          split_event_count: 0,
          replan_baseline_splits: 0,
          id: goal_id,
          title: p.title,
          background_summary: p.background_summary,
          horizon: p.horizon ?? null,
          feasibility_note: p.feasibility_note ?? null,
          created_at: p.created_at,
          status: 'active',
        })
        p.stages.forEach(({ id, title, timeframe = null, milestone = null, rhythm = null }, sort_order) => {
          check(title.trim() && !d.stages.some((s) => s.id === id))
          d.stages.push({
            id,
            title,
            timeframe,
            milestone,
            rhythm,
            goal_id,
            sort_order,
            status: 'unexpanded',
          })
        })
      }
      const target = stage(stage_id)
      check(target.goal_id === goal_id && target.status === 'unexpanded')
      target.status = 'active'
      check(tasks.length >= 2 && tasks.length <= 5 && tasks.filter((t) => t.steps.length).length === 1)
      for (const { steps, ...t } of tasks) {
        check(t.title.trim() && !d.tasks.some((x) => x.id === t.id) && (steps.length || !t.is_today_focus))
        d.tasks.push({
          id: t.id, title: t.title, background_summary: t.background_summary, is_today_focus: t.is_today_focus,
          ...initialTask,
          goal_id,
          stage_id,
          status: steps.length ? 'active' : 'pending_split',
        })
        if (steps.length) expand({ ...t, steps })
      }
      break
    }
    case 'commit_expand_task': {
      const t = task(p.id)
      check(t.status === 'pending_split' && p.title.trim())
      Object.assign(t, {
        title: p.title,
        background_summary: p.background_summary,
        status: 'active',
        is_today_focus: p.is_today_focus,
      })
      expand(p)
      break
    }
    case 'quick_start': {
      const title = p.title.trim()
      check(title && p.est_minutes <= 15 && !d.tasks.some((t) => t.id === p.task_id))
      d.tasks.push({
        ...initialTask,
        expected_total_min: p.est_minutes,
        replan_baseline_at: Date.now(),
        id: p.task_id,
        title,
        background_summary: '',
        status: 'active',
        is_today_focus: true,
        goal_id: null,
        stage_id: null,
        is_deleted: false,
      })
      add(p.task_id, { id: p.step_id, title, est_minutes: p.est_minutes }, 0)
      break
    }
    case 'commit_w1_single_task': {
      const { steps, outline, linked_material_ids, goal_note, ...t } = p
      for (const row of d.material_library)
        if (row.persisted && linked_material_ids?.includes(row.id))
          row.linked_task_ids = linkedTaskIds([...(row.linked_task_ids ?? []), t.id])
      check(t.title.trim() && !d.tasks.some((x) => x.id === t.id))
      d.tasks.push({
        id: t.id, title: t.title, background_summary: t.background_summary,
        ...initialTask,
        status: steps.length ? 'active' : 'pending_split',
        is_today_focus: !!steps.length && t.is_today_focus,
        goal_note: continuityFields.shape.goal_note.parse(goal_note) ?? null,
        outline: taskOutlineSchema.parse(
          (outline ?? []).map(({ title }) => ({ id: crypto.randomUUID(), title, status: 'planned' })),
        ),
        progress_state: 'active',
        goal_id: null,
        stage_id: null,
      })
      if (steps.length) expand(p)
      break
    }
    case 'commit_w2_split': {
      const old = step(p.id),
        running = d.active_timer_state?.micro_step_id === p.id
      check(
        old.status !== 'completed' &&
          p.steps.length >= 2 &&
          p.steps.length <= 3 &&
          (!running || !!p.timer) &&
          running === !!p.settlement,
      )
      if (p.settlement) {
        check(p.settlement.micro_step_id === p.id && p.settlement.completed_at == null)
        settle(p.settlement)
      }
      d.micro_steps = d.micro_steps.filter((s) => s !== old)
      for (const s of d.micro_steps)
        if (s.task_id === old.task_id && s.sort_order > old.sort_order) s.sort_order += p.steps.length - 1
      p.steps.forEach((s, i) => {
        check(s.id !== old.id && s.est_minutes >= 2 && s.est_minutes <= 5)
        add(old.task_id, s, old.sort_order + i, old.stuck_count + 1, p.id)
      })
      const first = p.steps[0].id
      for (const row of d.step_sessions)
        if (row.micro_step_id === old.id) {
          row.micro_step_id = first
          row.carried_from_split = true
        }
      if (p.timer) {
        check(p.timer.micro_step_id === first)
        upsert(p.timer)
      }
      const t = task(old.task_id)
      bump(t)
      t.split_event_count = (t.split_event_count ?? 0) + 1
      if (t.goal_id) {
        const g = goal(t.goal_id)
        if (g.split_event_count != null) g.split_event_count++
      }
      if (p.background_patch) t.background_summary = (t.background_summary + '\n' + p.background_patch).trim()
      break
    }
    case 'change': {
      switch (p.kind) {
        case 'goal':
          goal(p.id).title = p.title
          break
        case 'goal_background':
          check(p.title.length <= 300)
          goal(p.id).background_summary = p.title
          break
        case 'stage_title':
          stage(p.id).title = p.title
          break
        case 'task_background':
          bump(task(p.id))
          task(p.id).background_summary = p.title
          break
        case 'delete_parent': {
          if (p.parent === 'goal') {
            goal(p.id).is_deleted = true
            for (const s of d.stages) if (s.goal_id === p.id) s.is_deleted = true
          } else if (p.parent === 'stage') stage(p.id).is_deleted = true
          else task(p.id).is_deleted = true
          const ids = new Set<string>()
          for (const t of d.tasks) {
            if ((p.parent === 'goal' ? t.goal_id : p.parent === 'stage' ? t.stage_id : t.id) !== p.id)
              continue
            t.is_deleted = true
            t.is_today_focus = false
            ids.add(t.id)
          }
          for (const m of d.material_library)
            m.linked_task_ids = m.linked_task_ids?.filter((id) => !ids.has(id))
          for (const s of d.micro_steps)
            if (ids.has(s.task_id)) {
              check(d.active_timer_state?.micro_step_id !== s.id)
              s.is_deleted = true
            }
          break
        }
        case 'task_title':
          bump(task(p.id))
          task(p.id).title = p.title
          break
        case 'step_title':
          bump(task(step(p.id).task_id))
          step(p.id).title = p.title
          break
        case 'focus':
          task(p.id).is_today_focus = p.value
          break
        case 'complete': {
          const s = step(p.id)
          check(s.status === 'todo' || s.status === 'paused')
          s.status = 'completed'
          s.completed_at = p.at
          progress(s.task_id, true, p.at)
          break
        }
        case 'add':
          check(task(p.id).status !== 'pending_split')
          bump(task(p.id))
          Object.assign(task(p.id), { status: 'active', progress_state: 'active', snoozed_date: null })
          add(
            p.id,
            p.step,
            d.micro_steps.reduce((n, s) => (s.task_id === p.id ? Math.max(s.sort_order + 1, n) : n), 0),
          )
          break
        case 'delete': {
          const s = step(p.id)
          check(d.active_timer_state?.micro_step_id !== s.id)
          s.is_deleted = true
          bump(task(s.task_id))
          if (s.status !== 'completed' || !d.micro_steps.some((x) => x.task_id === s.task_id && !x.is_deleted))
            endStep(task(s.task_id), true)
          if (!s.split_group_id) break
          const first = d.micro_steps.find(
            (x) => !x.is_deleted && x.task_id === s.task_id && x.split_group_id === s.split_group_id,
          )
          if (first)
            for (const row of d.step_sessions) if (row.micro_step_id === p.id) row.micro_step_id = first.id
          break
        }
      }
      break
    }
    case 'upsert_active_timer':
      upsert(p)
      break
    case 'settle_timer_sessions':
      settle(p)
      break
    case 'import_data': {
      const liveTasks = new Set(p.tasks.filter((t) => !t.is_deleted).map((t) => t.id))
      const threads = p.thought_threads ?? []
      check(new Set(threads.map((thread) => thread.id)).size === threads.length)
      if ('theme' in p.settings) checkTheme(p.settings.theme)
      if ('idle_pause_min' in p.settings) checkIdlePause(p.settings.idle_pause_min)
      return {
        ...p,
        tasks: p.tasks.map((t) => ({ ...t, ...continuityFields.parse(t) })),
        user_profile: { ...emptyProfile(), ...p.user_profile, pending_consolidation: null },
        material_library: (p.material_library ?? []).map(
          ({ id, name, kind, summary, user_note, linked_goal_id, linked_task_ids, note_text, created_at, updated_at }) => ({
            id,
            name,
            kind,
            summary,
            user_note,
            linked_goal_id,
            linked_task_ids: linkedTaskIds(linked_task_ids, liveTasks),
            created_at,
            updated_at,
            persisted: true,
            ...(kind === 'note'
              ? { note_text: note_text ?? '', availability: 'ready' as const }
              : { availability: 'missing' as const }),
          }),
        ),
        thought_threads: recentThreads(threads),
        ai_memories: topMemories(
          (p.ai_memories ?? []).filter((m) => m.scope !== 'goal' || p.goals.some((g) => g.id === m.goal_id)),
        ),
        settings: {
          ...p.settings,
          theme: p.settings.theme ?? 'light',
          idle_pause_min: p.settings.idle_pause_min ?? 0,
          api_key: null,
          disclosure_accepted: false,
        },
        active_timer_state: null,
        debug_logs: d.debug_logs,
      }
    }
    case 'clear_plaintext_api_key':
      d.settings.api_key = null
      break
    case 'save_settings':
      if ('theme' in p) checkTheme(p.theme)
      if ('idle_pause_min' in p) checkIdlePause(p.idle_pause_min)
      Object.assign(d.settings, p)
      break
    case 'append_debug_log':
      d.debug_logs.unshift(p)
      d.debug_logs = d.debug_logs.slice(0, 50)
      break
    case 'clear_debug_logs':
      d.debug_logs = []
      break
    case 'clear_business_data':
      return {
        ...emptyData(),
        ai_memories: d.ai_memories.filter((m) => m.scope !== 'goal'),
        settings: d.settings,
        execution_preferences: d.execution_preferences,
        debug_logs: d.debug_logs,
      }
  }
  d.micro_steps.sort((a, b) => a.sort_order - b.sort_order)
  return d
}

function hasTimerParents(data: DataState, stepId: string) {
  const step = data.micro_steps.find((s) => s.id === stepId && !s.is_deleted)
  if (!step?.task_id || step.status === 'completed' || step.completed_at != null) return false
  const task = data.tasks.find((t) => t.id === step.task_id)
  if (!task || task.is_deleted) return false
  if (task.goal_id && !data.goals.some((g) => g.id === task.goal_id && !g.is_deleted)) return false
  return (
    !task.stage_id ||
    (!!task.goal_id &&
      data.stages.some((s) => s.id === task.stage_id && !s.is_deleted && s.goal_id === task.goal_id))
  )
}

export class BrowserStorageAdapter implements StorageAdapter {
  private key = 'focusos.m1'
  constructor(private storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage) {}
  private read(): DataState {
    const data = emptyData()
    const value = this.storage.getItem(this.key)
    if (!value) return data
    const isRecord = (item: unknown): item is Record<string, unknown> =>
      !!item && typeof item === 'object' && !Array.isArray(item)
    let cached: unknown
    try {
      cached = JSON.parse(value)
    } catch {
      return data
    }
    if (!isRecord(cached)) return data
    for (const [key, baseline] of Object.entries(data)) {
      const saved = cached[key]
      if (Array.isArray(baseline) && Array.isArray(saved))
        Object.assign(data, { [key]: saved.filter(isRecord) })
    }
    for (const key of ['settings', 'execution_preferences'] as const) {
      const fields = cached[key]
      if (!isRecord(fields)) continue
      for (const [field, baseline] of Object.entries(data[key])) {
        const saved = fields[field]
        if (Array.isArray(baseline)) {
          if (Array.isArray(saved))
            Object.assign(data[key], { [field]: saved.filter((v) => typeof v === 'string') })
        } else if (
          baseline === null
            ? typeof saved === 'string'
            : typeof baseline === 'object'
              ? isRecord(saved)
              : typeof saved === typeof baseline
        ) {
          Object.assign(data[key], { [field]: saved })
        }
      }
    }
    const prefs = cached.execution_preferences
    if (isRecord(prefs)) {
      const { step_preset, step_min_min, step_max_min } = prefs
      if (step_preset === 'custom' || step_preset === 'light' || step_preset === 'pomodoro' || step_preset === 'deep')
        data.execution_preferences.step_preset = step_preset
      if (typeof step_min_min === 'number') data.execution_preferences.step_min_min = step_min_min
      if (typeof step_max_min === 'number') data.execution_preferences.step_max_min = step_max_min
    }
    if (isRecord(cached.user_profile)) Object.assign(data.user_profile, cached.user_profile)
    data.tasks = data.tasks.map((t) => ({ ...initialTask, ...t }))
    data.goals = data.goals.map((g) => ({
      ...initialReview,
      weekly_budget_min: null,
      split_event_count: null,
      replan_baseline_splits: null,
      ...g,
    }))
    const active = cached.active_timer_state
    if (
      isRecord(active) &&
      active.id === 'current' &&
      typeof active.guard_enabled === 'boolean' &&
      typeof active.micro_step_id === 'string' &&
      active.micro_step_id &&
      hasTimerParents(data, active.micro_step_id) &&
      Number.isSafeInteger(active.started_at_mono) &&
      Number.isSafeInteger(active.started_at_wall) &&
      Number.isSafeInteger(active.last_checkpoint_wall) &&
      typeof active.accumulated_sec === 'number' &&
      Number.isSafeInteger(active.accumulated_sec) &&
      active.accumulated_sec >= 0
    )
      Object.assign(data, { active_timer_state: active })
    for (const step of data.micro_steps) {
      if (step.status === 'running' && step.id !== data.active_timer_state?.micro_step_id)
        step.status = 'paused'
    }
    data.thought_threads = recentThreads(data.thought_threads)
    if (data.settings.theme !== 'dark') data.settings.theme = 'light'
    return data
  }
  async load() {
    const d = this.read()
    syncBrowserLibrary(d.material_library)
    return d
  }
  async write(...mutation: Mutation) {
    checkMemoryWrite(mutation)
    // Mutate a private snapshot synchronously; publish only after all checks succeed.
    const next = apply(this.read(), ...mutation)
    this.storage.setItem(this.key, JSON.stringify(next))
    if (
      mutation[0] === 'import_data' ||
      mutation[0] === 'clear_business_data' ||
      mutation[0] === 'commit_w1_single_task' ||
      (mutation[0] === 'change' && mutation[1].kind === 'delete_parent') ||
      mutation[0].endsWith('_library_material')
    )
      syncBrowserLibrary(
        next.material_library,
        mutation[0] === 'import_data' || mutation[0] === 'clear_business_data',
        mutation[0] === 'upsert_library_material' ? mutation[1] : undefined,
      )
  }
}
