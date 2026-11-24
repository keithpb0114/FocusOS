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

export interface ReplaceMicroStepWithSplitPayload {
  sourceStepId: string;
  expectedSourceTitle?: string;
  replacementSteps: MicroStep[];
  backgroundPatch?: {
    goalId?: string | null;
    taskId?: string | null;
    mergedSummary: string;
    expectedSummary?: string;
  } | null;
}

export interface ReplaceMicroStepWithSplitResult {
  removedStepId: string;
  insertedSteps: MicroStep[];
  reparentedSessionIds: string[];
  updatedGoal?: Goal | null;
  updatedTask?: Task | null;
}

export interface CommitLocalExpansionPayload {
  targetType: 'stage' | 'task';
  expectedTargetTitle?: string;
  stageId?: string;
  taskId?: string;
  newTasks: Task[];
  newMicroSteps: MicroStep[];
  backgroundPatch?: {
    goalId: string;
    mergedSummary: string;
    expectedSummary?: string;
  } | null;
}

export interface CommitLocalExpansionResult {
  updatedStage: Stage | null;
  updatedTask: Task | null;
  insertedTasks: Task[];
  insertedSteps: MicroStep[];
  updatedGoal: Goal | null;
}

export const ENTITY_NOT_FOUND_OR_CLEARED = 'ENTITY_NOT_FOUND_OR_CLEARED';

export class EntityNotFoundOrClearedError extends Error {
  readonly code = ENTITY_NOT_FOUND_OR_CLEARED;

  constructor(entity: string, id: string) {
    super(`${entity}(${id}) 已不存在。`);
  }
}

export interface TimerSegment {
  id: string;
  startedAtMs: number;
}

export type CalculateTimerSettlement = (step: MicroStep, segment: TimerSegment) => {
  updatedStep: MicroStep;
  newSessions: StepSession[];
};

export type GoalEdit = Partial<Pick<Goal, 'title' | 'background_summary' | 'updated_at'>>;
export type StageEdit = Partial<Pick<Stage, 'title' | 'done_signal' | 'updated_at'>>;
export type TaskEdit = Partial<Pick<Task, 'title' | 'status' | 'background_summary' | 'updated_at'>>;
export type MicroStepEdit = Partial<
  Pick<MicroStep, 'title' | 'est_minutes' | 'status' | 'elapsed_seconds' | 'completed_at' | 'updated_at'>
>;

export interface StorageAdapter {
  // Entities & Tree
  listGoals(): Promise<Goal[]>;
  getGoalTree(): Promise<GoalTree>;

  upsertGoal(goal: Goal): Promise<void>;
  updateGoal(id: string, patch: GoalEdit): Promise<void>;
  deleteGoal(id: string): Promise<void>;

  upsertStage(stage: Stage): Promise<void>;
  updateStage(id: string, patch: StageEdit): Promise<void>;
  deleteStage(id: string): Promise<void>;

  upsertTask(task: Task): Promise<void>;
  updateTask(id: string, patch: TaskEdit): Promise<void>;
  deleteTask(id: string): Promise<void>;

  upsertMicroStep(step: MicroStep): Promise<void>;
  insertMicroStep(step: MicroStep): Promise<void>;
  updateMicroStep(id: string, patch: MicroStepEdit, expectedStatus?: MicroStep['status']): Promise<boolean>;
  deleteMicroStep(id: string): Promise<void>;

  beginTimerSegment(stepId: string, segment: TimerSegment): Promise<MicroStep | null>;
  finishTimerSegment(stepId: string, segmentId: string, calculate: CalculateTimerSettlement): Promise<boolean>;
  recoverTimerSegment(stepId: string, calculate: CalculateTimerSettlement): Promise<boolean>;

  commitActionPlan(payload: CommitActionPlanPayload): Promise<void>;
  replaceMicroStepWithSplit(payload: ReplaceMicroStepWithSplitPayload): Promise<ReplaceMicroStepWithSplitResult>;
  commitLocalExpansion(payload: CommitLocalExpansionPayload): Promise<CommitLocalExpansionResult>;

  // Schedule & Sessions
  listScheduleBlocks(date?: string): Promise<ScheduleBlock[]>;
  upsertScheduleBlock(block: ScheduleBlock): Promise<void>;
  insertScheduleBlock(block: ScheduleBlock): Promise<void>;
  completeScheduleBlock(id: string, updatedAt: string): Promise<void>;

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
