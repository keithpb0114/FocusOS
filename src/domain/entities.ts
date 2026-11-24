import type {
  GoalStatus,
  MicroStepStatus,
  ScheduleBlockStatus,
  SlotType,
  StageStatus,
  TaskStatus,
} from './enums';

/** 当前应用展示版本号（单一事实源，随版本演进同步更新并渲染于前端顶栏） */
export const APP_VERSION = 'v0.2' as const;

/** 初始与演化「目标背景摘要」字符上限 */
export const BACKGROUND_SUMMARY_MAX_LENGTH = 300;

export interface Goal {
  id: string;
  title: string;
  status: GoalStatus;
  background_summary: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface Stage {
  id: string;
  goal_id: string;
  title: string;
  done_signal: string;
  status: StageStatus;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface Task {
  id: string;
  goal_id: string | null;
  stage_id: string | null;
  title: string;
  status: TaskStatus;
  background_summary: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface MicroStep {
  id: string;
  task_id: string;
  title: string;
  est_minutes: number;
  status: MicroStepStatus;
  elapsed_seconds: number;
  stuck_count: number;
  sort_order: number;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ScheduleBlock {
  id: string;
  task_id: string;
  schedule_date: string;
  slot_type: SlotType;
  start_time: string | null;
  end_time: string | null;
  status: ScheduleBlockStatus;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface StepSession {
  id: string;
  micro_step_id: string;
  started_at: string;
  ended_at: string | null;
  duration_seconds: number;
  session_date: string;
  /** 通过再拆细迁移的既有投入，接棒步骤未完成时也计入当日时长。 */
  carried_from_split?: true;
}

export type AppSettingKey = 'api_key' | 'disclosure_accepted' | 'disclosure_accepted_at';

export interface AppSettingRecord {
  key: AppSettingKey;
  value: string;
  updated_at: string;
}

export interface AppSettings {
  api_key: string | null;
  disclosure_accepted: boolean;
  disclosure_accepted_at: string | null;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  api_key: null,
  disclosure_accepted: false,
  disclosure_accepted_at: null,
};

/** Slice 3 预留：1 分钟撤销机制实体快照（当前零业务逻辑） */
export interface UndoEntitySnapshot {
  goals: Goal[];
  stages: Stage[];
  tasks: Task[];
  micro_steps: MicroStep[];
  schedule_blocks: ScheduleBlock[];
}

/** Slice 3 预留：本次新建实体 ID 清单 */
export interface UndoCreatedIds {
  goals: string[];
  stages: string[];
  tasks: string[];
  micro_steps: string[];
  schedule_blocks: string[];
}

/** Slice 3 预留：1 分钟撤销栈条目 */
export interface UndoEntry {
  id: string;
  summary: string;
  created_at: string;
  expires_at: string;
  created_ids: UndoCreatedIds;
  previous_snapshot: UndoEntitySnapshot;
}
