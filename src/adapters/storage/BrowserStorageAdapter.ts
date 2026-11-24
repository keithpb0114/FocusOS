import {
  BACKGROUND_SUMMARY_MAX_LENGTH,
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type Goal,
  type MicroStep,
  type ScheduleBlock,
  type Stage,
  type StepSession,
  type Task,
} from '../../domain';
import { EntityNotFoundOrClearedError } from './StorageAdapter';
import type {
  CalculateTimerSettlement,
  CommitActionPlanPayload,
  CommitLocalExpansionPayload,
  CommitLocalExpansionResult,
  GoalEdit,
  GoalNode,
  GoalTree,
  MicroStepEdit,
  ReplaceMicroStepWithSplitPayload,
  ReplaceMicroStepWithSplitResult,
  SettingKey,
  StageEdit,
  StageNode,
  StorageAdapter,
  TaskEdit,
  TaskNode,
  TimerSegment,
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
  timerSegments?: Record<string, TimerSegment>;
}

const inMemoryTimerLocks = new WeakMap<StorageLike, Set<string>>();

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

function requireEntity<T extends { id: string }>(list: T[], id: string, entity: string): T {
  const record = list.find((item) => item.id === id);
  if (!record) {
    throw new EntityNotFoundOrClearedError(entity, id);
  }
  return record;
}

function requireStage(snapshot: EntitiesStoreSnapshot, id: string): Stage {
  const stage = requireEntity(snapshot.stages, id, 'Stage');
  requireEntity(snapshot.goals, stage.goal_id, 'Goal');
  return stage;
}

function requireTaskParents(snapshot: EntitiesStoreSnapshot, task: Task): void {
  if (task.goal_id !== null) {
    requireEntity(snapshot.goals, task.goal_id, 'Goal');
  }
  if (task.stage_id !== null && requireStage(snapshot, task.stage_id).goal_id !== task.goal_id) {
    throw new EntityNotFoundOrClearedError('Stage', task.stage_id);
  }
}

function requireTask(snapshot: EntitiesStoreSnapshot, id: string): Task {
  const task = requireEntity(snapshot.tasks, id, 'Task');
  requireTaskParents(snapshot, task);
  return task;
}

function requireStep(snapshot: EntitiesStoreSnapshot, id: string): MicroStep {
  const step = requireEntity(snapshot.microSteps, id, 'MicroStep');
  requireTask(snapshot, step.task_id);
  return step;
}

function requireNewIds(existing: ReadonlyArray<{ id: string }>, incoming: ReadonlyArray<{ id: string }>): void {
  const usedIds = new Set(existing.map(({ id }) => id));
  for (const { id } of incoming) {
    if (!id.trim() || usedIds.has(id)) {
      throw new Error('新条目的标识重复了，请重新生成草案。');
    }
    usedIds.add(id);
  }
}

function applySummaryPatch(
  entity: Goal | Task,
  patch: { mergedSummary: string; expectedSummary?: string },
  updatedAt: string,
): void {
  const summary = patch.mergedSummary.trim();
  if (summary.length === 0 || summary.length > BACKGROUND_SUMMARY_MAX_LENGTH) {
    throw new Error(`背景摘要需要填写 1–${BACKGROUND_SUMMARY_MAX_LENGTH} 字。`);
  }
  if (patch.expectedSummary !== undefined && patch.expectedSummary !== entity.background_summary) {
    throw new Error('背景摘要已有新改动，可以取消同步摘要后再保存。');
  }
  entity.background_summary = summary;
  entity.updated_at = updatedAt;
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
  private readonly locks: LockManager | undefined;
  private readonly ownedTimerLocks = new Map<string, { segmentId: string; release: () => Promise<void> }>();
  public readonly isMemoryFallback: boolean;

  constructor(options?: BrowserStorageAdapterOptions) {
    const resolved = resolveStorageBackend(options?.storage);
    this.backend = resolved.backend;
    this.isMemoryFallback = resolved.isMemoryFallback;
    this.locks = typeof window !== 'undefined' && !options?.storage && !resolved.isMemoryFallback
      ? window.navigator.locks
      : undefined;
  }

  private async withBusinessLock<T>(operation: () => T): Promise<T> {
    return this.locks ? this.locks.request(ENTITIES_STORAGE_KEY, async () => operation()) : operation();
  }

  private async acquireTimerLock(stepId: string): Promise<(() => Promise<void>) | null> {
    if (this.locks) {
      const locks = this.locks;
      return new Promise((resolve, reject) => {
        const request = locks.request(`${ENTITIES_STORAGE_KEY}:timer:${stepId}`, { ifAvailable: true }, (lock) => {
          if (!lock) {
            resolve(null);
            return;
          }
          return new Promise<void>((release) => resolve(async () => {
            release();
            await request;
          }));
        });
        void request.catch(reject);
      });
    }

    // Memory and injected adapters share the same synchronous backend within one JavaScript realm.
    let backendLocks = inMemoryTimerLocks.get(this.backend);
    if (!backendLocks) {
      backendLocks = new Set();
      inMemoryTimerLocks.set(this.backend, backendLocks);
    }
    if (backendLocks.has(stepId)) {
      return null;
    }
    const activeLocks = backendLocks;
    activeLocks.add(stepId);
    return async () => { activeLocks.delete(stepId); };
  }

  private holdTimerLock(stepId: string, segmentId: string, release: () => Promise<void>): void {
    const releaseOnClose = async () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('pagehide', releaseOnClose);
      }
      this.ownedTimerLocks.delete(stepId);
      await release();
    };
    this.ownedTimerLocks.set(stepId, { segmentId, release: releaseOnClose });
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', releaseOnClose);
    }
  }

  private readEntities(): EntitiesStoreSnapshot {
    const raw = this.backend.getItem(ENTITIES_STORAGE_KEY);
    if (!raw) {
      return createEmptyEntitiesSnapshot();
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isValidEntitiesShape(parsed)) {
        return createEmptyEntitiesSnapshot();
      }
      return parsed;
    } catch {
      return createEmptyEntitiesSnapshot();
    }
  }

  private writeEntities(snapshot: EntitiesStoreSnapshot): void {
    for (const stepId of Object.keys(snapshot.timerSegments ?? {})) {
      if (!snapshot.microSteps.some((step) => step.id === stepId)) {
        delete snapshot.timerSegments?.[stepId];
      }
    }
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
    await this.withBusinessLock(() => {
      const snapshot = this.readEntities();
      snapshot.goals = upsertById(snapshot.goals, goal);
      this.writeEntities(snapshot);
    });
  }

  async updateGoal(id: string, patch: GoalEdit): Promise<void> {
    await this.withBusinessLock(() => {
      const snapshot = this.readEntities();
      Object.assign(requireEntity(snapshot.goals, id, 'Goal'), patch);
      this.writeEntities(snapshot);
    });
  }

  async deleteGoal(id: string): Promise<void> {
    await this.withBusinessLock(() => {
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
    });
  }

  async upsertStage(stage: Stage): Promise<void> {
    await this.withBusinessLock(() => {
      const snapshot = this.readEntities();
      requireEntity(snapshot.goals, stage.goal_id, 'Goal');
      snapshot.stages = upsertById(snapshot.stages, stage);
      this.writeEntities(snapshot);
    });
  }

  async updateStage(id: string, patch: StageEdit): Promise<void> {
    await this.withBusinessLock(() => {
      const snapshot = this.readEntities();
      Object.assign(requireStage(snapshot, id), patch);
      this.writeEntities(snapshot);
    });
  }

  async deleteStage(id: string): Promise<void> {
    await this.withBusinessLock(() => {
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
    });
  }

  async upsertTask(task: Task): Promise<void> {
    await this.withBusinessLock(() => {
      const snapshot = this.readEntities();
      requireTaskParents(snapshot, task);
      snapshot.tasks = upsertById(snapshot.tasks, task);
      this.writeEntities(snapshot);
    });
  }

  async updateTask(id: string, patch: TaskEdit): Promise<void> {
    await this.withBusinessLock(() => {
      const snapshot = this.readEntities();
      Object.assign(requireTask(snapshot, id), patch);
      this.writeEntities(snapshot);
    });
  }

  async deleteTask(id: string): Promise<void> {
    await this.withBusinessLock(() => {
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
    });
  }

  async upsertMicroStep(step: MicroStep): Promise<void> {
    await this.withBusinessLock(() => {
      const snapshot = this.readEntities();
      requireTask(snapshot, step.task_id);
      snapshot.microSteps = upsertById(snapshot.microSteps, step);
      this.writeEntities(snapshot);
    });
  }

  async insertMicroStep(step: MicroStep): Promise<void> {
    await this.withBusinessLock(() => {
      const snapshot = this.readEntities();
      const task = requireTask(snapshot, step.task_id);
      if (snapshot.microSteps.some((existing) => existing.id === step.id)) {
        throw new Error('该步骤已经存在。');
      }
      const maxOrder = snapshot.microSteps.reduce((max, existing) => (
        existing.task_id === step.task_id ? Math.max(max, existing.sort_order) : max
      ), -1);
      snapshot.microSteps.push({ ...step, sort_order: maxOrder + 1 });
      if (task.status === 'pending_split') {
        Object.assign(task, { status: 'active', updated_at: step.updated_at });
      }
      this.writeEntities(snapshot);
    });
  }

  async updateMicroStep(id: string, patch: MicroStepEdit, expectedStatus?: MicroStep['status']): Promise<boolean> {
    return this.withBusinessLock(() => {
      const snapshot = this.readEntities();
      const step = requireStep(snapshot, id);
      if ((expectedStatus !== undefined && step.status !== expectedStatus) ||
        (step.status === 'running' && patch.status !== undefined)) {
        return false;
      }
      if (step.status === 'completed' && patch.status === 'completed') {
        return true;
      }
      Object.assign(step, patch);
      this.writeEntities(snapshot);
      return true;
    });
  }

  async deleteMicroStep(id: string): Promise<void> {
    await this.withBusinessLock(() => {
      const snapshot = this.readEntities();
      // 严格对齐 SQLite DDL：schedule_blocks 仅关联 task_id，删除单步仅级联删除 step_sessions
      snapshot.microSteps = snapshot.microSteps.filter((step) => step.id !== id);
      snapshot.stepSessions = snapshot.stepSessions.filter(
        (session) => session.micro_step_id !== id,
      );

      this.writeEntities(snapshot);
    });
  }

  async beginTimerSegment(stepId: string, segment: TimerSegment): Promise<MicroStep | null> {
    const release = await this.acquireTimerLock(stepId);
    if (!release) {
      return null;
    }
    let started = false;
    try {
      const step = await this.withBusinessLock(() => {
        const snapshot = this.readEntities();
        const target = requireStep(snapshot, stepId);
        if (target.status === 'running') {
          return null;
        }
        target.status = 'running';
        target.completed_at = null;
        target.updated_at = new Date(segment.startedAtMs).toISOString();
        (snapshot.timerSegments ??= {})[stepId] = segment;
        this.writeEntities(snapshot);
        return target;
      });
      if (step) {
        this.holdTimerLock(stepId, segment.id, release);
        started = true;
      }
      return step;
    } finally {
      if (!started) {
        await release();
      }
    }
  }

  private writeTimerSettlement(
    snapshot: EntitiesStoreSnapshot,
    target: MicroStep,
    segment: TimerSegment,
    calculate: CalculateTimerSettlement,
  ): void {
    const { updatedStep, newSessions } = calculate(target, segment);
    Object.assign(target, updatedStep);
    for (const session of newSessions) {
      snapshot.stepSessions = upsertById(snapshot.stepSessions, session);
    }
    delete snapshot.timerSegments?.[target.id];
    this.writeEntities(snapshot);
  }

  async finishTimerSegment(
    stepId: string,
    segmentId: string,
    calculate: CalculateTimerSettlement,
  ): Promise<boolean> {
    const owner = this.ownedTimerLocks.get(stepId);
    try {
      const finished = await this.withBusinessLock(() => {
        const snapshot = this.readEntities();
        const step = requireStep(snapshot, stepId);
        const segment = snapshot.timerSegments?.[stepId];
        if (step.status !== 'running' || segment?.id !== segmentId) {
          return false;
        }
        this.writeTimerSettlement(snapshot, step, segment, calculate);
        return true;
      });
      if (owner?.segmentId === segmentId) {
        await owner.release();
      }
      return finished;
    } catch (error) {
      if (error instanceof EntityNotFoundOrClearedError && owner?.segmentId === segmentId) {
        await owner.release();
      }
      throw error;
    }
  }

  async recoverTimerSegment(stepId: string, calculate: CalculateTimerSettlement): Promise<boolean> {
    const release = await this.acquireTimerLock(stepId);
    if (!release) {
      return false;
    }
    try {
      return await this.withBusinessLock(() => {
        const snapshot = this.readEntities();
        const step = requireStep(snapshot, stepId);
        if (step.status === 'running') {
          const segment = snapshot.timerSegments?.[stepId] ?? {
            id: `legacy-${step.id}-${step.updated_at}`,
            startedAtMs: Date.parse(step.updated_at),
          };
          this.writeTimerSettlement(snapshot, step, segment, calculate);
        }
        return true;
      });
    } finally {
      await release();
    }
  }

  async commitActionPlan(payload: CommitActionPlanPayload): Promise<void> {
    await this.withBusinessLock(() => {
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
    });
  }

  async replaceMicroStepWithSplit(payload: ReplaceMicroStepWithSplitPayload): Promise<ReplaceMicroStepWithSplitResult> {
    return this.withBusinessLock(() => {
      const snapshot = this.readEntities();
      const source = requireStep(snapshot, payload.sourceStepId);
      if (source.status === 'running') {
        throw new Error('这一步仍在计时，可以暂停后再替换。');
      }
      if (source.status === 'completed' ||
        (payload.expectedSourceTitle !== undefined && source.title !== payload.expectedSourceTitle)) {
        throw new Error('原步骤已有改动，请打开最新步骤再拆细。');
      }
      const task = requireTask(snapshot, source.task_id);
      const { replacementSteps, backgroundPatch } = payload;
      if (replacementSteps.length < 2 || replacementSteps.length > 3 ||
        replacementSteps.some((step) => step.task_id !== task.id)) {
        throw new Error('请保留 2–3 个属于当前任务的新步骤。');
      }
      requireNewIds(snapshot.microSteps, replacementSteps);

      const insertedSteps: MicroStep[] = replacementSteps.map((step, index) => ({
        ...step,
        status: 'todo',
        sort_order: source.sort_order + index,
        elapsed_seconds: 0,
        completed_at: null,
        stuck_count: source.stuck_count + 1,
      }));
      let updatedGoal: Goal | null = null;
      let updatedTask: Task | null = null;
      if (backgroundPatch) {
        const updatedAt = insertedSteps[0].updated_at;
        if (task.goal_id !== null && backgroundPatch.goalId === task.goal_id &&
          (backgroundPatch.taskId == null || backgroundPatch.taskId === task.id)) {
          updatedGoal = requireEntity(snapshot.goals, task.goal_id, 'Goal');
          applySummaryPatch(updatedGoal, backgroundPatch, updatedAt);
        } else if (task.goal_id === null && backgroundPatch.goalId == null && backgroundPatch.taskId === task.id) {
          updatedTask = task;
          applySummaryPatch(updatedTask, backgroundPatch, updatedAt);
        } else {
          throw new Error('背景摘要的归属与当前步骤不一致。');
        }
      }

      const taskSteps = snapshot.microSteps.filter((step) => step.task_id === task.id).sort(compareByOrderAndCreatedAt);
      const sourceIndex = taskSteps.indexOf(source);
      let lastOrder = insertedSteps[insertedSteps.length - 1].sort_order;
      for (const step of taskSteps.slice(sourceIndex + 1)) {
        step.sort_order = Math.max(step.sort_order + insertedSteps.length - 1, lastOrder + 1);
        lastOrder = step.sort_order;
      }
      const reparentedSessionIds: string[] = [];
      for (const session of snapshot.stepSessions) {
        if (session.micro_step_id === source.id) {
          session.micro_step_id = insertedSteps[0].id;
          session.carried_from_split = true;
          reparentedSessionIds.push(session.id);
        }
      }
      snapshot.microSteps = snapshot.microSteps.filter((step) => step.id !== source.id);
      snapshot.microSteps.push(...insertedSteps);
      this.writeEntities(snapshot);
      return { removedStepId: source.id, insertedSteps, reparentedSessionIds, updatedGoal, updatedTask };
    });
  }

  async commitLocalExpansion(payload: CommitLocalExpansionPayload): Promise<CommitLocalExpansionResult> {
    return this.withBusinessLock(() => {
      const snapshot = this.readEntities();
      const { targetType, expectedTargetTitle, newTasks, newMicroSteps, backgroundPatch } = payload;
      const targetStage = targetType === 'stage' && payload.stageId ? requireStage(snapshot, payload.stageId) : null;
      const targetTask = targetType === 'task' && payload.taskId ? requireTask(snapshot, payload.taskId) : null;
      const target = targetStage ?? targetTask;
      if (!target) {
        throw new Error('请重新选择要展开的条目。');
      }
      if (expectedTargetTitle !== undefined && target.title !== expectedTargetTitle) {
        throw new Error('这个条目已有改动，请打开最新内容再展开。');
      }
      if (targetStage && (targetStage.status !== 'unexpanded' ||
        snapshot.tasks.some((task) => task.stage_id === targetStage.id))) {
        throw new Error('这个阶段已有拆解内容，清单中可以继续编辑。');
      }
      if (targetTask && (targetTask.status === 'completed' ||
        snapshot.microSteps.some((step) => step.task_id === targetTask.id))) {
        throw new Error('这个任务已有拆解内容或已完成，清单中可以查看。');
      }
      if (targetStage && (newTasks.length < 2 || newTasks.length > 5 ||
        newTasks.some((task) => task.stage_id !== targetStage.id || task.goal_id !== targetStage.goal_id))) {
        throw new Error('请保留 2–5 个属于本阶段的新任务。');
      }
      if (targetTask && newTasks.length !== 0) {
        throw new Error('拆解现有任务只需要新增步骤。');
      }
      const stepParentId = targetTask?.id ?? newTasks[0]?.id;
      if (newMicroSteps.length < 2 || newMicroSteps.length > 5 ||
        newMicroSteps.some((step) => step.task_id !== stepParentId)) {
        throw new Error('请保留 2–5 个属于首选任务的新步骤。');
      }
      requireNewIds(snapshot.tasks, newTasks);
      requireNewIds(snapshot.microSteps, newMicroSteps);
      const insertedTasks: Task[] = newTasks.map((task, index) => ({
        ...task,
        status: index === 0 ? 'active' : 'pending_split',
        sort_order: index,
      }));
      const insertedSteps: MicroStep[] = newMicroSteps.map((step, index) => ({
        ...step,
        status: 'todo',
        sort_order: index,
        elapsed_seconds: 0,
        completed_at: null,
        stuck_count: 0,
      }));

      const updatedAt = insertedSteps[0].updated_at;
      let updatedGoal: Goal | null = null;
      if (backgroundPatch) {
        if (backgroundPatch.goalId !== target.goal_id) {
          throw new Error('背景摘要的归属与当前条目不一致。');
        }
        updatedGoal = requireEntity(snapshot.goals, backgroundPatch.goalId, 'Goal');
        applySummaryPatch(updatedGoal, backgroundPatch, updatedAt);
      }
      target.status = 'active';
      target.updated_at = updatedAt;
      snapshot.tasks.push(...insertedTasks);
      snapshot.microSteps.push(...insertedSteps);
      this.writeEntities(snapshot);
      return {
        updatedStage: targetStage,
        updatedTask: targetTask,
        insertedTasks,
        insertedSteps,
        updatedGoal,
      };
    });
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
    await this.withBusinessLock(() => {
      const snapshot = this.readEntities();
      requireTask(snapshot, block.task_id);
      snapshot.scheduleBlocks = upsertById(snapshot.scheduleBlocks, block);
      this.writeEntities(snapshot);
    });
  }

  async insertScheduleBlock(block: ScheduleBlock): Promise<void> {
    await this.withBusinessLock(() => {
      const snapshot = this.readEntities();
      requireTask(snapshot, block.task_id);
      if (snapshot.scheduleBlocks.some((existing) => existing.id === block.id)) {
        throw new Error('该排程已经存在。');
      }
      snapshot.scheduleBlocks.push(deepClone(block));
      this.writeEntities(snapshot);
    });
  }

  async completeScheduleBlock(id: string, updatedAt: string): Promise<void> {
    await this.withBusinessLock(() => {
      const snapshot = this.readEntities();
      const block = requireEntity(snapshot.scheduleBlocks, id, 'ScheduleBlock');
      requireTask(snapshot, block.task_id);
      Object.assign(block, { status: 'completed', updated_at: updatedAt });
      this.writeEntities(snapshot);
    });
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
    await this.withBusinessLock(() => {
      const snapshot = this.readEntities();
      requireStep(snapshot, session.micro_step_id);
      snapshot.stepSessions = upsertById(snapshot.stepSessions, session);
      this.writeEntities(snapshot);
    });
  }

  async deleteStepSessionsByStep(stepId: string): Promise<void> {
    await this.withBusinessLock(() => {
      const snapshot = this.readEntities();
      snapshot.stepSessions = snapshot.stepSessions.filter(
        (session) => session.micro_step_id !== stepId,
      );
      this.writeEntities(snapshot);
    });
  }

  async clearBusinessData(): Promise<void> {
    await this.withBusinessLock(() => {
      // 仅重置业务实体键，绝不修改 SETTINGS_STORAGE_KEY（保护 api_key 与 disclosure_accepted）
      this.writeEntities(createEmptyEntitiesSnapshot());
    });
    await Promise.all([...this.ownedTimerLocks.values()].map(({ release }) => release()));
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
