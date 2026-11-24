import type {
  AppSettings,
  Goal,
  MicroStep,
  ScheduleBlock,
  Stage,
  StepSession,
  Task,
} from '../../domain';
import type {
  CalculateTimerSettlement,
  CommitActionPlanPayload,
  CommitLocalExpansionPayload,
  CommitLocalExpansionResult,
  GoalEdit,
  GoalTree,
  MicroStepEdit,
  ReplaceMicroStepWithSplitPayload,
  ReplaceMicroStepWithSplitResult,
  SettingKey,
  StageEdit,
  StorageAdapter,
  TaskEdit,
  TimerSegment,
} from './StorageAdapter';

const NOT_CONNECTED_ERROR =
  'SqliteStorageAdapter 尚未接通 Tauri 2 运行时（Slice 1 预留 Stub，请在浏览器开发态使用 BrowserStorageAdapter）';

export class SqliteStorageAdapter implements StorageAdapter {
  public readonly dbUrl: string;

  constructor(dbUrl = 'sqlite:focusos.db') {
    this.dbUrl = dbUrl;
  }

  private unimplemented(): never {
    throw new Error(NOT_CONNECTED_ERROR);
  }

  async listGoals(): Promise<Goal[]> {
    return this.unimplemented();
  }

  async getGoalTree(): Promise<GoalTree> {
    return this.unimplemented();
  }

  async upsertGoal(_goal: Goal): Promise<void> {
    return this.unimplemented();
  }

  async updateGoal(_id: string, _patch: GoalEdit): Promise<void> {
    return this.unimplemented();
  }

  async deleteGoal(_id: string): Promise<void> {
    return this.unimplemented();
  }

  async upsertStage(_stage: Stage): Promise<void> {
    return this.unimplemented();
  }

  async updateStage(_id: string, _patch: StageEdit): Promise<void> {
    return this.unimplemented();
  }

  async deleteStage(_id: string): Promise<void> {
    return this.unimplemented();
  }

  async upsertTask(_task: Task): Promise<void> {
    return this.unimplemented();
  }

  async updateTask(_id: string, _patch: TaskEdit): Promise<void> {
    return this.unimplemented();
  }

  async deleteTask(_id: string): Promise<void> {
    return this.unimplemented();
  }

  async upsertMicroStep(_step: MicroStep): Promise<void> {
    return this.unimplemented();
  }

  async insertMicroStep(_step: MicroStep): Promise<void> {
    return this.unimplemented();
  }

  async updateMicroStep(_id: string, _patch: MicroStepEdit, _expectedStatus?: MicroStep['status']): Promise<boolean> {
    return this.unimplemented();
  }

  async deleteMicroStep(_id: string): Promise<void> {
    return this.unimplemented();
  }

  async beginTimerSegment(_stepId: string, _segment: TimerSegment): Promise<MicroStep | null> {
    return this.unimplemented();
  }

  async finishTimerSegment(_stepId: string, _segmentId: string, _calculate: CalculateTimerSettlement): Promise<boolean> {
    return this.unimplemented();
  }

  async recoverTimerSegment(_stepId: string, _calculate: CalculateTimerSettlement): Promise<boolean> {
    return this.unimplemented();
  }

  async commitActionPlan(_payload: CommitActionPlanPayload): Promise<void> {
    return this.unimplemented();
  }

  async replaceMicroStepWithSplit(_payload: ReplaceMicroStepWithSplitPayload): Promise<ReplaceMicroStepWithSplitResult> {
    return this.unimplemented();
  }

  async commitLocalExpansion(_payload: CommitLocalExpansionPayload): Promise<CommitLocalExpansionResult> {
    return this.unimplemented();
  }

  async listScheduleBlocks(_date?: string): Promise<ScheduleBlock[]> {
    return this.unimplemented();
  }

  async upsertScheduleBlock(_block: ScheduleBlock): Promise<void> {
    return this.unimplemented();
  }

  async insertScheduleBlock(_block: ScheduleBlock): Promise<void> {
    return this.unimplemented();
  }

  async completeScheduleBlock(_id: string, _updatedAt: string): Promise<void> {
    return this.unimplemented();
  }

  async listStepSessions(_date?: string): Promise<StepSession[]> {
    return this.unimplemented();
  }

  async appendStepSession(_session: StepSession): Promise<void> {
    return this.unimplemented();
  }

  async deleteStepSessionsByStep(_stepId: string): Promise<void> {
    return this.unimplemented();
  }

  async clearBusinessData(): Promise<void> {
    return this.unimplemented();
  }

  async getSettings(): Promise<AppSettings> {
    return this.unimplemented();
  }

  async saveSetting(_key: SettingKey, _value: string): Promise<void> {
    return this.unimplemented();
  }

  async deleteSetting(_key: SettingKey): Promise<void> {
    return this.unimplemented();
  }
}
