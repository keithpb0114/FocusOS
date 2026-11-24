import type { GoalTree, TaskNode } from '../adapters';
import {
  formatElapsedClock,
  getLocalDateString,
  SLOT_TYPES,
  toUtcIso,
  type MicroStep,
  type ScheduleBlock,
  type SlotType,
  type StepSession,
} from '../domain';
import { createEntityId } from './confirmationGateway';

/** 今日时段展示顺序：morning -> afternoon -> evening -> custom */
export const SLOT_DISPLAY_ORDER: readonly SlotType[] = SLOT_TYPES;

const SLOT_ORDER_MAP: Record<SlotType, number> = {
  morning: 0,
  afternoon: 1,
  evening: 2,
  custom: 3,
};

function compareCodePoints(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

/**
 * 修正 BrowserStorageAdapter.listScheduleBlocks 的 ASCII 字典序问题，
 * 按 schedule_date 升序 -> morning/afternoon/evening/custom -> sort_order -> created_at 排序。
 */
export function sortScheduleBlocks(blocks: readonly ScheduleBlock[]): ScheduleBlock[] {
  return blocks.slice().sort((a, b) => {
    const dateCmp = compareCodePoints(a.schedule_date, b.schedule_date);
    if (dateCmp !== 0) {
      return dateCmp;
    }

    const slotA = SLOT_ORDER_MAP[a.slot_type] ?? Number.MAX_SAFE_INTEGER;
    const slotB = SLOT_ORDER_MAP[b.slot_type] ?? Number.MAX_SAFE_INTEGER;
    if (slotA !== slotB) {
      return slotA - slotB;
    }

    if (a.sort_order !== b.sort_order) {
      return a.sort_order - b.sort_order;
    }

    return compareCodePoints(a.created_at, b.created_at);
  });
}

/** 单步正计时内存锚点模型 */
export interface ActiveTimerState {
  stepId: string;
  taskId: string;
  status: 'running' | 'paused';
  baseElapsedSeconds: number;
  startedAtMs: number;
  startedAtIso: string;
  sessionDate: string;
  segmentId?: string;
  monotonicStartedAtMs?: number;
}

/** 计时段结算结果 */
export interface SettleTimerSegmentResult {
  updatedStep: MicroStep;
  updatedTimer: ActiveTimerState;
  newSession: StepSession | null;
  newSessions: StepSession[];
  deltaSeconds: number;
}

/** 今日成就已完成步骤明细 */
export interface CompletedStepDetail {
  stepId: string;
  stepTitle: string;
  taskId: string;
  taskTitle: string;
  goalId: string | null;
  goalTitle: string | null;
  elapsedSeconds: number;
  todaySeconds: number;
  completedAt: string;
}

/** 今日成就聚合模型 */
export interface TodayAchievement {
  date: string;
  completedStepCount: number;
  totalSeconds: number;
  totalMinutes: number;
  completedSteps: CompletedStepDetail[];
  carriedSteps: Array<Pick<CompletedStepDetail, 'stepId' | 'stepTitle' | 'taskTitle' | 'todaySeconds'>>;
}

function sanitizeNonNegativeSeconds(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

/** 创建单步正计时状态（以当前落库 elapsed_seconds 为锚点，从 00:00 或既有秒数向上累计） */
export function createActiveTimer(
  step: MicroStep,
  nowMs: number = Date.now(),
  options?: { segmentId: string; monotonicStartedAtMs?: number },
): ActiveTimerState {
  const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  return {
    stepId: step.id,
    taskId: step.task_id,
    status: 'running',
    baseElapsedSeconds: sanitizeNonNegativeSeconds(step.elapsed_seconds),
    startedAtMs: safeNowMs,
    startedAtIso: toUtcIso(safeNowMs),
    sessionDate: getLocalDateString(new Date(safeNowMs)),
    ...options,
  };
}

/** 投影到计时开始时的墙钟轴，保留已显示的最高刻度并结合单调时钟持续累计。 */
export function observeTimerNow(
  timer: ActiveTimerState,
  lastObservedMs: number,
  wallNowMs: number,
  monotonicNowMs?: number,
): number {
  const monotonicElapsed = monotonicNowMs !== undefined && timer.monotonicStartedAtMs !== undefined
    ? Math.max(0, monotonicNowMs - timer.monotonicStartedAtMs)
    : 0;
  return Math.max(
    timer.startedAtMs + monotonicElapsed,
    Number.isFinite(lastObservedMs) ? lastObservedMs : timer.startedAtMs,
    Number.isFinite(wallNowMs) ? wallNowMs : timer.startedAtMs,
  );
}

/** 计算当前运行段自 startedAtMs 起的增量秒数（未运行态或非有限时间戳恒为 0） */
export function computeSegmentElapsedSeconds(
  timer: ActiveTimerState,
  nowMs?: number,
): number {
  if (timer.status !== 'running' || !Number.isFinite(timer.startedAtMs)) {
    return 0;
  }
  const safeNowMs =
    nowMs === undefined
      ? Date.now()
      : Number.isFinite(nowMs)
        ? nowMs
        : timer.startedAtMs;
  return Math.max(0, Math.floor((safeNowMs - timer.startedAtMs) / 1000));
}

/** 获取当前应展示的总秒数（锚点秒数 + 当前活跃段秒数） */
export function getTimerDisplaySeconds(
  timer: ActiveTimerState,
  nowMs?: number,
): number {
  return sanitizeNonNegativeSeconds(timer.baseElapsedSeconds) + computeSegmentElapsedSeconds(timer, nowMs);
}

/** 格式化单步正计时显示（00:00 向上累计，无倒计时/超时） */
export function formatTimerClock(
  timer: ActiveTimerState | null,
  nowMs?: number,
): string {
  if (!timer) {
    return '00:00';
  }
  return formatElapsedClock(getTimerDisplaySeconds(timer, nowMs));
}

function buildDailySplitSessions(
  stepId: string,
  startMs: number,
  endMs: number,
  totalDeltaSeconds: number,
  createId: () => string,
): StepSession[] {
  if (
    totalDeltaSeconds <= 0 ||
    !Number.isFinite(startMs) ||
    !Number.isFinite(endMs) ||
    endMs <= startMs
  ) {
    return [];
  }

  const startDateStr = getLocalDateString(new Date(startMs));
  const endDateStr = getLocalDateString(new Date(endMs));
  if (startDateStr === endDateStr) {
    return [
      {
        id: createId(),
        micro_step_id: stepId,
        started_at: toUtcIso(startMs),
        ended_at: toUtcIso(endMs),
        duration_seconds: totalDeltaSeconds,
        session_date: endDateStr,
      },
    ];
  }

  const sessions: StepSession[] = [];
  let cursorMs = startMs;
  let remainingSeconds = totalDeltaSeconds;
  let safetyCounter = 0;

  while (cursorMs < endMs && remainingSeconds > 0 && safetyCounter < 366) {
    safetyCounter += 1;
    const cursorDate = new Date(cursorMs);
    const nextMidnightMs = new Date(
      cursorDate.getFullYear(),
      cursorDate.getMonth(),
      cursorDate.getDate() + 1,
      0,
      0,
      0,
      0,
    ).getTime();
    const isLastSlice = nextMidnightMs >= endMs;
    const sliceEndMs = isLastSlice ? endMs : nextMidnightMs;
    const sliceSeconds = isLastSlice
      ? remainingSeconds
      : Math.min(remainingSeconds, Math.max(0, Math.floor((sliceEndMs - cursorMs) / 1000)));

    if (sliceSeconds > 0) {
      sessions.push({
        id: createId(),
        micro_step_id: stepId,
        started_at: toUtcIso(cursorMs),
        ended_at: toUtcIso(sliceEndMs),
        duration_seconds: sliceSeconds,
        session_date: getLocalDateString(cursorDate),
      });
      remainingSeconds -= sliceSeconds;
    }

    cursorMs = sliceEndMs;
  }

  return sessions;
}

/**
 * 幂等段结算：
 * 仅在 timer.status === 'running' 转换为 'paused' 或 'completed' 时结算一次增量 delta；
 * 当 delta > 0 时生成 StepSession（若跨午夜则按本机日期自动拆分为多段当日流水）；
 * 0 秒直接完成或重复暂停不会产生 NaN、负数或冗余空流水。
 */
export function settleTimerSegment(
  step: MicroStep,
  timer: ActiveTimerState,
  nextStepStatus: 'paused' | 'completed',
  nowMs?: number,
  createId: () => string = createEntityId,
): SettleTimerSegmentResult {
  const fallbackMs = Number.isFinite(timer.startedAtMs) ? timer.startedAtMs : Date.now();
  const safeNowMs =
    nowMs === undefined
      ? Date.now()
      : Number.isFinite(nowMs)
        ? nowMs
        : fallbackMs;
  const nowIso = toUtcIso(safeNowMs);
  const safeStepElapsed = sanitizeNonNegativeSeconds(step.elapsed_seconds);
  const safeTimerBase = sanitizeNonNegativeSeconds(timer.baseElapsedSeconds);

  const isRunning = timer.status === 'running';
  const deltaSeconds = isRunning ? computeSegmentElapsedSeconds(timer, safeNowMs) : 0;
  const settledElapsed = isRunning
    ? Math.max(safeStepElapsed, safeTimerBase) + deltaSeconds
    : Math.max(safeStepElapsed, safeTimerBase);

  const newSessions: StepSession[] =
    isRunning && deltaSeconds > 0
      ? buildDailySplitSessions(step.id, timer.startedAtMs, safeNowMs, deltaSeconds, createId)
      : [];
  const newSession: StepSession | null =
    newSessions.length > 0 ? newSessions[newSessions.length - 1] : null;

  const updatedStep: MicroStep = {
    ...step,
    status: nextStepStatus,
    elapsed_seconds: settledElapsed,
    completed_at: nextStepStatus === 'completed' ? (step.completed_at ?? nowIso) : null,
    updated_at: nowIso,
  };

  const updatedTimer: ActiveTimerState = {
    ...timer,
    status: 'paused',
    baseElapsedSeconds: settledElapsed,
    startedAtMs: safeNowMs,
    startedAtIso: nowIso,
    sessionDate: getLocalDateString(new Date(safeNowMs)),
  };

  return {
    updatedStep,
    updatedTimer,
    newSession,
    newSessions,
    deltaSeconds,
  };
}

/** 未经计时器直接勾选完成步骤（0 秒完成安全无 NaN/负数） */
export function completeStepWithoutActiveTimer(
  step: MicroStep,
  nowMs: number = Date.now(),
): MicroStep {
  const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const nowIso = toUtcIso(safeNowMs);
  return {
    ...step,
    status: 'completed',
    elapsed_seconds: sanitizeNonNegativeSeconds(step.elapsed_seconds),
    completed_at: step.completed_at ?? nowIso,
    updated_at: nowIso,
  };
}

/**
 * 撤销步骤完成状态：
 * 按精确规则回退为 step.elapsed_seconds > 0 ? 'paused' : 'todo'，
 * 清空 completed_at = null，保留已投入的 elapsed_seconds 与历史 step_sessions。
 */
export function undoStepCompletionState(
  step: MicroStep,
  nowMs: number = Date.now(),
): MicroStep {
  const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const safeElapsed = sanitizeNonNegativeSeconds(step.elapsed_seconds);
  return {
    ...step,
    status: safeElapsed > 0 ? 'paused' : 'todo',
    elapsed_seconds: safeElapsed,
    completed_at: null,
    updated_at: toUtcIso(safeNowMs),
  };
}

/** 判断某任务下所有最小步骤是否已全部完成（空步骤任务返回 false） */
export function areAllTaskStepsCompleted(taskNode: TaskNode): boolean {
  if (taskNode.microSteps.length === 0) {
    return false;
  }
  return taskNode.microSteps.every((step) => step.status === 'completed');
}

interface IndexedStepContext {
  step: MicroStep;
  taskId: string;
  taskTitle: string;
  goalId: string | null;
  goalTitle: string | null;
}

function collectAllGoalTreeSteps(goalTree: GoalTree): IndexedStepContext[] {
  const result: IndexedStepContext[] = [];

  for (const goalNode of goalTree.goals) {
    for (const stageNode of goalNode.stages) {
      for (const taskNode of stageNode.tasks) {
        for (const step of taskNode.microSteps) {
          result.push({
            step,
            taskId: taskNode.task.id,
            taskTitle: taskNode.task.title,
            goalId: goalNode.goal.id,
            goalTitle: goalNode.goal.title,
          });
        }
      }
    }

    for (const taskNode of goalNode.directTasks) {
      for (const step of taskNode.microSteps) {
        result.push({
          step,
          taskId: taskNode.task.id,
          taskTitle: taskNode.task.title,
          goalId: goalNode.goal.id,
          goalTitle: goalNode.goal.title,
        });
      }
    }
  }

  for (const taskNode of goalTree.looseTasks) {
    for (const step of taskNode.microSteps) {
      result.push({
        step,
        taskId: taskNode.task.id,
        taskTitle: taskNode.task.title,
        goalId: null,
        goalTitle: null,
      });
    }
  }

  return result;
}

function isStepCompletedOnDate(step: MicroStep, date: string): boolean {
  if (step.status !== 'completed' || step.completed_at === null) {
    return false;
  }
  const parsed = new Date(step.completed_at);
  if (Number.isNaN(parsed.getTime())) {
    return false;
  }
  return getLocalDateString(parsed) === date;
}

/**
 * 聚合指定本机日期的今日成就：
 * - 基于本机日期筛选当天已完成步骤；
 * - 统计今天已完成步骤的流水，以及再拆细时保留的投入；
 * - totalMinutes = Math.floor(totalSeconds / 60)；
 * - 撤销完成后撤回相应步数和直接投入，已迁移的投入继续累计。
 */
export function computeTodayAchievement(
  date: string,
  goalTree: GoalTree,
  sessions: readonly StepSession[],
): TodayAchievement {
  const allSteps = collectAllGoalTreeSteps(goalTree);
  const completedContexts = allSteps.filter((ctx) => isStepCompletedOnDate(ctx.step, date));
  const completedStepIds = new Set(completedContexts.map((ctx) => ctx.step.id));
  const existingStepIds = new Set(allSteps.map((ctx) => ctx.step.id));

  const todaySecondsByStepId = new Map<string, number>();
  let totalSeconds = 0;

  for (const session of sessions) {
    const contributes = completedStepIds.has(session.micro_step_id) ||
      (session.carried_from_split === true && existingStepIds.has(session.micro_step_id));
    if (session.session_date !== date || !contributes) {
      continue;
    }
    const safeDuration = sanitizeNonNegativeSeconds(session.duration_seconds);
    totalSeconds += safeDuration;
    todaySecondsByStepId.set(
      session.micro_step_id,
      (todaySecondsByStepId.get(session.micro_step_id) ?? 0) + safeDuration,
    );
  }

  const completedSteps: CompletedStepDetail[] = completedContexts
    .map((ctx) => ({
      stepId: ctx.step.id,
      stepTitle: ctx.step.title,
      taskId: ctx.taskId,
      taskTitle: ctx.taskTitle,
      goalId: ctx.goalId,
      goalTitle: ctx.goalTitle,
      elapsedSeconds: sanitizeNonNegativeSeconds(ctx.step.elapsed_seconds),
      todaySeconds: todaySecondsByStepId.get(ctx.step.id) ?? 0,
      completedAt: ctx.step.completed_at ?? '',
    }))
    .sort((a, b) => compareCodePoints(a.completedAt, b.completedAt));

  const carriedSteps = allSteps.flatMap(({ step, taskTitle }) => {
    const todaySeconds = todaySecondsByStepId.get(step.id) ?? 0;
    return todaySeconds > 0 && !completedStepIds.has(step.id)
      ? [{ stepId: step.id, stepTitle: step.title, taskTitle, todaySeconds }]
      : [];
  });

  return {
    date,
    completedStepCount: completedSteps.length,
    totalSeconds,
    totalMinutes: Math.floor(totalSeconds / 60),
    completedSteps,
    carriedSteps,
  };
}
