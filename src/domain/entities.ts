export type GoalStatus = 'active' | 'completed' | 'paused'
export type StageStatus = 'unexpanded' | 'active' | 'completed'
export type TaskStatus = 'pending_split' | 'active' | 'completed'
export type MicroStepStatus = 'todo' | 'running' | 'paused' | 'completed'

export interface Goal {
  id: string
  title: string
  background_summary: string
  status: GoalStatus
  created_at: number
}

export interface Stage {
  id: string
  goal_id: string
  title: string
  sort_order: number
  status: StageStatus
}

export interface Task {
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
