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
  CommitActionPlanPayload,
  GoalTree,
  SettingKey,
  StorageAdapter,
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

  async deleteGoal(_id: string): Promise<void> {
    return this.unimplemented();
  }

  async upsertStage(_stage: Stage): Promise<void> {
    return this.unimplemented();
  }

  async deleteStage(_id: string): Promise<void> {
    return this.unimplemented();
  }

  async upsertTask(_task: Task): Promise<void> {
    return this.unimplemented();
  }

  async deleteTask(_id: string): Promise<void> {
    return this.unimplemented();
  }

  async upsertMicroStep(_step: MicroStep): Promise<void> {
    return this.unimplemented();
  }

  async deleteMicroStep(_id: string): Promise<void> {
    return this.unimplemented();
  }

  async commitActionPlan(_payload: CommitActionPlanPayload): Promise<void> {
    return this.unimplemented();
  }

  async listScheduleBlocks(_date?: string): Promise<ScheduleBlock[]> {
    return this.unimplemented();
  }

  async upsertScheduleBlock(_block: ScheduleBlock): Promise<void> {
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
