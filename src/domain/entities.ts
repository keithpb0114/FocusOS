import type { HandoffProposal, InteractiveWidget } from './widgets'

export type GoalStatus = 'active' | 'completed' | 'paused'
export type StageStatus = 'unexpanded' | 'active' | 'completed'
export type TaskStatus = 'pending_split' | 'active' | 'completed'
export type MicroStepStatus = 'todo' | 'running' | 'paused' | 'completed'

export interface Goal {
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

export interface Task {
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
  workflow: 'W1' | 'W2' | 'CHAT'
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
export interface ExecutionPreferences {
  step_mode: 'standard' | 'ultra_light'
  resistance: Record<string, number>
  habits: string[]
}
export interface ThoughtMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  widgets?: InteractiveWidget[]
  handoff_proposal?: HandoffProposal | null
  created_at: number
}

export interface ThoughtThread {
  id: string
  title: string
  messages: ThoughtMessage[]
  handed_off_to?: 'single_task' | 'long_term_goal' | null
  created_at: number
  updated_at: number
}

export interface DataState {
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
  thought_threads: ThoughtThread[]
  ai_memories: AiMemoryEntry[]
  settings: GuardSettings & { disclosure_accepted: false }
  execution_preferences: ExecutionPreferences
}
export type StepInput = Pick<MicroStep, 'id' | 'title' | 'est_minutes'>
export interface Plan extends Pick<Task, 'id' | 'title' | 'background_summary' | 'is_today_focus'> {
  steps: StepInput[]
}
export interface StagePlan {
  goal_id: string
  stage_id: string
  tasks: Plan[]
}
export interface GoalPlan extends StagePlan, Pick<Goal, 'horizon' | 'feasibility_note'> {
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
