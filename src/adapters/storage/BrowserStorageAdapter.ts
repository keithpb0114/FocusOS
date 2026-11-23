import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type Goal,
  type MicroStep,
  type ScheduleBlock,
  type Stage,
  type StepSession,
  type Task,
} from '../../domain';
import type {
  CommitActionPlanPayload,
  GoalNode,
  GoalTree,
  SettingKey,
  StageNode,
  StorageAdapter,
  TaskNode,
} from './StorageAdapter';

export const ENTITIES_STORAGE_KEY = 'focusos_v1_entities';
export const SETTINGS_STORAGE_KEY = 'focusos_v1_settings';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface BrowserStorageAdapterOptions {
  storage?: StorageLike;
}

interface EntitiesStoreSnapshot {
  version: 1;
  goals: Goal[];
  stages: Stage[];
  tasks: Task[];
  microSteps: MicroStep[];
  scheduleBlocks: ScheduleBlock[];
  stepSessions: StepSession[];
}

function createEmptyEntitiesSnapshot(): EntitiesStoreSnapshot {
  return {
    version: 1,
    goals: [],
    stages: [],
    tasks: [],
    microSteps: [],
    scheduleBlocks: [],
    stepSessions: [],
  };
}

function createMemoryStorage(): StorageLike {
  const store = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    setItem(key: string, value: string): void {
      store.set(key, value);
    },
    removeItem(key: string): void {
      store.delete(key);
    },
  };
}

function deepClone<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (typeof globalThis.structuredClone === 'function') {
    return globalThis.structuredClone(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => deepClone(item)) as unknown as T;
  }
  const cloned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    cloned[k] = deepClone(v);
  }
  return cloned as T;
}

function compareCodePoints(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareByOrderAndCreatedAt<T extends { sort_order: number; created_at: string }>(
  a: T,
  b: T,
): number {
  if (a.sort_order !== b.sort_order) {
    return a.sort_order - b.sort_order;
  }
  return compareCodePoints(a.created_at, b.created_at);
}

function upsertById<T extends { id: string }>(list: T[], item: T): T[] {
  const cloned = deepClone(item);
  const index = list.findIndex((existing) => existing.id === cloned.id);
  if (index >= 0) {
    const next = list.slice();
    next[index] = cloned;
    return next;
  }
  return [...list, cloned];
}

function isValidEntitiesShape(value: unknown): value is EntitiesStoreSnapshot {
  if (value === null || typeof value !== 'object') {
    return false;
  }
  const candidate = value as Partial<EntitiesStoreSnapshot>;
  return (
    candidate.version === 1 &&
    Array.isArray(candidate.goals) &&
    Array.isArray(candidate.stages) &&
    Array.isArray(candidate.tasks) &&
    Array.isArray(candidate.microSteps) &&
    Array.isArray(candidate.scheduleBlocks) &&
    Array.isArray(candidate.stepSessions)
  );
}

function resolveStorageBackend(injected?: StorageLike): { backend: StorageLike; isMemoryFallback: boolean } {
  if (injected) {
    return { backend: injected, isMemoryFallback: false };
  }

  try {
    if (typeof globalThis.localStorage !== 'undefined' && globalThis.localStorage !== null) {
      const ls = globalThis.localStorage;
      const probeKey = '__focusos_storage_probe__';
      ls.setItem(probeKey, '1');
      ls.removeItem(probeKey);
      return { backend: ls, isMemoryFallback: false };
    }
  } catch {
    // 非 DOM、无权限或隐私模式下自动退化至内存兜底
  }

  return { backend: createMemoryStorage(), isMemoryFallback: true };
}

export class BrowserStorageAdapter implements StorageAdapter {
  private readonly backend: StorageLike;
  public readonly isMemoryFallback: boolean;

  constructor(options?: BrowserStorageAdapterOptions) {
    const resolved = resolveStorageBackend(options?.storage);
    this.backend = resolved.backend;
    this.isMemoryFallback = resolved.isMemoryFallback;
  }

  private readEntities(): EntitiesStoreSnapshot {
    try {
      const raw = this.backend.getItem(ENTITIES_STORAGE_KEY);
      if (!raw) {
        return createEmptyEntitiesSnapshot();
      }
      const parsed: unknown = JSON.parse(raw);
      if (!isValidEntitiesShape(parsed)) {
        return createEmptyEntitiesSnapshot();
      }
      return deepClone(parsed);
    } catch {
      return createEmptyEntitiesSnapshot();
    }
  }

  private writeEntities(snapshot: EntitiesStoreSnapshot): void {
    const serialized = JSON.stringify(snapshot);
    this.backend.setItem(ENTITIES_STORAGE_KEY, serialized);
  }

  private readSettingsMap(): Record<string, string> {
    try {
      const raw = this.backend.getItem(SETTINGS_STORAGE_KEY);
      if (!raw) {
        return {};
      }
      const parsed: unknown = JSON.parse(raw);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {};
      }
      const result: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === 'string') {
          result[k] = v;
        } else if (typeof v === 'boolean') {
          result[k] = String(v);
        }
      }
      return result;
    } catch {
      return {};
    }
  }

  private writeSettingsMap(settings: Record<string, string>): void {
    this.backend.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  }

  async listGoals(): Promise<Goal[]> {
    const snapshot = this.readEntities();
    return deepClone(snapshot.goals.slice().sort(compareByOrderAndCreatedAt));
  }

  async getGoalTree(): Promise<GoalTree> {
    const snapshot = this.readEntities();
    const goalsSorted = snapshot.goals.slice().sort(compareByOrderAndCreatedAt);
    const stagesSorted = snapshot.stages.slice().sort(compareByOrderAndCreatedAt);
    const tasksSorted = snapshot.tasks.slice().sort(compareByOrderAndCreatedAt);
    const stepsSorted = snapshot.microSteps.slice().sort(compareByOrderAndCreatedAt);

    const stepsByTask = new Map<string, MicroStep[]>();
    for (const step of stepsSorted) {
      const list = stepsByTask.get(step.task_id) ?? [];
      list.push(deepClone(step));
      stepsByTask.set(step.task_id, list);
    }

    const buildTaskNode = (task: Task): TaskNode => ({
      task: deepClone(task),
      microSteps: stepsByTask.get(task.id) ?? [],
    });

    const stagesByGoal = new Map<string, Stage[]>();
    for (const stage of stagesSorted) {
      const list = stagesByGoal.get(stage.goal_id) ?? [];
      list.push(stage);
      stagesByGoal.set(stage.goal_id, list);
    }

    const tasksByStage = new Map<string, TaskNode[]>();
    const directTasksByGoal = new Map<string, TaskNode[]>();
    const looseTasks: TaskNode[] = [];

    for (const task of tasksSorted) {
      const node = buildTaskNode(task);
      if (task.stage_id !== null) {
        const list = tasksByStage.get(task.stage_id) ?? [];
        list.push(node);
        tasksByStage.set(task.stage_id, list);
      } else if (task.goal_id !== null) {
        const list = directTasksByGoal.get(task.goal_id) ?? [];
        list.push(node);
        directTasksByGoal.set(task.goal_id, list);
      } else {
        looseTasks.push(node);
      }
    }

    const goals: GoalNode[] = goalsSorted.map((goal) => {
      const goalStages = stagesByGoal.get(goal.id) ?? [];
      const stageNodes: StageNode[] = goalStages.map((stage) => ({
        stage: deepClone(stage),
        tasks: tasksByStage.get(stage.id) ?? [],
      }));
      return {
        goal: deepClone(goal),
        stages: stageNodes,
        directTasks: directTasksByGoal.get(goal.id) ?? [],
      };
    });

    return {
      goals,
      looseTasks,
    };
  }

  async upsertGoal(goal: Goal): Promise<void> {
    const snapshot = this.readEntities();
    snapshot.goals = upsertById(snapshot.goals, goal);
    this.writeEntities(snapshot);
  }

  async deleteGoal(id: string): Promise<void> {
    const snapshot = this.readEntities();
    const stageIds = new Set(
      snapshot.stages.filter((stage) => stage.goal_id === id).map((stage) => stage.id),
    );
    const taskIds = new Set(
      snapshot.tasks
        .filter(
          (task) => task.goal_id === id || (task.stage_id !== null && stageIds.has(task.stage_id)),
        )
        .map((task) => task.id),
    );
    const stepIds = new Set(
      snapshot.microSteps.filter((step) => taskIds.has(step.task_id)).map((step) => step.id),
    );

    snapshot.goals = snapshot.goals.filter((goal) => goal.id !== id);
    snapshot.stages = snapshot.stages.filter((stage) => !stageIds.has(stage.id));
    snapshot.tasks = snapshot.tasks.filter((task) => !taskIds.has(task.id));
    snapshot.microSteps = snapshot.microSteps.filter((step) => !stepIds.has(step.id));
    snapshot.scheduleBlocks = snapshot.scheduleBlocks.filter((block) => !taskIds.has(block.task_id));
    snapshot.stepSessions = snapshot.stepSessions.filter(
      (session) => !stepIds.has(session.micro_step_id),
    );

    this.writeEntities(snapshot);
  }

  async upsertStage(stage: Stage): Promise<void> {
    const snapshot = this.readEntities();
    if (!snapshot.goals.some((goal) => goal.id === stage.goal_id)) {
      return;
    }
    snapshot.stages = upsertById(snapshot.stages, stage);
    this.writeEntities(snapshot);
  }

  async deleteStage(id: string): Promise<void> {
    const snapshot = this.readEntities();
    const taskIds = new Set(
      snapshot.tasks.filter((task) => task.stage_id === id).map((task) => task.id),
    );
    const stepIds = new Set(
      snapshot.microSteps.filter((step) => taskIds.has(step.task_id)).map((step) => step.id),
    );

    snapshot.stages = snapshot.stages.filter((stage) => stage.id !== id);
    snapshot.tasks = snapshot.tasks.filter((task) => !taskIds.has(task.id));
    snapshot.microSteps = snapshot.microSteps.filter((step) => !stepIds.has(step.id));
    snapshot.scheduleBlocks = snapshot.scheduleBlocks.filter((block) => !taskIds.has(block.task_id));
    snapshot.stepSessions = snapshot.stepSessions.filter(
      (session) => !stepIds.has(session.micro_step_id),
    );

    this.writeEntities(snapshot);
  }

  async upsertTask(task: Task): Promise<void> {
    const snapshot = this.readEntities();
    snapshot.tasks = upsertById(snapshot.tasks, task);
    this.writeEntities(snapshot);
  }

  async deleteTask(id: string): Promise<void> {
    const snapshot = this.readEntities();
    const stepIds = new Set(
      snapshot.microSteps.filter((step) => step.task_id === id).map((step) => step.id),
    );

    snapshot.tasks = snapshot.tasks.filter((task) => task.id !== id);
    snapshot.microSteps = snapshot.microSteps.filter((step) => !stepIds.has(step.id));
    snapshot.scheduleBlocks = snapshot.scheduleBlocks.filter((block) => block.task_id !== id);
    snapshot.stepSessions = snapshot.stepSessions.filter(
      (session) => !stepIds.has(session.micro_step_id),
    );

    this.writeEntities(snapshot);
  }

  async upsertMicroStep(step: MicroStep): Promise<void> {
    const snapshot = this.readEntities();
    if (!snapshot.tasks.some((task) => task.id === step.task_id)) {
      return;
    }
    snapshot.microSteps = upsertById(snapshot.microSteps, step);
    this.writeEntities(snapshot);
  }

  async deleteMicroStep(id: string): Promise<void> {
    const snapshot = this.readEntities();
    // 严格对齐 SQLite DDL：schedule_blocks 仅关联 task_id，删除单步仅级联删除 step_sessions
    snapshot.microSteps = snapshot.microSteps.filter((step) => step.id !== id);
    snapshot.stepSessions = snapshot.stepSessions.filter(
      (session) => session.micro_step_id !== id,
    );

    this.writeEntities(snapshot);
  }

  async commitActionPlan(payload: CommitActionPlanPayload): Promise<void> {
    const draft = this.readEntities();

    if (payload.goal) {
      draft.goals = upsertById(draft.goals, payload.goal);
    }
    for (const stage of payload.stages ?? []) {
      draft.stages = upsertById(draft.stages, stage);
    }
    for (const task of payload.tasks) {
      draft.tasks = upsertById(draft.tasks, task);
    }
    for (const step of payload.microSteps) {
      draft.microSteps = upsertById(draft.microSteps, step);
    }
    for (const block of payload.scheduleBlocks ?? []) {
      draft.scheduleBlocks = upsertById(draft.scheduleBlocks, block);
    }

    // 事务前全量外键完整性校验
    const goalIds = new Set(draft.goals.map((g) => g.id));
    const stageById = new Map(draft.stages.map((s) => [s.id, s]));
    const taskIds = new Set(draft.tasks.map((t) => t.id));

    for (const stage of draft.stages) {
      if (!goalIds.has(stage.goal_id)) {
        throw new Error(`Stage(${stage.id}) 引用了不存在的 Goal(${stage.goal_id})`);
      }
    }

    for (const task of draft.tasks) {
      if (task.goal_id !== null && !goalIds.has(task.goal_id)) {
        throw new Error(`Task(${task.id}) 引用了不存在的 Goal(${task.goal_id})`);
      }
      if (task.stage_id !== null) {
        const parentStage = stageById.get(task.stage_id);
        if (!parentStage) {
          throw new Error(`Task(${task.id}) 引用了不存在的 Stage(${task.stage_id})`);
        }
        if (task.goal_id === null || parentStage.goal_id !== task.goal_id) {
          throw new Error(`Task(${task.id}) 的 goal_id 与所属 Stage(${task.stage_id}) 不一致`);
        }
      }
    }

    for (const step of draft.microSteps) {
      if (!taskIds.has(step.task_id)) {
        throw new Error(`MicroStep(${step.id}) 引用了不存在的 Task(${step.task_id})`);
      }
    }

    for (const block of draft.scheduleBlocks) {
      if (!taskIds.has(block.task_id)) {
        throw new Error(`ScheduleBlock(${block.id}) 引用了不存在的 Task(${block.task_id})`);
      }
    }

    // 单次原子持久化（若存储层抛 QuotaExceededError 等异常，原状态未被覆写）
    this.writeEntities(draft);
  }

  async listScheduleBlocks(date?: string): Promise<ScheduleBlock[]> {
    const snapshot = this.readEntities();
    const filtered =
      date !== undefined
        ? snapshot.scheduleBlocks.filter((block) => block.schedule_date === date)
        : snapshot.scheduleBlocks.slice();

    filtered.sort((a, b) => {
      const dateCmp = compareCodePoints(a.schedule_date, b.schedule_date);
      if (dateCmp !== 0) {
        return dateCmp;
      }
      const slotCmp = compareCodePoints(a.slot_type, b.slot_type);
      if (slotCmp !== 0) {
        return slotCmp;
      }
      return compareByOrderAndCreatedAt(a, b);
    });

    return deepClone(filtered);
  }

  async upsertScheduleBlock(block: ScheduleBlock): Promise<void> {
    const snapshot = this.readEntities();
    if (!snapshot.tasks.some((task) => task.id === block.task_id)) {
      return;
    }
    snapshot.scheduleBlocks = upsertById(snapshot.scheduleBlocks, block);
    this.writeEntities(snapshot);
  }

  async listStepSessions(date?: string): Promise<StepSession[]> {
    const snapshot = this.readEntities();
    const filtered =
      date !== undefined
        ? snapshot.stepSessions.filter((session) => session.session_date === date)
        : snapshot.stepSessions.slice();

    filtered.sort((a, b) => compareCodePoints(a.started_at, b.started_at));
    return deepClone(filtered);
  }

  async appendStepSession(session: StepSession): Promise<void> {
    const snapshot = this.readEntities();
    if (!snapshot.microSteps.some((step) => step.id === session.micro_step_id)) {
      return;
    }
    snapshot.stepSessions = upsertById(snapshot.stepSessions, session);
    this.writeEntities(snapshot);
  }

  async deleteStepSessionsByStep(stepId: string): Promise<void> {
    const snapshot = this.readEntities();
    snapshot.stepSessions = snapshot.stepSessions.filter(
      (session) => session.micro_step_id !== stepId,
    );
    this.writeEntities(snapshot);
  }

  async clearBusinessData(): Promise<void> {
    // 仅重置业务实体键，绝不修改 SETTINGS_STORAGE_KEY（保护 api_key 与 disclosure_accepted）
    this.writeEntities(createEmptyEntitiesSnapshot());
  }

  peekSettings(): AppSettings {
    const map = this.readSettingsMap();
    const result: AppSettings = {
      api_key:
        typeof map.api_key === 'string' && map.api_key.length > 0
          ? map.api_key
          : DEFAULT_APP_SETTINGS.api_key,
      disclosure_accepted: map.disclosure_accepted === 'true',
      disclosure_accepted_at:
        typeof map.disclosure_accepted_at === 'string' && map.disclosure_accepted_at.length > 0
          ? map.disclosure_accepted_at
          : DEFAULT_APP_SETTINGS.disclosure_accepted_at,
    };
    return deepClone(result);
  }

  async getSettings(): Promise<AppSettings> {
    return this.peekSettings();
  }

  async saveSetting(key: SettingKey, value: string): Promise<void> {
    const map = this.readSettingsMap();
    map[key] = value;
    this.writeSettingsMap(map);
  }

  async deleteSetting(key: SettingKey): Promise<void> {
    const map = this.readSettingsMap();
    delete map[key];
    this.writeSettingsMap(map);
  }
}
