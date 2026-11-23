import type {
  AppSettingKey,
  AppSettings,
  Goal,
  MicroStep,
  ScheduleBlock,
  Stage,
  StepSession,
  Task,
} from '../../domain';

export type SettingKey = AppSettingKey | (string & {});

export interface TaskNode {
  task: Task;
  microSteps: MicroStep[];
}

export interface StageNode {
  stage: Stage;
  tasks: TaskNode[];
}

export interface GoalNode {
  goal: Goal;
  stages: StageNode[];
  /** 兼容存在 goal_id 但 stage_id === null 的任务 */
  directTasks: TaskNode[];
}

export interface GoalTree {
  /** 长期大目标四层树（按 sort_order 升序） */
  goals: GoalNode[];
  /** 「眼前一件事」独立任务（goal_id === null && stage_id === null，归入「日常零散」分组） */
  looseTasks: TaskNode[];
}

/**
 * 确认卡统一原子提交载荷：
 * - 「长期大目标」：传入 goal + stages + tasks + microSteps
 * - 「眼前一件事」：goal 省略或为 null，stages 为空或省略，tasks 中的任务 goal_id=null, stage_id=null
 */
export interface CommitActionPlanPayload {
  goal?: Goal | null;
  stages?: Stage[];
  tasks: Task[];
  microSteps: MicroStep[];
  scheduleBlocks?: ScheduleBlock[];
}

export interface StorageAdapter {
  // Entities & Tree
  listGoals(): Promise<Goal[]>;
  getGoalTree(): Promise<GoalTree>;

  upsertGoal(goal: Goal): Promise<void>;
  deleteGoal(id: string): Promise<void>;

  upsertStage(stage: Stage): Promise<void>;
  deleteStage(id: string): Promise<void>;

  upsertTask(task: Task): Promise<void>;
  deleteTask(id: string): Promise<void>;

  upsertMicroStep(step: MicroStep): Promise<void>;
  deleteMicroStep(id: string): Promise<void>;

  commitActionPlan(payload: CommitActionPlanPayload): Promise<void>;

  // Schedule & Sessions
  listScheduleBlocks(date?: string): Promise<ScheduleBlock[]>;
  upsertScheduleBlock(block: ScheduleBlock): Promise<void>;

  listStepSessions(date?: string): Promise<StepSession[]>;
  appendStepSession(session: StepSession): Promise<void>;
  deleteStepSessionsByStep(stepId: string): Promise<void>;

  /** 清空全部业务实体数据，绝不删除 api_key 或 disclosure_accepted */
  clearBusinessData(): Promise<void>;

  // App Settings
  getSettings(): Promise<AppSettings>;
  peekSettings?(): AppSettings;
  saveSetting(key: SettingKey, value: string): Promise<void>;
  deleteSetting(key: SettingKey): Promise<void>;
}
