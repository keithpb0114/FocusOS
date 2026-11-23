// 目标状态（3 态）
export const GOAL_STATUSES = ['active', 'completed', 'paused'] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];
export function isGoalStatus(value: unknown): value is GoalStatus {
  return typeof value === 'string' && (GOAL_STATUSES as readonly string[]).includes(value);
}

// 阶段状态（3 态）
export const STAGE_STATUSES = ['unexpanded', 'active', 'completed'] as const;
export type StageStatus = (typeof STAGE_STATUSES)[number];
export function isStageStatus(value: unknown): value is StageStatus {
  return typeof value === 'string' && (STAGE_STATUSES as readonly string[]).includes(value);
}

// 任务状态（3 态）
export const TASK_STATUSES = ['pending_split', 'active', 'completed'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export function isTaskStatus(value: unknown): value is TaskStatus {
  return typeof value === 'string' && (TASK_STATUSES as readonly string[]).includes(value);
}

// 最小步骤状态（4 态）
export const MICRO_STEP_STATUSES = ['todo', 'running', 'paused', 'completed'] as const;
export type MicroStepStatus = (typeof MICRO_STEP_STATUSES)[number];
export function isMicroStepStatus(value: unknown): value is MicroStepStatus {
  return typeof value === 'string' && (MICRO_STEP_STATUSES as readonly string[]).includes(value);
}

// 每日时段排程状态（2 态）
export const SCHEDULE_BLOCK_STATUSES = ['scheduled', 'completed'] as const;
export type ScheduleBlockStatus = (typeof SCHEDULE_BLOCK_STATUSES)[number];
export function isScheduleBlockStatus(value: unknown): value is ScheduleBlockStatus {
  return (
    typeof value === 'string' &&
    (SCHEDULE_BLOCK_STATUSES as readonly string[]).includes(value)
  );
}

// 每日时段类型（4 态）
export const SLOT_TYPES = ['morning', 'afternoon', 'evening', 'custom'] as const;
export type SlotType = (typeof SLOT_TYPES)[number];
export function isSlotType(value: unknown): value is SlotType {
  return typeof value === 'string' && (SLOT_TYPES as readonly string[]).includes(value);
}

// W1 初始破冰三模式入口（3 态）
export const W1_MODES = ['long_term_goal', 'single_task', 'brain_dump'] as const;
export type W1Mode = (typeof W1_MODES)[number];
export function isW1Mode(value: unknown): value is W1Mode {
  return typeof value === 'string' && (W1_MODES as readonly string[]).includes(value);
}
