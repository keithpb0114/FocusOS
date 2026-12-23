import type { ContextSourceMeta, MaterialBackup } from './context'
import type { HandoffProposal, InteractiveWidget, ReactStep } from './widgets'

export type GoalStatus = 'active' | 'completed' | 'paused'
export type StageStatus = 'unexpanded' | 'active' | 'completed'
export type TaskStatus = 'pending_split' | 'active' | 'completed'
export type MicroStepStatus = 'todo' | 'running' | 'paused' | 'completed'

export type CoachTone = 'warm' | 'direct' | 'ultra_gentle'

export type ProfilePatch = Partial<Pick<UserProfile,
  'role_stage' | 'peak_periods' | 'common_blockers' | 'current_focus_note' | 'coach_tone'
>>
export const COGNITIVE_TAGS = [
  'micro_commitment',
  'ugly_first_draft',
  'zeigarnik_offload',
  'affect_labeling',
  'woop_obstacle',
  'timebox_rhythm',
] as const

export interface MemoryNote {
  scope: MemoryScope
  topic: string
  difficulty: string
  effective_strategy: string
  cognitive_tag?: (typeof COGNITIVE_TAGS)[number]
}
export interface MemoryMergeOp {
  remove_ids: string[]
  upsert: MemoryNote[]
}
export interface ProfileConsolidationProposal {
  id: string
  source: 'dialogue_hint' | 'weekly_auto' | 'manual'
  summary: string
  profile_patch?: ProfilePatch
  memory_ops?: MemoryMergeOp
  source_memory_fingerprints?: Record<string, string>
  created_at: number
}

export interface UserProfile {
  auto_consolidate_weekly?: boolean
  last_consolidated_at?: number | null
  last_consolidate_attempt_at?: number | null
  pending_consolidation?: ProfileConsolidationProposal | null
  role_stage: string
  peak_periods: string[]
  common_blockers: string[]
  current_focus_note: string
  coach_tone: CoachTone
  completed_at: number | null
  updated_at: number
}

export function emptyProfile(): UserProfile {
  return {
    auto_consolidate_weekly: true,
    last_consolidated_at: null,
    last_consolidate_attempt_at: null,
    pending_consolidation: null,
    role_stage: '',
    peak_periods: [],
    common_blockers: [],
    current_focus_note: '',
    coach_tone: 'warm',
    completed_at: null,
    updated_at: 0,
  }
}

export interface GoalReplanSnapshot {
  title: string
  background_summary: string
  horizon: string | null
  weekly_budget_min: number | null
  replan_baseline_at: number | null
  stalled_replan_streak: number
  split_event_count: number | null
  replan_baseline_splits: number | null
  epoch_completed_step_count: number
  epoch_split_count: number | null
  recent_completed_steps: { title: string; completed_at: number }[]
  completed_step_count: number
  effective_total_sec: number
  total_split_events: number
  unexpanded_stages: {
    id: string
    title: string
    timeframe: string | null
    milestone: string | null
    rhythm: string | null
    sort_order: number
  }[]
  other_stage_ids: string[]
}

export interface TaskReplanSnapshot {
  title: string
  background_summary: string
  replan_baseline_at: number | null
  replan_baseline_splits: number
  split_event_count: number
  last_progress_at: number | null
  last_progress_splits: number | null
  last_progress_effective_sec: number | null
  stalled_replan_streak: number
  effective_total_sec: number
  remaining_steps: {
    id: string
    title: string
    est_minutes: number
    status: 'todo' | 'paused'
    sort_order: number
  }[]
  completed_step_ids: string[]
}

interface ReviewBaseline {
  replan_count?: number
  replan_baseline_at?: number | null
  stalled_replan_streak?: number
}

export interface Goal extends ReviewBaseline {
  split_event_count?: number | null
  replan_baseline_splits?: number | null
  weekly_budget_min?: number | null
  is_deleted?: boolean
  id: string
  title: string
  background_summary: string
  horizon?: string | null
  feasibility_note?: string | null
  status: GoalStatus
  created_at: number
}

export interface Stage {
  is_deleted?: boolean
  id: string
  goal_id: string
  title: string
  sort_order: number
  timeframe?: string | null
  milestone?: string | null
  rhythm?: string | null
  status: StageStatus
}

export type TaskProgressState = 'active' | 'segment_done' | 'completed'
export interface TaskOutlineItem {
  id: string
  title: string
  status: 'planned' | 'in_progress' | 'done' | 'skipped'
}
export interface TaskDialogueMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  created_at: number
}
export interface TaskContinuationSnapshot {
  task_id: string
  status: TaskStatus
  progress_state: TaskProgressState
  plan_revision: number
  remaining_step_ids: string[]
  completed_step_ids: string[]
  outline_signature: string
}
export interface Task extends ReviewBaseline {
  goal_note?: string | null
  outline?: TaskOutlineItem[]
  progress_state?: TaskProgressState
  snoozed_date?: string | null
  last_adjustment_note?: string | null
  last_engaged_at?: number | null
  task_messages?: TaskDialogueMessage[]
  plan_revision?: number
  expected_total_min?: number | null
  split_event_count?: number
  last_progress_at?: number | null
  last_progress_splits?: number | null
  last_progress_effective_sec?: number | null
  replan_baseline_splits?: number
  is_deleted?: boolean
  id: string
  goal_id: string | null
  stage_id: string | null
  title: string
  background_summary: string
  status: TaskStatus
  is_today_focus: boolean
}

export interface MicroStep {
  id: string
  task_id: string
  title: string
  est_minutes: number
  stuck_count: number
  status: MicroStepStatus
  sort_order: number
  is_deleted: boolean
  completed_at?: number | null
  split_group_id?: string | null
}

export interface ScheduleBlock {
  id: string
  task_id: string
  local_date: string
  sort_order: number
}

export interface StepSession {
  id: string
  micro_step_id: string
  local_date: string
  started_at: number
  ended_at: number
  duration_sec: number
  carried_from_split: boolean
  deducted_for_distraction: boolean
}

export interface ActiveTimerState {
  id: 'current'
  micro_step_id: string
  started_at_mono: number
  started_at_wall: number
  accumulated_sec: number
  last_checkpoint_wall: number
  guard_enabled: boolean
}

export type Theme = 'light' | 'dark'

export interface GuardSettings {
  theme: Theme
  guard_enabled_default: boolean
  guard_grace_sec: number
  idle_pause_min: number
  distraction_keywords: string[]
  distraction_processes: string[]
  onboarding_completed: boolean
  false_positive_count: number
}
export interface AppSettings extends GuardSettings {
  disclosure_accepted: boolean
  api_key: string | null
}
export interface DebugLogEntry {
  id: string
  created_at: number
  workflow: 'W1' | 'W2' | 'TASK_CONTINUE' | 'CHAT' | 'REPLAN_GOAL' | 'REPLAN_TASK' | 'CONSOLIDATE'
  attempt: number
  result: string
  local_ms: number
  api_ms: number
  trace?: string | null
}
export type MemoryScope = 'goal' | 'reflection' | 'coping'
export interface AiMemoryEntry {
  id: string
  scope: MemoryScope
  goal_id: string | null
  source_split_group_id: string | null
  topic: string
  difficulty: string
  effective_strategy: string
  cognitive_tag: string | null
  use_count: number
  created_at: number
  updated_at: number
}
export type StepPreset = 'light' | 'pomodoro' | 'deep' | 'custom'

export function resolveStepBounds(prefs: Partial<ExecutionPreferences> = {}) {
  const preset = prefs.step_preset ?? (prefs.step_mode === 'ultra_light' ? 'light' : 'pomodoro')
  const clamp = (value: number | undefined, fallback: number) =>
    Number.isFinite(value) ? Math.min(60, Math.max(2, Math.round(value!))) : fallback
  const max = preset === 'custom' ? clamp(prefs.step_max_min, 30)
    : { light: 15, pomodoro: 30, deep: 50 }[preset]
  const suggestedMin = preset === 'custom' ? Math.min(max, clamp(prefs.step_min_min, 2))
    : { light: 5, pomodoro: 15, deep: 30 }[preset]
  const firstMax = preset === 'custom' && suggestedMin > 15
    ? max
    : preset === 'light' ? 5 : preset === 'pomodoro' ? 10 : Math.min(max, 15)
  return { preset, min: 2, max, firstMax, suggestedMin, suggestedMax: max,
    subsequentMin: preset === 'custom' ? suggestedMin : 2 }
}
export type StepBounds = ReturnType<typeof resolveStepBounds>

export interface ExecutionPreferences {
  step_preset?: StepPreset
  step_min_min?: number
  step_max_min?: number
  step_mode: 'standard' | 'ultra_light'
  resistance: Record<string, number>
  habits: string[]
}
export interface ThoughtMessage {
  react_step?: ReactStep
  id: string
  role: 'user' | 'assistant'
  content: string
  widgets?: InteractiveWidget[]
  handoff_proposal?: HandoffProposal | null
  created_at: number
}

export type DialogueStanceMode = 'listen' | 'advise' | 'balanced'
export interface ThreadStance {
  mode: DialogueStanceMode
  note?: string
  source: 'user' | 'model'
  revision: number
  updated_at: number
}
export interface ThoughtThread {
  stance?: ThreadStance | null
  stance_revision?: number
  id: string
  title: string
  messages: ThoughtMessage[]
  handed_off_to?: 'single_task' | 'long_term_goal' | null
  created_at: number
  updated_at: number
}

export interface DataState {
  user_profile: UserProfile
  material_library: ContextSourceMeta[]
  thought_threads: ThoughtThread[]
  goals: Goal[]
  stages: Stage[]
  tasks: Task[]
  micro_steps: MicroStep[]
  schedule_blocks: ScheduleBlock[]
  step_sessions: StepSession[]
  active_timer_state: ActiveTimerState | null
  settings: AppSettings
  execution_preferences: ExecutionPreferences
  debug_logs: DebugLogEntry[]
  ai_memories: AiMemoryEntry[]
}
export type Entities = Pick<
  DataState,
  'goals' | 'stages' | 'tasks' | 'micro_steps' | 'schedule_blocks' | 'step_sessions'
>
export interface Backup extends Entities {
  user_profile?: UserProfile
  material_library?: MaterialBackup[]
  thought_threads: ThoughtThread[]
  ai_memories: AiMemoryEntry[]
  settings: GuardSettings & { disclosure_accepted: false }
  execution_preferences: ExecutionPreferences
}
export type StepInput = Pick<MicroStep, 'id' | 'title' | 'est_minutes'>
export interface Plan extends Pick<Task, 'id' | 'title' | 'background_summary' | 'is_today_focus' | 'goal_note'> {
  outline?: { title: string }[]
  linked_material_ids?: string[]
  steps: StepInput[]
}
export interface StagePlan {
  goal_id: string
  stage_id: string
  tasks: Plan[]
}
export interface GoalPlan
  extends StagePlan, Pick<Goal, 'weekly_budget_min' | 'horizon' | 'feasibility_note'> {
  title: string
  background_summary: string
  created_at: number
  stages: Pick<Stage, 'id' | 'title' | 'timeframe' | 'milestone' | 'rhythm'>[]
}
export interface Settlement {
  idle_sec?: number
  false_positive?: boolean
  micro_step_id: string
  sessions: StepSession[]
  completed_at?: number
}
export interface Split {
  id: string
  steps: StepInput[]
  background_patch?: string
  settlement?: Settlement
  timer?: ActiveTimerState
}
