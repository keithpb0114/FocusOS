import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import {
  createHttpAdapter,
  createStorageAdapter,
  ENTITY_NOT_FOUND_OR_CLEARED,
  type CalculateTimerSettlement,
  type GoalTree,
  type HttpAdapter,
  type StorageAdapter,
  type TaskNode,
} from '../adapters';
import {
  BACKGROUND_SUMMARY_MAX_LENGTH,
  DEFAULT_APP_SETTINGS,
  getLocalDateString,
  toUtcIso,
  type AppSettings,
  type MicroStep,
  type ScheduleBlock,
  type SlotType,
  type StepSession,
  type W1Mode,
} from '../domain';
import {
  FORBIDDEN_ENCRYPTION_CLAIM_RE,
  runW1Turn,
  W1Engine,
  type DeepSeekClientDeps,
  type DeepSeekDebugLogEntry,
  type W1SessionState,
  type W1StepResult,
  type W1TargetMode,
  type W1TurnAction,
  type W1TurnError,
} from '../workflows';
import {
  addActionTask,
  addDraftMicroStep,
  addSkeletonStage,
  collectActionDraftVerbHints,
  commitActionPlanThroughGateway,
  createActionDraftFromSession,
  createEntityId,
  createSkeletonDraftFromSession,
  removeActionTask,
  removeDraftMicroStep,
  removeSkeletonStage,
  selectSkeletonPrimaryStage,
  updateActionDraftSummary,
  updateActionTaskTitle,
  updateDraftMicroStep,
  updateSkeletonGoalTitle,
  updateSkeletonStage,
  validateSkeletonDraft,
  type ActionDraft,
  type ActionDraftVerbHint,
  type CommitGatewayResult,
  type CommittedPlanResult,
  type MicroStepDraft,
  type SkeletonDraft,
  type SkeletonStage,
} from './confirmationGateway';
import {
  areAllTaskStepsCompleted,
  completeStepWithoutActiveTimer,
  computeTodayAchievement,
  createActiveTimer,
  observeTimerNow,
  settleTimerSegment,
  sortScheduleBlocks,
  undoStepCompletionState,
  type ActiveTimerState,
  type TodayAchievement,
} from './timerService';
import { createW2Controller, type W2StoreState } from './w2Controller';

export type {
  GoalNode,
  GoalTree,
  StageNode,
  TaskNode,
} from '../adapters';
export type {
  DeepSeekDebugAttemptLog,
  DeepSeekDebugLogEntry,
  QuestionPayload,
  W1SessionState,
  W1Stage,
  W1TargetMode,
  W1TurnError,
} from '../workflows';

export const WORKFLOW_DEBUG_LOGS_STORAGE_KEY = 'focusos_v1_debug_logs';
export const MAX_WORKFLOW_DEBUG_LOGS = 50;

export type FocusView = 'home' | 'w1' | 'timer' | 'schedule' | 'settings';

export type IcebreakerChoice = 'start_first_step' | 'go_today_schedule' | 'save_for_later';

export type IcebreakerContext = Pick<
  CommittedPlanResult,
  'goalId' | 'stageId' | 'taskId' | 'firstStepId' | 'createdTaskIds'
>;

export interface PendingW1Action {
  action: W1TurnAction;
  preservedDraft: string;
}

export type ActionFeedbackResult =
  | { ok: true }
  | { ok: false; error: string };

export interface FocusStoreDeps {
  storage?: StorageAdapter;
  http?: HttpAdapter;
  now?: () => Date;
  createId?: () => string;
}

export interface FocusStoreState extends W2StoreState {
  // 视图与生命周期
  activeView: FocusView;
  hydrated: boolean;
  isHydrating: boolean;
  lastError: string | null;

  // 设置与联网透明披露
  settings: AppSettings;
  settingsFeedback: string | null;
  isDisclosureModalOpen: boolean;
  pendingW1Action: PendingW1Action | null;

  // 业务数据与今日聚合
  todayDate: string;
  goalTree: GoalTree;
  todayScheduleBlocks: ScheduleBlock[];
  todayStepSessions: StepSession[];
  todayAchievement: TodayAchievement;

  // W1 会话
  w1Session: W1SessionState;
  w1InputDraft: string;
  w1Loading: boolean;
  w1Error: W1TurnError | null;

  // 统一确认网关草稿
  skeletonDraft: SkeletonDraft | null;
  actionDraft: ActionDraft | null;
  isCommittingDraft: boolean;
  draftValidationError: string | null;
  actionDraftVerbHints: ActionDraftVerbHint[];

  // 破冰三选一出口
  icebreakerContext: IcebreakerContext | null;
  isIcebreakerModalOpen: boolean;

  // 单步正计时与任务完成温和提示
  activeTimer: ActiveTimerState | null;
  timerNowMs: number;
  pendingTaskCompletionPromptTaskId: string | null;

  // AI 工作流调试日志（最近 50 条）
  debugLogs: DeepSeekDebugLogEntry[];
  clearDebugLogs: () => void;

  // 导航与错误清理
  setActiveView: (view: FocusView) => void;
  clearError: () => void;

  // 设置与披露守卫
  hydrate: () => Promise<void>;
  saveApiKey: (rawKey: string) => Promise<ActionFeedbackResult>;
  clearApiKey: () => Promise<void>;
  acceptDisclosure: () => Promise<void>;
  openDisclosureModal: () => void;
  dismissDisclosureModal: () => void;
  resetDisclosure: () => Promise<void>;
  clearBusinessData: () => Promise<void>;

  // W1 会话控制
  startW1Mode: (mode: W1Mode) => void;
  resetW1Session: () => void;
  setW1InputDraft: (input: string) => void;
  submitW1Input: (input?: string) => Promise<W1StepResult>;
  escapeToDraft: (input?: string) => Promise<W1StepResult>;
  selectDumpItem: (item: string, targetMode?: W1TargetMode) => void;
  switchDumpTargetMode: (targetMode: W1TargetMode) => void;
  switchW1Mode: (targetMode: W1TargetMode) => Promise<W1StepResult | null>;
  proceedAfterDumpPick: (extraInput?: string) => Promise<W1StepResult>;
  adjustSkeleton: (feedback?: string) => Promise<W1StepResult | null>;
  confirmSkeleton: () => Promise<W1StepResult | null>;
  cancelActiveRequest: () => void;
  retryPendingW1Action: () => Promise<W1StepResult | null>;

  // 确认网关草稿操作与落库
  updateSkeletonDraft: (updater: (draft: SkeletonDraft) => SkeletonDraft) => void;
  updateSkeletonGoalTitle: (goalTitle: string) => void;
  updateSkeletonStage: (
    stageTempId: string,
    patch: { title?: string; done_signal?: string },
  ) => void;
  selectSkeletonPrimaryStage: (stageTempId: string) => void;
  addSkeletonStage: (
    stage?: Partial<Pick<SkeletonStage, 'temp_id' | 'title' | 'done_signal'>>,
  ) => void;
  removeSkeletonStage: (stageTempId: string) => boolean;

  updateActionDraft: (updater: (draft: ActionDraft) => ActionDraft) => void;
  updateActionTaskTitle: (taskTempId: string, title: string) => void;
  addActionTask: (
    input?: Partial<{
      temp_id: string;
      title: string;
      is_primary: boolean;
      micro_steps: MicroStepDraft[];
    }>,
  ) => void;
  removeActionTask: (taskTempId: string) => boolean;
  addDraftMicroStep: (taskTempId: string, step?: Partial<MicroStepDraft>) => void;
  updateDraftMicroStep: (
    taskTempId: string,
    stepIndex: number,
    patch: Partial<MicroStepDraft>,
  ) => void;
  removeDraftMicroStep: (taskTempId: string, stepIndex: number) => boolean;
  updateActionDraftSummary: (summary: string) => void;
  commitActionCard: () => Promise<CommitGatewayResult>;
  cancelActiveDraft: () => void;

  // 破冰三选一出口
  chooseIcebreakerExit: (choice: IcebreakerChoice, slotType?: SlotType) => Promise<void>;

  // 今日时段、计时与撤销
  listTodayScheduleBlocks: (date?: string) => Promise<ScheduleBlock[]>;
  addToTodaySchedule: (
    taskId: string,
    slotType?: SlotType,
    options?: { date?: string; startTime?: string | null; endTime?: string | null },
  ) => Promise<ScheduleBlock | null>;
  completeScheduleBlock: (blockId: string) => Promise<void>;

  startStepTimer: (stepId: string) => Promise<void>;
  tickTimer: (nowMs?: number) => void;
  pauseStepTimer: () => Promise<void>;
  exitTimerForNow: () => Promise<void>;
  completeStep: (stepId: string) => Promise<void>;
  undoStepCompletion: (stepId: string) => Promise<void>;
  completeTask: (taskId: string) => Promise<void>;
  dismissTaskCompletionPrompt: () => void;

  // 离线节点查看与维护
  updateGoalBackgroundSummary: (
    goalId: string,
    summary: string,
  ) => Promise<ActionFeedbackResult>;
  updateTaskBackgroundSummary: (
    taskId: string,
    summary: string,
  ) => Promise<ActionFeedbackResult>;
  renameGoal: (goalId: string, title: string) => Promise<ActionFeedbackResult>;
  renameStage: (
    stageId: string,
    title: string,
    doneSignal?: string,
  ) => Promise<ActionFeedbackResult>;
  renameTask: (taskId: string, title: string) => Promise<ActionFeedbackResult>;
  renameMicroStep: (
    stepId: string,
    title: string,
    estMinutes?: number,
  ) => Promise<ActionFeedbackResult>;
  addMicroStep: (
    taskId: string,
    title: string,
    estMinutes?: number,
  ) => Promise<ActionFeedbackResult>;
  deleteGoal: (goalId: string) => Promise<void>;
  deleteStage: (stageId: string) => Promise<void>;
  deleteTask: (taskId: string) => Promise<void>;
  deleteMicroStep: (stepId: string) => Promise<void>;
}

export type FocusStoreApi = StoreApi<FocusStoreState>;

function createEmptyGoalTree(): GoalTree {
  return {
    goals: [],
    looseTasks: [],
  };
}

function createEmptyAchievement(date: string): TodayAchievement {
  return {
    date,
    completedStepCount: 0,
    totalSeconds: 0,
    totalMinutes: 0,
    completedSteps: [],
    carriedSteps: [],
  };
}

function findTaskNode(tree: GoalTree, taskId: string): TaskNode | null {
  for (const goalNode of tree.goals) {
    for (const stageNode of goalNode.stages) {
      const found = stageNode.tasks.find((taskNode) => taskNode.task.id === taskId);
      if (found) {
        return found;
      }
    }
    const direct = goalNode.directTasks.find((taskNode) => taskNode.task.id === taskId);
    if (direct) {
      return direct;
    }
  }
  return tree.looseTasks.find((taskNode) => taskNode.task.id === taskId) ?? null;
}

function findStepNode(
  tree: GoalTree,
  stepId: string,
): { step: MicroStep; taskNode: TaskNode } | null {
  for (const goalNode of tree.goals) {
    for (const stageNode of goalNode.stages) {
      for (const taskNode of stageNode.tasks) {
        const step = taskNode.microSteps.find((s) => s.id === stepId);
        if (step) {
          return { step, taskNode };
        }
      }
    }
    for (const taskNode of goalNode.directTasks) {
      const step = taskNode.microSteps.find((s) => s.id === stepId);
      if (step) {
        return { step, taskNode };
      }
    }
  }
  for (const taskNode of tree.looseTasks) {
    const step = taskNode.microSteps.find((s) => s.id === stepId);
    if (step) {
      return { step, taskNode };
    }
  }
  return null;
}

function validateSummaryText(summary: string): ActionFeedbackResult {
  const trimmedLength = summary.trim().length;
  if (trimmedLength > BACKGROUND_SUMMARY_MAX_LENGTH) {
    return {
      ok: false,
      error: `目标背景摘要不能超过 ${BACKGROUND_SUMMARY_MAX_LENGTH} 字（当前 ${trimmedLength} 字），请精简后再保存。`,
    };
  }
  return { ok: true };
}

function readPersistedDebugLogs(): DeepSeekDebugLogEntry[] {
  try {
    if (typeof globalThis.localStorage === 'undefined' || globalThis.localStorage === null) {
      return [];
    }
    const raw = globalThis.localStorage.getItem(WORKFLOW_DEBUG_LOGS_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.slice(0, MAX_WORKFLOW_DEBUG_LOGS) as DeepSeekDebugLogEntry[];
  } catch {
    return [];
  }
}

function writePersistedDebugLogs(logs: readonly DeepSeekDebugLogEntry[]): void {
  try {
    if (typeof globalThis.localStorage === 'undefined' || globalThis.localStorage === null) {
      return;
    }
    globalThis.localStorage.setItem(
      WORKFLOW_DEBUG_LOGS_STORAGE_KEY,
      JSON.stringify(logs.slice(0, MAX_WORKFLOW_DEBUG_LOGS)),
    );
  } catch {
    // 忽略无权限或配额已满
  }
}

const debugPreviewClaimPattern = new RegExp(FORBIDDEN_ENCRYPTION_CLAIM_RE.source, 'g');

export function formatWorkflowDebugPreview(text: string): string {
  return text.replace(debugPreviewClaimPattern, '[已隐藏违规文案]');
}

function printConsoleDebugLog(entry: DeepSeekDebugLogEntry): void {
  try {
    const isVitest =
      typeof globalThis.process !== 'undefined' &&
      Boolean(globalThis.process?.env?.VITEST);
    if (isVitest || typeof console === 'undefined') {
      return;
    }
    const tag =
      entry.outcome === 'ok'
        ? '一次通过'
        : entry.outcome === 'repaired'
          ? '静默修复通过'
          : `异常(${entry.errorCode ?? 'ERROR'})`;
    const title = `[FocusOS] ${tag} · frame=${entry.frameType ?? 'none'} · ${entry.totalDurationMs}ms (${entry.totalAttempts}次请求)`;
    if (typeof console.groupCollapsed === 'function') {
      console.groupCollapsed(title);
      console.log('概览:', {
        id: entry.id,
        timestamp: entry.timestamp,
        model: entry.model,
        endpoint: entry.endpoint,
        outcome: entry.outcome,
        frameType: entry.frameType,
        totalAttempts: entry.totalAttempts,
        totalDurationMs: entry.totalDurationMs,
        errorCode: entry.errorCode,
        errorMessage: entry.errorMessage,
      });
      for (const att of entry.attempts) {
        console.log(
          `第 ${att.attempt} 次请求${att.isRepair ? '（静默修复重试）' : ''} [${att.durationMs}ms, 校验=${att.validationOk ? 'PASS' : 'FAIL'}]:`,
          {
            requestMessages: att.requestMessages,
            rawResponseContent: att.rawResponseContent,
            validationErrors: att.validationErrors,
          },
        );
      }
      console.groupEnd();
    }
  } catch {
    // 忽略控制台打印异常
  }
}

function appendCommittedPlan(tree: GoalTree, { payload }: CommittedPlanResult): GoalTree {
  const tasks = payload.tasks.map((task): TaskNode => ({
    task,
    microSteps: payload.microSteps.filter((step) => step.task_id === task.id),
  }));
  if (!payload.goal) {
    return { ...tree, looseTasks: [...tree.looseTasks, ...tasks] };
  }
  return {
    ...tree,
    goals: [...tree.goals, {
      goal: payload.goal,
      stages: (payload.stages ?? []).map((stage) => ({
        stage,
        tasks: tasks.filter(({ task }) => task.stage_id === stage.id),
      })),
      directTasks: tasks.filter(({ task }) => task.stage_id === null),
    }],
  };
}

/**
 * 创建独立的 FocusOS Zustand Store 实例（纯 vanilla，支持 Node 单测依赖注入）
 */
export function createFocusStore(deps: FocusStoreDeps = {}): FocusStoreApi {
  const storage = deps.storage ?? createStorageAdapter();
  const http = deps.http ?? createHttpAdapter();
  const now = deps.now ?? (() => new Date());
  const createId = deps.createId ?? createEntityId;
  const monotonicNow = () => deps.now ? undefined : globalThis.performance?.now();

  let activeAbortController: AbortController | null = null;
  let activeRequestToken = 0;
  let activeTimerTransition: Promise<void> | null = null;

  /** 串行化计时器状态切换与落库，防止连续点击暂停/退出/完成产生重复 StepSession */
  const runTimerTransition = async <T>(task: () => Promise<T>): Promise<T> => {
    while (activeTimerTransition !== null) {
      await activeTimerTransition;
    }
    const runPromise = task();
    activeTimerTransition = runPromise.then(
      () => undefined,
      () => undefined,
    );
    try {
      return await runPromise;
    } finally {
      activeTimerTransition = null;
    }
  };

  const readLatestSettingsSync = (): AppSettings => {
    if (typeof storage.peekSettings === 'function') {
      try {
        const latest = storage.peekSettings();
        const current = store.getState().settings;
        if (
          current.api_key !== latest.api_key ||
          current.disclosure_accepted !== latest.disclosure_accepted ||
          current.disclosure_accepted_at !== latest.disclosure_accepted_at
        ) {
          store.setState({ settings: latest });
        }
        return latest;
      } catch {
        return store.getState().settings;
      }
    }
    return store.getState().settings;
  };

  const clientDeps: DeepSeekClientDeps = {
    http,
    getApiKey: () => readLatestSettingsSync().api_key,
    isDisclosureAccepted: () => readLatestSettingsSync().disclosure_accepted,
    onDebugLog: (entry) => {
      const nextLogs = [entry, ...store.getState().debugLogs].slice(0, MAX_WORKFLOW_DEBUG_LOGS);
      store.setState({ debugLogs: nextLogs });
      writePersistedDebugLogs(nextLogs);
      printConsoleDebugLog(entry);
    },
  };

  const initialTodayDate = getLocalDateString(now());

  const store = createStore<FocusStoreState>()((set, get) => {
    const refreshBusinessState = async (): Promise<{
      todayDate: string;
      goalTree: GoalTree;
      todayScheduleBlocks: ScheduleBlock[];
      todayStepSessions: StepSession[];
      todayAchievement: TodayAchievement;
    }> => {
      const todayDate = getLocalDateString(now());
      const [goalTree, rawScheduleBlocks, todayStepSessions] = await Promise.all([
        storage.getGoalTree(),
        storage.listScheduleBlocks(todayDate),
        storage.listStepSessions(todayDate),
      ]);
      const todayScheduleBlocks = sortScheduleBlocks(rawScheduleBlocks);
      const todayAchievement = computeTodayAchievement(todayDate, goalTree, todayStepSessions);

      const currentTimer = get().activeTimer;
      const timerStep = currentTimer && findStepNode(goalTree, currentTimer.stepId)?.step;
      const focusedUnstartedStep = timerStep?.status === 'todo' && currentTimer?.status === 'paused' &&
        currentTimer.segmentId === undefined;
      const nextTimer = focusedUnstartedStep || timerStep?.status === currentTimer?.status ? currentTimer : null;
      const currentPromptTaskId = get().pendingTaskCompletionPromptTaskId;
      const nextPromptTaskId =
        currentPromptTaskId && findTaskNode(goalTree, currentPromptTaskId)
          ? currentPromptTaskId
          : null;

      set({
        todayDate,
        goalTree,
        todayScheduleBlocks,
        todayStepSessions,
        todayAchievement,
        activeTimer: nextTimer,
        pendingTaskCompletionPromptTaskId: nextPromptTaskId,
      });

      return {
        todayDate,
        goalTree,
        todayScheduleBlocks,
        todayStepSessions,
        todayAchievement,
      };
    };

    const dataChangedMessage = '本地数据已被清空或变更，界面已同步为最新状态。';
    const timerInUseMessage = '这一步正在另一个页面计时，可以回到那个页面继续。';

    const syncMissingEntity = async (error: unknown): Promise<void> => {
      if (typeof error !== 'object' || error === null || !('code' in error) ||
        error.code !== ENTITY_NOT_FOUND_OR_CLEARED) {
        throw error;
      }
      await refreshBusinessState();
      set({ lastError: dataChangedMessage });
    };

    const saveEntityEdit = async (write: () => Promise<void>): Promise<ActionFeedbackResult> => {
      try {
        await write();
      } catch (error) {
        await syncMissingEntity(error);
        return { ok: false, error: dataChangedMessage };
      }
      await refreshBusinessState();
      set({ lastError: null });
      return { ok: true };
    };

    const recoverTimer = (stepId: string): Promise<boolean> => {
      const recover: CalculateTimerSettlement = (step, segment) => {
        const nowMs = now().getTime();
        const timer = createActiveTimer(step, Number.isFinite(segment.startedAtMs) ? segment.startedAtMs : nowMs);
        let slice = 0;
        return settleTimerSegment(step, timer, 'paused', nowMs, () => `${segment.id}:${slice++}`);
      };
      return storage.recoverTimerSegment(stepId, recover);
    };

    const getObservedTimerNow = (timer: ActiveTimerState, wallNowMs = now().getTime()): number => (
      observeTimerNow(timer, get().timerNowMs, wallNowMs, monotonicNow())
    );

    const finishActiveTimer = async (
      timer: ActiveTimerState,
      status: 'paused' | 'completed',
    ): Promise<void> => {
      if (!timer.segmentId) {
        return;
      }
      const nowMs = getObservedTimerNow(timer);
      let pausedTimer: ActiveTimerState | null = null;
      const finished = await storage.finishTimerSegment(timer.stepId, timer.segmentId, (step, segment) => {
        let slice = 0;
        const settled = settleTimerSegment(step, timer, status, nowMs, () => `${segment.id}:${slice++}`);
        if (status === 'paused') {
          pausedTimer = settled.updatedTimer;
        }
        return settled;
      });
      set({ activeTimer: finished ? pausedTimer : null, timerNowMs: nowMs });
      if (!finished) {
        set({ lastError: dataChangedMessage });
      }
    };

    const pauseActiveTimerInternal = async (): Promise<void> => {
      const timer = get().activeTimer;
      if (timer?.status !== 'running') {
        return;
      }
      try {
        await finishActiveTimer(timer, 'paused');
      } catch (error) {
        await syncMissingEntity(error);
        return;
      }
      await refreshBusinessState();
    };

    const abortInFlightRequest = (): void => {
      activeRequestToken += 1;
      if (activeAbortController) {
        activeAbortController.abort();
        activeAbortController = null;
      }
    };

    const executeW1Turn = async (
      action: W1TurnAction,
      preservedDraft: string,
      sessionOverride?: W1SessionState,
    ): Promise<W1StepResult> => {
      abortInFlightRequest();
      const token = activeRequestToken;
      const controller = new AbortController();
      activeAbortController = controller;

      const sessionSnapshot = sessionOverride ?? get().w1Session;
      const lastTurnBefore = sessionSnapshot.messages[sessionSnapshot.messages.length - 1];
      const hasPreRecordedUserTurn =
        action.type === 'submit_user_turn' &&
        lastTurnBefore?.role === 'user' &&
        lastTurnBefore.content.trim() === action.input.trim();
      const pendingRecord: PendingW1Action = {
        action,
        preservedDraft,
      };

      set({
        w1Loading: true,
        w1Error: null,
        pendingW1Action: pendingRecord,
      });

      const result = await runW1Turn(
        clientDeps,
        sessionSnapshot,
        action,
        controller.signal,
      );

      if (token !== activeRequestToken) {
        return result;
      }

      activeAbortController = null;

      if (result.ok) {
        const prevLastIdx = sessionSnapshot.messages.length - 1;
        const candidateDuplicate = result.nextSession.messages[prevLastIdx + 1];
        const normalizedMessages =
          hasPreRecordedUserTurn &&
          candidateDuplicate?.role === 'user' &&
          candidateDuplicate.content.trim() === action.input.trim()
            ? [
                ...result.nextSession.messages.slice(0, prevLastIdx + 1),
                ...result.nextSession.messages.slice(prevLastIdx + 2),
              ]
            : result.nextSession.messages;
        const normalizedNextSession =
          normalizedMessages === result.nextSession.messages
            ? result.nextSession
            : {
                ...result.nextSession,
                messages: normalizedMessages,
              };

        const nextSkeletonDraft =
          normalizedNextSession.stage === 'skeleton_card'
            ? createSkeletonDraftFromSession(normalizedNextSession)
            : null;
        const nextActionDraft =
          normalizedNextSession.stage === 'action_card'
            ? createActionDraftFromSession(normalizedNextSession)
            : null;

        set({
          w1Session: normalizedNextSession,
          w1InputDraft: '',
          w1Loading: false,
          w1Error: null,
          pendingW1Action: null,
          skeletonDraft: nextSkeletonDraft,
          actionDraft: nextActionDraft,
          draftValidationError: null,
          actionDraftVerbHints: nextActionDraft
            ? collectActionDraftVerbHints(nextActionDraft)
            : [],
        });

        return normalizedNextSession === result.nextSession
          ? result
          : {
              ...result,
              nextSession: normalizedNextSession,
            };
      }

      const nextSessionOnError =
        hasPreRecordedUserTurn && sessionSnapshot.lastUserInput.length === 0
          ? {
              ...result.nextSession,
              lastUserInput: sessionSnapshot.lastUserInput,
            }
          : result.nextSession;

      if (result.error.code === 'DISCLOSURE_REQUIRED') {
        set({
          w1Session: nextSessionOnError,
          w1InputDraft: preservedDraft,
          w1Loading: false,
          w1Error: result.error,
          isDisclosureModalOpen: true,
          pendingW1Action: pendingRecord,
        });
        return nextSessionOnError === result.nextSession
          ? result
          : { ...result, nextSession: nextSessionOnError };
      }

      set({
        w1Session: nextSessionOnError,
        w1InputDraft: preservedDraft,
        w1Loading: false,
        w1Error: result.error,
        pendingW1Action: pendingRecord,
      });

      return nextSessionOnError === result.nextSession
        ? result
        : { ...result, nextSession: nextSessionOnError };
    };

    const { cancelW2Request, ...w2State } = createW2Controller({
      get,
      set,
      storage,
      clientDeps,
      now,
      createId,
      refreshBusinessState,
      syncMissingEntity,
      findStepNode,
      findTaskNode,
      prepareTimer: (stepId) => runTimerTransition(async () => {
        const timer = get().activeTimer;
        if (timer?.stepId === stepId && timer.status === 'running') {
          await pauseActiveTimerInternal();
          return true;
        }
        return recoverTimer(stepId);
      }),
    });

    return {
      ...w2State,
      activeView: 'home',
      hydrated: false,
      isHydrating: false,
      lastError: null,

      settings: { ...DEFAULT_APP_SETTINGS },
      settingsFeedback: null,
      isDisclosureModalOpen: false,
      pendingW1Action: null,

      todayDate: initialTodayDate,
      goalTree: createEmptyGoalTree(),
      todayScheduleBlocks: [],
      todayStepSessions: [],
      todayAchievement: createEmptyAchievement(initialTodayDate),

      w1Session: W1Engine.createInitialSession(),
      w1InputDraft: '',
      w1Loading: false,
      w1Error: null,

      skeletonDraft: null,
      actionDraft: null,
      isCommittingDraft: false,
      draftValidationError: null,
      actionDraftVerbHints: [],

      icebreakerContext: null,
      isIcebreakerModalOpen: false,

      activeTimer: null,
      timerNowMs: now().getTime(),
      pendingTaskCompletionPromptTaskId: null,

      debugLogs: readPersistedDebugLogs(),
      clearDebugLogs() {
        writePersistedDebugLogs([]);
        set({
          debugLogs: [],
          settingsFeedback: '已清空本机 AI 工作流调试日志。',
        });
      },

      setActiveView(view) {
        set({ activeView: view });
      },

      clearError() {
        set({
          lastError: null,
          settingsFeedback: null,
          draftValidationError: null,
        });
      },

      async hydrate() {
        set({ isHydrating: true, lastError: null });
        try {
          const settings = await storage.getSettings();
          set({ settings, debugLogs: readPersistedDebugLogs() });

          const initialTree = await storage.getGoalTree();
          const tasks = [
            ...initialTree.looseTasks,
            ...initialTree.goals.flatMap(({ directTasks, stages }) => [
              ...directTasks,
              ...stages.flatMap(({ tasks: stageTasks }) => stageTasks),
            ]),
          ];
          for (const { microSteps } of tasks) {
            for (const step of microSteps) {
              if (step.status === 'running') {
                try {
                  await recoverTimer(step.id);
                } catch (error) {
                  await syncMissingEntity(error);
                }
              }
            }
          }

          await refreshBusinessState();
          set({ hydrated: true, isHydrating: false });
        } catch (err) {
          set({
            isHydrating: false,
            lastError:
              err instanceof Error ? err.message : '读取本地记录时遇到了一点小问题。',
          });
        }
      },

      async saveApiKey(rawKey) {
        const trimmed = rawKey.trim();
        if (trimmed.length === 0) {
          const msg = '请输入有效的 DeepSeek API Key，不能为空白字符。';
          set({ settingsFeedback: msg, lastError: msg });
          return { ok: false, error: msg };
        }

        await storage.saveSetting('api_key', trimmed);
        const settings = await storage.getSettings();
        set({
          settings,
          settingsFeedback: 'API Key 已保存在本机，随时可以清除或更换。',
          lastError: null,
        });
        return { ok: true };
      },

      async clearApiKey() {
        cancelW2Request();
        const wasInFlight = get().w1Loading || activeAbortController !== null;
        if (wasInFlight) {
          abortInFlightRequest();
        }
        await storage.deleteSetting('api_key');
        const settings = await storage.getSettings();
        const preservedDraft = get().w1InputDraft;
        set({
          settings,
          w1Loading: false,
          w1InputDraft: wasInFlight ? preservedDraft : get().w1InputDraft,
          settingsFeedback: '已从本机清除 DeepSeek API Key。',
          lastError: null,
        });
      },

      async acceptDisclosure() {
        await storage.saveSetting('disclosure_accepted', 'true');
        await storage.saveSetting('disclosure_accepted_at', toUtcIso(now()));
        const settings = await storage.getSettings();
        const pending = get().pendingW1Action;
        const retryW2 = get().w2Error?.code === 'DISCLOSURE_REQUIRED';

        set({
          settings,
          isDisclosureModalOpen: false,
          w1Error: null,
          lastError: null,
        });

        if (retryW2) {
          await get().retryW2();
        } else if (pending) {
          await get().retryPendingW1Action();
        }
      },

      openDisclosureModal() {
        set({ isDisclosureModalOpen: true });
      },

      dismissDisclosureModal() {
        set({
          isDisclosureModalOpen: false,
        });
      },

      async resetDisclosure() {
        cancelW2Request();
        const wasInFlight = get().w1Loading || activeAbortController !== null;
        if (wasInFlight) {
          abortInFlightRequest();
        }
        await storage.deleteSetting('disclosure_accepted');
        await storage.deleteSetting('disclosure_accepted_at');
        const settings = await storage.getSettings();
        const preservedDraft = get().w1InputDraft;
        set({
          settings,
          w1Loading: false,
          w1InputDraft: wasInFlight ? preservedDraft : get().w1InputDraft,
          settingsFeedback: '已重置联网透明披露状态，下次使用 AI 梳理前会再次向你确认。',
          lastError: null,
        });
      },

      async clearBusinessData() {
        abortInFlightRequest();
        get().closeW2();
        await storage.clearBusinessData();
        const todayDate = getLocalDateString(now());

        set({
          todayDate,
          goalTree: createEmptyGoalTree(),
          todayScheduleBlocks: [],
          todayStepSessions: [],
          todayAchievement: createEmptyAchievement(todayDate),
          w1Session: W1Engine.createInitialSession(),
          w1InputDraft: '',
          w1Loading: false,
          w1Error: null,
          pendingW1Action: null,
          skeletonDraft: null,
          actionDraft: null,
          isCommittingDraft: false,
          draftValidationError: null,
          actionDraftVerbHints: [],
          icebreakerContext: null,
          isIcebreakerModalOpen: false,
          activeTimer: null,
          pendingTaskCompletionPromptTaskId: null,
          lastError: null,
        });
      },

      startW1Mode(mode) {
        abortInFlightRequest();
        set({
          activeView: 'w1',
          w1Session: W1Engine.createInitialSession(mode),
          w1InputDraft: '',
          w1Loading: false,
          w1Error: null,
          pendingW1Action: null,
          skeletonDraft: null,
          actionDraft: null,
          isCommittingDraft: false,
          draftValidationError: null,
          actionDraftVerbHints: [],
          lastError: null,
        });
      },

      resetW1Session() {
        abortInFlightRequest();
        set({
          w1Session: W1Engine.createInitialSession(),
          w1InputDraft: '',
          w1Loading: false,
          w1Error: null,
          pendingW1Action: null,
          skeletonDraft: null,
          actionDraft: null,
          isCommittingDraft: false,
          draftValidationError: null,
          actionDraftVerbHints: [],
        });
      },

      setW1InputDraft(input) {
        const { w1Error, w1Session, pendingW1Action } = get();
        const isClearedEscape = pendingW1Action?.action.type === 'escape_to_draft' && !input.trim();
        set({
          w1InputDraft: input,
          ...(isClearedEscape ? {
            w1Session: { ...w1Session, lastUserInput: '' },
            pendingW1Action: {
              action: { type: 'escape_to_draft', input: '' },
              preservedDraft: input,
            },
          } : {}),
          w1Error:
            w1Error?.code === 'EMPTY_INPUT' && input.trim().length > 0
              ? null
              : w1Error,
        });
      },

      async submitW1Input(input) {
        const effectiveInput = input !== undefined ? input : get().w1InputDraft;
        if (input !== undefined) {
          set({ w1InputDraft: input });
        }

        const prepared = W1Engine.submitUserTurn(get().w1Session, effectiveInput);
        if (!prepared.ok) {
          set({
            w1Session: prepared.session,
            w1InputDraft: effectiveInput,
            w1Error: prepared.error,
          });
          return {
            ok: false,
            nextSession: prepared.session,
            error: prepared.error,
          };
        }

        set({ w1Session: prepared.session });
        return executeW1Turn(prepared.action, effectiveInput, prepared.session);
      },

      async escapeToDraft(input) {
        const effectiveInput = input !== undefined ? input : get().w1InputDraft;
        if (input !== undefined) {
          set({ w1InputDraft: input });
        }

        const prepared = W1Engine.triggerEscapeDraft(get().w1Session, effectiveInput);
        if (!prepared.ok) {
          set({
            w1Session: prepared.session,
            w1Error: prepared.error,
          });
          return {
            ok: false,
            nextSession: prepared.session,
            error: prepared.error,
          };
        }

        set({ w1Session: prepared.session });
        return executeW1Turn(prepared.action, effectiveInput, prepared.session);
      },

      selectDumpItem(item, targetMode) {
        try {
          const nextSession = W1Engine.selectDumpItem(get().w1Session, item, targetMode);
          set({
            w1Session: nextSession,
            w1Error: null,
          });
        } catch (err) {
          set({
            w1Error: {
              code: 'EMPTY_INPUT',
              userMessage: err instanceof Error ? err.message : '请先选择或填写一件要处理的事。',
              retryable: true,
            },
          });
        }
      },

      switchDumpTargetMode(targetMode) {
        const nextSession = W1Engine.switchDumpTargetMode(get().w1Session, targetMode);
        set({
          w1Session: nextSession,
          w1Error: null,
        });
      },

      async switchW1Mode(targetMode) {
        const { w1Session, w1InputDraft, w1Loading } = get();
        if (w1Loading) {
          return null;
        }
        const nextSession = W1Engine.switchModeWithContext(w1Session, targetMode);
        if (nextSession === w1Session) {
          return null;
        }

        set({
          w1Session: nextSession,
          w1Error: null,
          pendingW1Action: null,
          skeletonDraft: null,
          draftValidationError: null,
        });

        const hasUserContext = nextSession.messages.some((turn) => turn.role === 'user');
        if (!w1InputDraft.trim() && hasUserContext) {
          return executeW1Turn({ type: 'resume_in_mode' }, w1InputDraft, nextSession);
        }
        return null;
      },

      async proceedAfterDumpPick(extraInput) {
        const session = get().w1Session;
        const trimmedExtra = extraInput?.trim() ?? '';
        const hasExtraInput = trimmedExtra.length > 0;
        const lastMessage = session.messages[session.messages.length - 1];
        const expectedSelectionMsg = session.pickedItem?.trim()
          ? `我决定今天先处理这一件事：${session.pickedItem.trim()}`
          : null;
        const hasTrailingSelectionSummary = Boolean(
          expectedSelectionMsg &&
            lastMessage?.role === 'user' &&
            lastMessage.content.trim() === expectedSelectionMsg,
        );

        let text: string;
        let preservedDraft: string;

        if (hasExtraInput) {
          set({ w1InputDraft: extraInput! });
          text = extraInput!;
          preservedDraft = extraInput!;
        } else if (hasTrailingSelectionSummary && expectedSelectionMsg) {
          text = expectedSelectionMsg;
          preservedDraft = get().w1InputDraft;
        } else {
          const fallbackDraft = get().w1InputDraft;
          text = session.pickedItem?.trim() || fallbackDraft.trim();
          preservedDraft = fallbackDraft;
        }

        const prepared = W1Engine.submitUserTurn(session, text);
        if (!prepared.ok) {
          set({
            w1Session: prepared.session,
            w1Error: prepared.error,
          });
          return {
            ok: false,
            nextSession: prepared.session,
            error: prepared.error,
          };
        }

        if (!hasExtraInput && hasTrailingSelectionSummary) {
          const sessionPreservingInput: W1SessionState = {
            ...prepared.session,
            lastUserInput: session.lastUserInput,
          };
          set({ w1Session: sessionPreservingInput });
          return executeW1Turn(prepared.action, preservedDraft, sessionPreservingInput);
        }

        set({ w1Session: prepared.session });
        return executeW1Turn(prepared.action, preservedDraft, prepared.session);
      },

      async adjustSkeleton(feedback) {
        const trimmed = feedback?.trim() ?? '';
        if (trimmed.length === 0) {
          const nextSession = W1Engine.requestSkeletonAdjustment(get().w1Session);
          set({
            w1Session: nextSession,
            skeletonDraft: null,
            draftValidationError: null,
            w1Error: null,
            w1InputDraft: '',
          });
          return null;
        }

        set({ w1InputDraft: trimmed });
        return executeW1Turn(
          { type: 'adjust_skeleton', feedback: trimmed },
          trimmed,
          get().w1Session,
        );
      },

      async confirmSkeleton() {
        const draft = get().skeletonDraft;
        if (!draft) {
          const msg = '当前没有可确认的阶段骨架草案。';
          set({ draftValidationError: msg });
          return null;
        }

        const validation = validateSkeletonDraft(draft);
        if (!validation.ok) {
          set({ draftValidationError: validation.errors[0] ?? '阶段骨架存在未完善的内容。' });
          return null;
        }

        const confirmedSession = W1Engine.confirmSkeleton(
          get().w1Session,
          {
            goal_title: draft.goal_title,
            stages: draft.stages,
          },
          draft.selected_stage_temp_id,
        );

        set({
          w1Session: confirmedSession,
          skeletonDraft: null,
          draftValidationError: null,
          w1Error: null,
        });

        return executeW1Turn({ type: 'start_action_detail' }, '', confirmedSession);
      },

      cancelActiveRequest() {
        const wasLoading = get().w1Loading;
        if (!wasLoading && !activeAbortController) {
          return;
        }
        abortInFlightRequest();
        set({
          w1Loading: false,
          w1Error: {
            code: 'ABORTED',
            userMessage: '已取消本次 AI 梳理，你输入的内容都还在，随时可以修改或直接生成草案。',
            retryable: true,
          },
        });
      },

      async retryPendingW1Action() {
        const pending = get().pendingW1Action;
        if (!pending) {
          return null;
        }

        const currentDraft = get().w1InputDraft;
        const session = get().w1Session;
        const isPostPickReady =
          session.pickedItem !== null &&
          session.currentQuestion === null &&
          (session.stage === 'goal_stage_qa' || session.stage === 'task_quick_qa');

        if (currentDraft !== pending.preservedDraft) {
          if (pending.action.type === 'submit_user_turn') {
            if (isPostPickReady) {
              return get().proceedAfterDumpPick(currentDraft);
            }
            return get().submitW1Input(currentDraft);
          }
          if (pending.action.type === 'escape_to_draft') {
            return get().escapeToDraft(currentDraft);
          }
        }

        return executeW1Turn(pending.action, pending.preservedDraft);
      },

      updateSkeletonDraft(updater) {
        const current = get().skeletonDraft;
        if (!current) {
          return;
        }
        const next = updater(current);
        set({
          skeletonDraft: next,
          draftValidationError: null,
        });
      },

      updateSkeletonGoalTitle(goalTitle) {
        const current = get().skeletonDraft;
        if (!current) {
          return;
        }
        set({
          skeletonDraft: updateSkeletonGoalTitle(current, goalTitle),
          draftValidationError: null,
        });
      },

      updateSkeletonStage(stageTempId, patch) {
        const current = get().skeletonDraft;
        if (!current) {
          return;
        }
        set({
          skeletonDraft: updateSkeletonStage(current, stageTempId, patch),
          draftValidationError: null,
        });
      },

      selectSkeletonPrimaryStage(stageTempId) {
        const current = get().skeletonDraft;
        if (!current) {
          return;
        }
        set({
          skeletonDraft: selectSkeletonPrimaryStage(current, stageTempId),
          draftValidationError: null,
        });
      },

      addSkeletonStage(stage) {
        const current = get().skeletonDraft;
        if (!current) {
          return;
        }
        set({
          skeletonDraft: addSkeletonStage(current, stage, createId),
          draftValidationError: null,
        });
      },

      removeSkeletonStage(stageTempId) {
        const current = get().skeletonDraft;
        if (!current) {
          return false;
        }
        const res = removeSkeletonStage(current, stageTempId);
        if (!res.ok) {
          set({ draftValidationError: res.error ?? '无法继续删减阶段。' });
          return false;
        }
        set({
          skeletonDraft: res.draft,
          draftValidationError: null,
        });
        return true;
      },

      updateActionDraft(updater) {
        const current = get().actionDraft;
        if (!current) {
          return;
        }
        const next = updater(current);
        set({
          actionDraft: next,
          draftValidationError: null,
          actionDraftVerbHints: collectActionDraftVerbHints(next),
        });
      },

      updateActionTaskTitle(taskTempId, title) {
        const current = get().actionDraft;
        if (!current) {
          return;
        }
        const next = updateActionTaskTitle(current, taskTempId, title);
        set({
          actionDraft: next,
          draftValidationError: null,
        });
      },

      addActionTask(input) {
        const current = get().actionDraft;
        if (!current) {
          return;
        }
        const next = addActionTask(current, input, createId);
        set({
          actionDraft: next,
          draftValidationError: null,
          actionDraftVerbHints: collectActionDraftVerbHints(next),
        });
      },

      removeActionTask(taskTempId) {
        const current = get().actionDraft;
        if (!current) {
          return false;
        }
        const res = removeActionTask(current, taskTempId);
        if (!res.ok) {
          set({ draftValidationError: res.error ?? '无法继续删减任务。' });
          return false;
        }
        set({
          actionDraft: res.draft,
          draftValidationError: null,
          actionDraftVerbHints: collectActionDraftVerbHints(res.draft),
        });
        return true;
      },

      addDraftMicroStep(taskTempId, step) {
        const current = get().actionDraft;
        if (!current) {
          return;
        }
        const next = addDraftMicroStep(current, taskTempId, step);
        set({
          actionDraft: next,
          draftValidationError: null,
          actionDraftVerbHints: collectActionDraftVerbHints(next),
        });
      },

      updateDraftMicroStep(taskTempId, stepIndex, patch) {
        const current = get().actionDraft;
        if (!current) {
          return;
        }
        const next = updateDraftMicroStep(current, taskTempId, stepIndex, patch);
        set({
          actionDraft: next,
          draftValidationError: null,
          actionDraftVerbHints: collectActionDraftVerbHints(next),
        });
      },

      removeDraftMicroStep(taskTempId, stepIndex) {
        const current = get().actionDraft;
        if (!current) {
          return false;
        }
        const res = removeDraftMicroStep(current, taskTempId, stepIndex);
        if (!res.ok) {
          set({ draftValidationError: res.error ?? '无法继续删减步骤。' });
          return false;
        }
        set({
          actionDraft: res.draft,
          draftValidationError: null,
          actionDraftVerbHints: collectActionDraftVerbHints(res.draft),
        });
        return true;
      },

      updateActionDraftSummary(summary) {
        const current = get().actionDraft;
        if (!current) {
          return;
        }
        set({
          actionDraft: updateActionDraftSummary(current, summary),
          draftValidationError: null,
        });
      },

      async commitActionCard() {
        if (get().isCommittingDraft) {
          return {
            ok: false,
            errors: ['正在保存计划，请稍候。'],
          };
        }

        const draft = get().actionDraft;
        if (!draft) {
          const errors = ['当前没有可保存的行动确认卡草案。'];
          set({ draftValidationError: errors[0] });
          return { ok: false, errors };
        }

        set({ isCommittingDraft: true });
        try {
          const session = get().w1Session;
          const tree = get().goalTree;
          const gatewayResult = await commitActionPlanThroughGateway({
            storage,
            mode: draft.mode,
            skeletonDraft: session.skeletonDraft,
            actionDraft: draft,
            goalSortOrder: tree.goals.length,
            taskSortOrderStart: draft.mode === 'single_task' ? tree.looseTasks.length : 0,
            now,
            createId,
          });

          if (!gatewayResult.ok) {
            set({
              draftValidationError: gatewayResult.errors[0] ?? '保存前校验未通过，请检查填写内容。',
            });
            return gatewayResult;
          }

          const { result } = gatewayResult;
          const committedSession = W1Engine.markCommitted(session);

          set((state) => ({
            goalTree: appendCommittedPlan(state.goalTree, result),
            w1Session: committedSession,
            skeletonDraft: null,
            actionDraft: null,
            draftValidationError: null,
            actionDraftVerbHints: [],
            icebreakerContext: {
              goalId: result.goalId,
              stageId: result.stageId,
              taskId: result.taskId,
              firstStepId: result.firstStepId,
              createdTaskIds: result.createdTaskIds,
            },
            isIcebreakerModalOpen: true,
          }));

          try {
            await refreshBusinessState();
          } catch {
            // 计划已保存，先用提交载荷显示清单与破冰出口。
          }

          return gatewayResult;
        } catch (err) {
          const message =
            err instanceof Error && err.message.trim().length > 0
              ? err.message
              : '保存计划时遇到了存储异常，你的草案已保留，请重试。';
          set({
            draftValidationError: message,
          });
          return {
            ok: false,
            errors: [message],
          };
        } finally {
          set({ isCommittingDraft: false });
        }
      },

      cancelActiveDraft() {
        abortInFlightRequest();
        set({
          w1Session: W1Engine.createInitialSession(),
          w1InputDraft: '',
          w1Loading: false,
          w1Error: null,
          pendingW1Action: null,
          skeletonDraft: null,
          actionDraft: null,
          isCommittingDraft: false,
          draftValidationError: null,
          actionDraftVerbHints: [],
          activeView: 'home',
        });
      },

      async chooseIcebreakerExit(choice, slotType = 'morning') {
        const ctx = get().icebreakerContext;
        set({
          isIcebreakerModalOpen: false,
        });

        if (choice === 'start_first_step') {
          if (ctx?.firstStepId) {
            await get().startStepTimer(ctx.firstStepId);
          }
          set({
            activeView: 'timer',
            icebreakerContext: null,
          });
          return;
        }

        if (choice === 'go_today_schedule') {
          if (ctx?.taskId) {
            await get().addToTodaySchedule(ctx.taskId, slotType);
          }
          set({
            activeView: 'schedule',
            icebreakerContext: null,
          });
          return;
        }

        set({
          activeView: 'home',
          icebreakerContext: null,
        });
      },

      async listTodayScheduleBlocks(date) {
        const targetDate = date ?? getLocalDateString(now());
        const rawBlocks = await storage.listScheduleBlocks(targetDate);
        const sorted = sortScheduleBlocks(rawBlocks);
        if (date === undefined || date === getLocalDateString(now())) {
          set({
            todayDate: targetDate,
            todayScheduleBlocks: sorted,
          });
        }
        return sorted;
      },

      async addToTodaySchedule(taskId, slotType = 'morning', options) {
        const scheduleDate = options?.date ?? getLocalDateString(now());
        const existingForDate = await storage.listScheduleBlocks(scheduleDate);
        const sameSlotCount = existingForDate.filter((b) => b.slot_type === slotType).length;
        const nowIso = toUtcIso(now());

        const block: ScheduleBlock = {
          id: createId(),
          task_id: taskId,
          schedule_date: scheduleDate,
          slot_type: slotType,
          start_time: options?.startTime ?? null,
          end_time: options?.endTime ?? null,
          status: 'scheduled',
          sort_order: sameSlotCount,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const saved = await saveEntityEdit(() => storage.insertScheduleBlock(block));
        return saved.ok ? block : null;
      },

      async completeScheduleBlock(blockId) {
        await saveEntityEdit(() => storage.completeScheduleBlock(blockId, toUtcIso(now())));
      },

      async startStepTimer(stepId) {
        return runTimerTransition(async () => {
          const currentTimer = get().activeTimer;
          if (currentTimer) {
            if (currentTimer.stepId === stepId && currentTimer.status === 'running') {
              set({ activeView: 'timer' });
              return;
            }
            if (currentTimer.status === 'running') {
              await pauseActiveTimerInternal();
            }
          }

          const segmentId = createEntityId();
          const nowMs = now().getTime();
          const monotonicStartedAtMs = monotonicNow();
          let step: MicroStep | null;
          try {
            const ready = await recoverTimer(stepId);
            step = ready ? await storage.beginTimerSegment(stepId, { id: segmentId, startedAtMs: nowMs }) : null;
          } catch (error) {
            await syncMissingEntity(error);
            return;
          }
          if (!step) {
            await refreshBusinessState();
            set({ lastError: timerInUseMessage });
            return;
          }
          const nextTimer = createActiveTimer(step, nowMs, { segmentId, monotonicStartedAtMs });
          set({
            activeTimer: nextTimer,
            timerNowMs: nowMs,
            activeView: 'timer',
            lastError: null,
            pendingTaskCompletionPromptTaskId:
              get().pendingTaskCompletionPromptTaskId === step.task_id
                ? null
                : get().pendingTaskCompletionPromptTaskId,
          });
          await refreshBusinessState();
        });
      },

      tickTimer(nowMs) {
        const timer = get().activeTimer;
        set({
          timerNowMs: timer?.status === 'running'
            ? getObservedTimerNow(timer, nowMs)
            : nowMs ?? now().getTime(),
        });
      },

      async pauseStepTimer() {
        return runTimerTransition(async () => {
          await pauseActiveTimerInternal();
        });
      },

      async exitTimerForNow() {
        return runTimerTransition(async () => {
          const currentTimer = get().activeTimer;
          if (currentTimer && currentTimer.status === 'running') {
            await pauseActiveTimerInternal();
          }
          set({
            activeTimer: null,
            activeView: 'home',
          });
        });
      },

      async completeStep(stepId) {
        return runTimerTransition(async () => {
          const currentTimer = get().activeTimer;
          try {
            if (currentTimer?.stepId === stepId && currentTimer.status === 'running') {
              await finishActiveTimer(currentTimer, 'completed');
            } else {
              const ready = await recoverTimer(stepId);
              const latestTree = await storage.getGoalTree();
              const found = findStepNode(latestTree, stepId);
              if (!found) {
                await refreshBusinessState();
                set({ lastError: dataChangedMessage });
                return;
              }
              const { status, completed_at, updated_at } = completeStepWithoutActiveTimer(found.step, now().getTime());
              if (!ready || !await storage.updateMicroStep(stepId, { status, completed_at, updated_at })) {
                await refreshBusinessState();
                set({ lastError: timerInUseMessage });
                return;
              }
              if (currentTimer?.stepId === stepId) {
                set({ activeTimer: null });
              }
            }
          } catch (error) {
            await syncMissingEntity(error);
            return;
          }

          const refreshed = await refreshBusinessState();
          const updatedTaskNode = findStepNode(refreshed.goalTree, stepId)?.taskNode;
          if (
            updatedTaskNode &&
            updatedTaskNode.task.status !== 'completed' &&
            areAllTaskStepsCompleted(updatedTaskNode)
          ) {
            set({ pendingTaskCompletionPromptTaskId: updatedTaskNode.task.id });
          }
        });
      },

      async undoStepCompletion(stepId) {
        return runTimerTransition(async () => {
          const latestTree = await storage.getGoalTree();
          const found = findStepNode(latestTree, stepId);
          if (!found || found.step.status !== 'completed') {
            await refreshBusinessState();
            return;
          }

          const { status, completed_at, updated_at } = undoStepCompletionState(found.step, now().getTime());
          try {
            await storage.updateMicroStep(stepId, { status, completed_at, updated_at }, 'completed');
          } catch (error) {
            await syncMissingEntity(error);
            return;
          }

          if (get().pendingTaskCompletionPromptTaskId === found.taskNode.task.id) {
            set({ pendingTaskCompletionPromptTaskId: null });
          }

          await refreshBusinessState();
        });
      },

      async completeTask(taskId) {
        await saveEntityEdit(() => storage.updateTask(taskId, {
          status: 'completed',
          updated_at: toUtcIso(now()),
        }));

        if (get().pendingTaskCompletionPromptTaskId === taskId) {
          set({ pendingTaskCompletionPromptTaskId: null });
        }
      },

      dismissTaskCompletionPrompt() {
        set({ pendingTaskCompletionPromptTaskId: null });
      },

      async updateGoalBackgroundSummary(goalId, summary) {
        const validation = validateSummaryText(summary);
        if (!validation.ok) {
          set({ lastError: validation.error });
          return validation;
        }

        return saveEntityEdit(() => storage.updateGoal(goalId, {
          background_summary: summary.trim(),
          updated_at: toUtcIso(now()),
        }));
      },

      async updateTaskBackgroundSummary(taskId, summary) {
        const validation = validateSummaryText(summary);
        if (!validation.ok) {
          set({ lastError: validation.error });
          return validation;
        }

        return saveEntityEdit(() => storage.updateTask(taskId, {
          background_summary: summary.trim(),
          updated_at: toUtcIso(now()),
        }));
      },

      async renameGoal(goalId, title) {
        const trimmed = title.trim();
        if (trimmed.length === 0) {
          const error = '目标标题不能为空。';
          set({ lastError: error });
          return { ok: false, error };
        }

        return saveEntityEdit(() => storage.updateGoal(goalId, {
          title: trimmed,
          updated_at: toUtcIso(now()),
        }));
      },

      async renameStage(stageId, title, doneSignal) {
        const trimmed = title.trim();
        if (trimmed.length === 0) {
          const error = '阶段标题不能为空。';
          set({ lastError: error });
          return { ok: false, error };
        }

        return saveEntityEdit(() => storage.updateStage(stageId, {
          title: trimmed,
          ...(doneSignal === undefined ? {} : { done_signal: doneSignal.trim() }),
          updated_at: toUtcIso(now()),
        }));
      },

      async renameTask(taskId, title) {
        const trimmed = title.trim();
        if (trimmed.length === 0) {
          const error = '任务标题不能为空。';
          set({ lastError: error });
          return { ok: false, error };
        }

        return saveEntityEdit(() => storage.updateTask(taskId, {
          title: trimmed,
          updated_at: toUtcIso(now()),
        }));
      },

      async renameMicroStep(stepId, title, estMinutes) {
        const trimmed = title.trim();
        if (trimmed.length === 0) {
          const error = '步骤内容不能为空。';
          set({ lastError: error });
          return { ok: false, error };
        }

        const nextMinutes =
          estMinutes !== undefined && Number.isFinite(estMinutes) && estMinutes >= 1
            ? Math.floor(estMinutes)
            : undefined;

        return saveEntityEdit(async () => {
          await storage.updateMicroStep(stepId, {
            title: trimmed,
            ...(nextMinutes === undefined ? {} : { est_minutes: nextMinutes }),
            updated_at: toUtcIso(now()),
          });
        });
      },

      async addMicroStep(taskId, title, estMinutes = 5) {
        const trimmed = title.trim();
        if (trimmed.length === 0) {
          const error = '步骤内容不能为空。';
          set({ lastError: error });
          return { ok: false, error };
        }

        const nowIso = toUtcIso(now());

        const nextMinutes =
          Number.isFinite(estMinutes) && estMinutes >= 1 ? Math.floor(estMinutes) : 5;

        const saved = await saveEntityEdit(() => storage.insertMicroStep({
          id: createId(),
          task_id: taskId,
          title: trimmed,
          est_minutes: nextMinutes,
          status: 'todo',
          elapsed_seconds: 0,
          stuck_count: 0,
          sort_order: 0,
          completed_at: null,
          created_at: nowIso,
          updated_at: nowIso,
        }));

        if (saved.ok && get().pendingTaskCompletionPromptTaskId === taskId) {
          set({ pendingTaskCompletionPromptTaskId: null });
        }

        return saved;
      },

      async deleteGoal(goalId) {
        await storage.deleteGoal(goalId);
        await refreshBusinessState();
      },

      async deleteStage(stageId) {
        await storage.deleteStage(stageId);
        await refreshBusinessState();
      },

      async deleteTask(taskId) {
        await storage.deleteTask(taskId);
        await refreshBusinessState();
      },

      async deleteMicroStep(stepId) {
        await storage.deleteMicroStep(stepId);
        await refreshBusinessState();
      },
    };
  });

  return store;
}

const defaultFocusStore = createFocusStore();

export function useFocusStore(): FocusStoreState;
export function useFocusStore<U>(selector: (state: FocusStoreState) => U): U;
export function useFocusStore<U>(
  selector?: (state: FocusStoreState) => U,
): FocusStoreState | U {
  return selector
    ? useStore(defaultFocusStore, selector)
    : useStore(defaultFocusStore);
}

useFocusStore.getState = defaultFocusStore.getState;
useFocusStore.getInitialState = defaultFocusStore.getInitialState;
useFocusStore.setState = defaultFocusStore.setState;
useFocusStore.subscribe = defaultFocusStore.subscribe;
