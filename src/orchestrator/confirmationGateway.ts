import type { CommitActionPlanPayload, StorageAdapter } from '../adapters';
import {
  BACKGROUND_SUMMARY_MAX_LENGTH,
  type Goal,
  type MicroStep,
  type Stage,
  type Task,
  toUtcIso,
} from '../domain';
import {
  detectBannedAbstractVerb,
  type ActionCardPayload,
  type ActionTaskDraft,
  type BannedAbstractVerb,
  type MicroStepDraft,
  type SkeletonCardDraft,
  type SkeletonCardPayload,
  type SkeletonStage,
  type W1SessionState,
  type W1TargetMode,
} from '../workflows';

/** 阶段骨架草稿模型（对齐 W1 状态机 SkeletonCardDraft） */
export type SkeletonDraft = SkeletonCardDraft;

/** 行动确认卡草稿模型 */
export interface ActionDraft {
  mode: W1TargetMode;
  target_stage_id: string | null;
  tasks: ActionTaskDraft[];
  initial_background_summary: string;
}

/** 行内编辑结果（不合法变更如删空最后一个阶段时保留原草稿并给出温和提示） */
export interface DraftMutationResult<T> {
  ok: boolean;
  draft: T;
  error?: string;
}

/** 网关校验结果 */
export type GatewayValidationResult =
  | { ok: true }
  | {
      ok: false;
      errors: string[];
      field?: 'goal_title' | 'stages' | 'tasks' | 'steps' | 'summary';
    };

/** 非阻断的抽象动词温和提示（绝不阻断用户手工编辑或落库） */
export interface ActionDraftVerbHint {
  taskTempId: string;
  taskTitle: string;
  stepIndex: number;
  stepTitle: string;
  matchedVerb: BannedAbstractVerb;
  message: string;
}

/** 目标背景摘要字数统计 */
export interface BackgroundSummaryStats {
  length: number;
  maxLength: number;
  remaining: number;
  isOverLimit: boolean;
}

/** 原子落库后的实体索引，供破冰三选一出口直接承接 */
export interface CommittedPlanResult {
  goalId: string | null;
  stageId: string | null;
  taskId: string;
  firstStepId: string;
  createdTaskIds: string[];
  payload: CommitActionPlanPayload;
}

export type CommitGatewayResult =
  | { ok: true; result: CommittedPlanResult }
  | {
      ok: false;
      errors: string[];
      field?: 'goal_title' | 'stages' | 'tasks' | 'steps' | 'summary';
    };

export interface BuildCommitPayloadParams {
  mode: W1TargetMode;
  skeletonDraft?: SkeletonDraft | null;
  actionDraft: ActionDraft;
  goalSortOrder?: number;
  taskSortOrderStart?: number;
  now?: () => Date;
  createId?: () => string;
}

export interface CommitActionPlanGatewayParams extends BuildCommitPayloadParams {
  storage: StorageAdapter;
}

const DEFAULT_EST_MINUTES = 5;

export function createEntityId(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `id_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function cloneStagesWithSelection(
  stages: readonly SkeletonStage[],
  selectedStageTempId: string,
): SkeletonStage[] {
  return stages.map((stage) => ({
    ...stage,
    recommended_first: stage.temp_id === selectedStageTempId,
  }));
}

function resolveSelectedStageId(
  stages: readonly SkeletonStage[],
  preferredId?: string,
): string {
  if (stages.length === 0) {
    return '';
  }
  if (preferredId && stages.some((stage) => stage.temp_id === preferredId)) {
    return preferredId;
  }
  const recommended = stages.find((stage) => stage.recommended_first);
  return recommended ? recommended.temp_id : stages[0].temp_id;
}

/** 创建阶段骨架草稿（不可变副本） */
export function createSkeletonDraft(
  payload: SkeletonCardPayload,
  selectedStageTempId?: string,
): SkeletonDraft {
  const stages = payload.stages.map((stage) => ({ ...stage }));
  const selectedId = resolveSelectedStageId(stages, selectedStageTempId);
  return {
    goal_title: payload.goal_title,
    stages: cloneStagesWithSelection(stages, selectedId),
    selected_stage_temp_id: selectedId,
  };
}

/** 从 W1 会话初始化阶段骨架草稿 */
export function createSkeletonDraftFromSession(session: W1SessionState): SkeletonDraft | null {
  if (!session.skeletonDraft) {
    return null;
  }
  return createSkeletonDraft(
    {
      goal_title: session.skeletonDraft.goal_title,
      stages: session.skeletonDraft.stages,
    },
    session.skeletonDraft.selected_stage_temp_id,
  );
}

/** 修改骨架目标标题 */
export function updateSkeletonGoalTitle(
  draft: SkeletonDraft,
  goalTitle: string,
): SkeletonDraft {
  return {
    ...draft,
    goal_title: goalTitle,
    stages: draft.stages.map((stage) => ({ ...stage })),
  };
}

/** 修改骨架中某个阶段的标题或完成标志 */
export function updateSkeletonStage(
  draft: SkeletonDraft,
  stageTempId: string,
  patch: { title?: string; done_signal?: string },
): SkeletonDraft {
  return {
    ...draft,
    stages: draft.stages.map((stage) =>
      stage.temp_id === stageTempId
        ? {
            ...stage,
            title: patch.title !== undefined ? patch.title : stage.title,
            done_signal: patch.done_signal !== undefined ? patch.done_signal : stage.done_signal,
          }
        : { ...stage },
    ),
  };
}

/** 改选主攻阶段并同步 recommended_first */
export function selectSkeletonPrimaryStage(
  draft: SkeletonDraft,
  stageTempId: string,
): SkeletonDraft {
  if (!draft.stages.some((stage) => stage.temp_id === stageTempId)) {
    return draft;
  }
  return {
    ...draft,
    stages: cloneStagesWithSelection(draft.stages, stageTempId),
    selected_stage_temp_id: stageTempId,
  };
}

/** 增补阶段 */
export function addSkeletonStage(
  draft: SkeletonDraft,
  stage?: Partial<Pick<SkeletonStage, 'temp_id' | 'title' | 'done_signal'>>,
  createId: () => string = createEntityId,
): SkeletonDraft {
  let tempId = stage?.temp_id?.trim() || `stage_${createId().slice(0, 8)}`;
  while (draft.stages.some((existing) => existing.temp_id === tempId)) {
    tempId = `stage_${createId().slice(0, 8)}`;
  }

  const nextStage: SkeletonStage = {
    temp_id: tempId,
    title: stage?.title ?? '',
    done_signal: stage?.done_signal ?? '',
    recommended_first: draft.stages.length === 0,
  };

  const nextSelectedId =
    draft.stages.length === 0 ? tempId : draft.selected_stage_temp_id;

  return {
    ...draft,
    stages: cloneStagesWithSelection([...draft.stages, nextStage], nextSelectedId),
    selected_stage_temp_id: nextSelectedId,
  };
}

/** 删减阶段（防删空：仅剩 1 个阶段时拒绝删减并返回温和提示；删掉当前主攻阶段则自动回退到剩余首个阶段） */
export function removeSkeletonStage(
  draft: SkeletonDraft,
  stageTempId: string,
): DraftMutationResult<SkeletonDraft> {
  if (!draft.stages.some((stage) => stage.temp_id === stageTempId)) {
    return {
      ok: false,
      draft,
      error: '未找到要删减的阶段。',
    };
  }

  if (draft.stages.length <= 1) {
    return {
      ok: false,
      draft,
      error: '至少需要保留 1 个阶段，无法继续删减。',
    };
  }

  const remaining = draft.stages
    .filter((stage) => stage.temp_id !== stageTempId)
    .map((stage) => ({ ...stage }));

  const nextSelectedId =
    draft.selected_stage_temp_id === stageTempId
      ? remaining[0].temp_id
      : resolveSelectedStageId(remaining, draft.selected_stage_temp_id);

  return {
    ok: true,
    draft: {
      ...draft,
      stages: cloneStagesWithSelection(remaining, nextSelectedId),
      selected_stage_temp_id: nextSelectedId,
    },
  };
}

function cloneActionTasks(tasks: readonly ActionTaskDraft[]): ActionTaskDraft[] {
  return tasks.map((task) => ({
    ...task,
    micro_steps: task.micro_steps.map((step) => ({ ...step })),
  }));
}

/** 创建行动确认卡草稿 */
export function createActionDraft(input: {
  mode: W1TargetMode;
  target_stage_id: string | null;
  tasks: readonly ActionTaskDraft[];
  initial_background_summary: string;
}): ActionDraft {
  return {
    mode: input.mode,
    target_stage_id: input.mode === 'long_term_goal' ? input.target_stage_id : null,
    tasks: cloneActionTasks(input.tasks),
    initial_background_summary: input.initial_background_summary,
  };
}

/** 从 W1 会话初始化行动确认卡草稿 */
export function createActionDraftFromSession(session: W1SessionState): ActionDraft | null {
  if (!session.actionDraft) {
    return null;
  }

  const mode: W1TargetMode =
    session.mode === 'long_term_goal'
      ? 'long_term_goal'
      : session.mode === 'single_task'
        ? 'single_task'
        : session.suggestedTargetMode === 'long_term_goal'
          ? 'long_term_goal'
          : 'single_task';

  const targetStageId =
    mode === 'long_term_goal'
      ? (session.skeletonDraft?.selected_stage_temp_id ?? session.actionDraft.target_stage_id)
      : null;

  return createActionDraft({
    mode,
    target_stage_id: targetStageId,
    tasks: session.actionDraft.tasks,
    initial_background_summary: session.actionDraft.initial_background_summary,
  });
}

/** 修改行动草稿中任务标题 */
export function updateActionTaskTitle(
  draft: ActionDraft,
  taskTempId: string,
  title: string,
): ActionDraft {
  return {
    ...draft,
    tasks: draft.tasks.map((task) =>
      task.temp_id === taskTempId
        ? {
            ...task,
            title,
            micro_steps: task.micro_steps.map((step) => ({ ...step })),
          }
        : {
            ...task,
            micro_steps: task.micro_steps.map((step) => ({ ...step })),
          },
    ),
  };
}

/** 增补行动草稿中的任务 */
export function addActionTask(
  draft: ActionDraft,
  input?: Partial<Pick<ActionTaskDraft, 'temp_id' | 'title' | 'is_primary' | 'micro_steps'>>,
  createId: () => string = createEntityId,
): ActionDraft {
  let tempId = input?.temp_id?.trim() || `task_${createId().slice(0, 8)}`;
  while (draft.tasks.some((existing) => existing.temp_id === tempId)) {
    tempId = `task_${createId().slice(0, 8)}`;
  }

  const shouldBePrimary = Boolean(input?.is_primary) || draft.tasks.length === 0;
  const baseTasks = shouldBePrimary
    ? draft.tasks.map((task) => ({
        ...task,
        is_primary: false,
        micro_steps: task.micro_steps.map((step) => ({ ...step })),
      }))
    : cloneActionTasks(draft.tasks);

  const newTask: ActionTaskDraft = {
    temp_id: tempId,
    title: input?.title ?? '',
    is_primary: shouldBePrimary,
    micro_steps: input?.micro_steps
      ? input.micro_steps.map((step) => ({ ...step }))
      : shouldBePrimary
        ? [{ title: '', est_minutes: DEFAULT_EST_MINUTES }]
        : [],
  };

  return {
    ...draft,
    tasks: [...baseTasks, newTask],
  };
}

/** 删减行动草稿中的任务（防删光至 0 个任务） */
export function removeActionTask(
  draft: ActionDraft,
  taskTempId: string,
): DraftMutationResult<ActionDraft> {
  const target = draft.tasks.find((task) => task.temp_id === taskTempId);
  if (!target) {
    return {
      ok: false,
      draft,
      error: '未找到要删减的任务。',
    };
  }

  if (draft.tasks.length <= 1) {
    return {
      ok: false,
      draft,
      error: '至少需要保留 1 个任务，无法继续删减。',
    };
  }

  const remaining = cloneActionTasks(
    draft.tasks.filter((task) => task.temp_id !== taskTempId),
  );

  if (!remaining.some((task) => task.is_primary)) {
    const candidate = remaining.find((task) => task.micro_steps.length > 0) ?? remaining[0];
    candidate.is_primary = true;
  }

  return {
    ok: true,
    draft: {
      ...draft,
      tasks: remaining,
    },
  };
}

/** 增补最小步骤 */
export function addDraftMicroStep(
  draft: ActionDraft,
  taskTempId: string,
  step?: Partial<MicroStepDraft>,
): ActionDraft {
  const nextStep: MicroStepDraft = {
    title: step?.title ?? '',
    est_minutes:
      step?.est_minutes !== undefined && Number.isFinite(step.est_minutes) && step.est_minutes >= 1
        ? Math.floor(step.est_minutes)
        : DEFAULT_EST_MINUTES,
  };

  return {
    ...draft,
    tasks: draft.tasks.map((task) =>
      task.temp_id === taskTempId
        ? {
            ...task,
            micro_steps: [...task.micro_steps.map((s) => ({ ...s })), nextStep],
          }
        : {
            ...task,
            micro_steps: task.micro_steps.map((s) => ({ ...s })),
          },
    ),
  };
}

/** 修改最小步骤标题或预估分钟数 */
export function updateDraftMicroStep(
  draft: ActionDraft,
  taskTempId: string,
  stepIndex: number,
  patch: Partial<MicroStepDraft>,
): ActionDraft {
  return {
    ...draft,
    tasks: draft.tasks.map((task) => {
      if (task.temp_id !== taskTempId) {
        return {
          ...task,
          micro_steps: task.micro_steps.map((step) => ({ ...step })),
        };
      }
      return {
        ...task,
        micro_steps: task.micro_steps.map((step, idx) =>
          idx === stepIndex
            ? {
                title: patch.title !== undefined ? patch.title : step.title,
                est_minutes: patch.est_minutes !== undefined ? patch.est_minutes : step.est_minutes,
              }
            : { ...step },
        ),
      };
    }),
  };
}

/** 删减最小步骤（防主任务或已展开任务删光至 0 步） */
export function removeDraftMicroStep(
  draft: ActionDraft,
  taskTempId: string,
  stepIndex: number,
): DraftMutationResult<ActionDraft> {
  const targetTask = draft.tasks.find((task) => task.temp_id === taskTempId);
  if (
    !targetTask ||
    !Number.isInteger(stepIndex) ||
    stepIndex < 0 ||
    stepIndex >= targetTask.micro_steps.length
  ) {
    return {
      ok: false,
      draft,
      error: '未找到要删减的步骤。',
    };
  }

  const expandedTasksCount = draft.tasks.filter((task) => task.micro_steps.length > 0).length;
  const mustKeepAtLeastOneStep = targetTask.is_primary || expandedTasksCount <= 1;

  if (mustKeepAtLeastOneStep && targetTask.micro_steps.length <= 1) {
    return {
      ok: false,
      draft,
      error: '当前行动任务至少需要保留 1 个最小步骤，无法继续删减。',
    };
  }

  return {
    ok: true,
    draft: {
      ...draft,
      tasks: draft.tasks.map((task) =>
        task.temp_id === taskTempId
          ? {
              ...task,
              micro_steps: task.micro_steps
                .filter((_, idx) => idx !== stepIndex)
                .map((step) => ({ ...step })),
            }
          : {
              ...task,
              micro_steps: task.micro_steps.map((step) => ({ ...step })),
            },
      ),
    },
  };
}

/** 编辑初始目标背景摘要 */
export function updateActionDraftSummary(
  draft: ActionDraft,
  summary: string,
): ActionDraft {
  return {
    ...draft,
    initial_background_summary: summary,
    tasks: cloneActionTasks(draft.tasks),
  };
}

/** 统计目标背景摘要字数（按去首尾空白字符数计算） */
export function getBackgroundSummaryStats(summary: string): BackgroundSummaryStats {
  const length = summary.trim().length;
  return {
    length,
    maxLength: BACKGROUND_SUMMARY_MAX_LENGTH,
    remaining: BACKGROUND_SUMMARY_MAX_LENGTH - length,
    isOverLimit: length > BACKGROUND_SUMMARY_MAX_LENGTH,
  };
}

/** 校验阶段骨架草稿 */
export function validateSkeletonDraft(draft: SkeletonDraft): GatewayValidationResult {
  const errors: string[] = [];
  let field: 'goal_title' | 'stages' | undefined;

  if (draft.goal_title.trim().length === 0) {
    errors.push('目标名称不能为空，请补充简短的目标标题。');
    field = 'goal_title';
  }

  if (draft.stages.length < 1) {
    errors.push('至少需要保留 1 个阶段。');
    field = field ?? 'stages';
  }

  draft.stages.forEach((stage, index) => {
    if (stage.title.trim().length === 0) {
      errors.push(`第 ${index + 1} 个阶段的标题不能为空。`);
      field = field ?? 'stages';
    }
  });

  if (
    draft.stages.length >= 1 &&
    !draft.stages.some((stage) => stage.temp_id === draft.selected_stage_temp_id)
  ) {
    errors.push('请选择 1 个当前主攻阶段。');
    field = field ?? 'stages';
  }

  if (errors.length > 0) {
    return { ok: false, errors, field };
  }
  return { ok: true };
}

/**
 * 校验行动确认卡草稿。
 * 注意：绝不调用抽象动词黑名单阻断用户手工编辑的步骤！
 */
export function validateActionDraft(draft: ActionDraft): GatewayValidationResult {
  const errors: string[] = [];
  let field: 'tasks' | 'steps' | 'summary' | undefined;

  if (draft.tasks.length < 1) {
    errors.push('至少需要保留 1 个任务。');
    field = 'tasks';
  }

  const primaryTasks = draft.tasks.filter((task) => task.is_primary);
  if (draft.tasks.length >= 1 && primaryTasks.length < 1) {
    errors.push('请指定 1 个首选主任务来展开最小步骤。');
    field = field ?? 'tasks';
  }

  let totalSteps = 0;
  draft.tasks.forEach((task, taskIdx) => {
    if (task.title.trim().length === 0) {
      errors.push(`第 ${taskIdx + 1} 个任务的标题不能为空。`);
      field = field ?? 'tasks';
    }

    if (task.is_primary && task.micro_steps.length < 1) {
      errors.push('主任务至少需要保留 1 个最小步骤。');
      field = field ?? 'steps';
    }

    totalSteps += task.micro_steps.length;
    task.micro_steps.forEach((step, stepIdx) => {
      if (step.title.trim().length === 0) {
        errors.push(`任务「${task.title.trim() || `#${taskIdx + 1}`}」的第 ${stepIdx + 1} 个步骤不能为空。`);
        field = field ?? 'steps';
      }
      if (!Number.isFinite(step.est_minutes) || !Number.isInteger(step.est_minutes) || step.est_minutes < 1) {
        errors.push(
          `任务「${task.title.trim() || `#${taskIdx + 1}`}」的第 ${stepIdx + 1} 个步骤预计分钟数需为不小于 1 的整数。`,
        );
        field = field ?? 'steps';
      }
    });
  });

  if (draft.tasks.length >= 1 && totalSteps < 1) {
    errors.push('至少需要保留 1 个最小步骤，才能放心开始第一步。');
    field = field ?? 'steps';
  }

  const summaryLength = draft.initial_background_summary.trim().length;
  if (summaryLength === 0) {
    errors.push('目标背景摘要不能为空，请保留一句简短的目标背景或现实约束。');
    field = field ?? 'summary';
  } else if (summaryLength > BACKGROUND_SUMMARY_MAX_LENGTH) {
    errors.push(
      `目标背景摘要不能超过 ${BACKGROUND_SUMMARY_MAX_LENGTH} 字（当前 ${summaryLength} 字），请稍微精简后再保存。`,
    );
    field = field ?? 'summary';
  }

  if (errors.length > 0) {
    return { ok: false, errors, field };
  }
  return { ok: true };
}

/**
 * 收集用户手工编辑步骤中的非阻断抽象动词温和提示。
 * 仅用于 UI 轻提示，绝不影响 validateActionDraft 或落库。
 */
export function collectActionDraftVerbHints(draft: ActionDraft): ActionDraftVerbHint[] {
  const hints: ActionDraftVerbHint[] = [];

  for (const task of draft.tasks) {
    task.micro_steps.forEach((step, stepIndex) => {
      const detection = detectBannedAbstractVerb(step.title);
      if (detection.isBanned && detection.matchedVerb) {
        hints.push({
          taskTempId: task.temp_id,
          taskTitle: task.title.trim(),
          stepIndex,
          stepTitle: step.title.trim(),
          matchedVerb: detection.matchedVerb,
          message: `步骤「${step.title.trim()}」中的「${detection.matchedVerb}」偏抽象，如果想更顺手可以改成具体动作；保持现状也完全可以直接保存。`,
        });
      }
    });
  }

  return hints;
}

/** 构建统一原子落库载荷（纯函数，不读写存储） */
export function buildCommitActionPlanPayload(
  params: BuildCommitPayloadParams,
): { ok: true; result: CommittedPlanResult } | { ok: false; errors: string[]; field?: 'goal_title' | 'stages' | 'tasks' | 'steps' | 'summary' } {
  const actionValidation = validateActionDraft(params.actionDraft);
  if (!actionValidation.ok) {
    return actionValidation;
  }

  const nowDate = params.now ? params.now() : new Date();
  const nowIso = toUtcIso(nowDate);
  const createId = params.createId ?? createEntityId;
  const trimmedSummary = params.actionDraft.initial_background_summary.trim();

  if (params.mode === 'long_term_goal') {
    if (!params.skeletonDraft) {
      return {
        ok: false,
        errors: ['缺少阶段骨架信息，无法完成长期目标落库。'],
        field: 'stages',
      };
    }

    const skeletonValidation = validateSkeletonDraft(params.skeletonDraft);
    if (!skeletonValidation.ok) {
      return skeletonValidation;
    }

    const goalId = createId();
    const goal: Goal = {
      id: goalId,
      title: params.skeletonDraft.goal_title.trim(),
      status: 'active',
      background_summary: trimmedSummary,
      sort_order: params.goalSortOrder ?? 0,
      created_at: nowIso,
      updated_at: nowIso,
    };

    const stageIdMap = new Map<string, string>();
    const stages: Stage[] = params.skeletonDraft.stages.map((stageDraft, index) => {
      const realStageId = createId();
      stageIdMap.set(stageDraft.temp_id, realStageId);
      const isSelected = stageDraft.temp_id === params.skeletonDraft!.selected_stage_temp_id;
      return {
        id: realStageId,
        goal_id: goalId,
        title: stageDraft.title.trim(),
        done_signal: stageDraft.done_signal.trim(),
        status: isSelected ? 'active' : 'unexpanded',
        sort_order: index,
        created_at: nowIso,
        updated_at: nowIso,
      };
    });

    const selectedRealStageId = stageIdMap.get(params.skeletonDraft.selected_stage_temp_id) ?? null;
    if (!selectedRealStageId) {
      return {
        ok: false,
        errors: ['未能匹配到选中的主攻阶段，请重新确认主攻阶段。'],
        field: 'stages',
      };
    }

    const tasks: Task[] = [];
    const microSteps: MicroStep[] = [];
    const createdTaskIds: string[] = [];
    let primaryTaskId: string | null = null;
    let firstStepId: string | null = null;

    params.actionDraft.tasks.forEach((taskDraft, taskIdx) => {
      const realTaskId = createId();
      createdTaskIds.push(realTaskId);
      const hasSteps = taskDraft.micro_steps.length > 0;
      const isExpandedTask = taskDraft.is_primary || hasSteps;

      tasks.push({
        id: realTaskId,
        goal_id: goalId,
        stage_id: selectedRealStageId,
        title: taskDraft.title.trim(),
        status: isExpandedTask ? 'active' : 'pending_split',
        background_summary: '',
        sort_order: (params.taskSortOrderStart ?? 0) + taskIdx,
        created_at: nowIso,
        updated_at: nowIso,
      });

      if (hasSteps) {
        taskDraft.micro_steps.forEach((stepDraft, stepIdx) => {
          const realStepId = createId();
          microSteps.push({
            id: realStepId,
            task_id: realTaskId,
            title: stepDraft.title.trim(),
            est_minutes: Math.floor(stepDraft.est_minutes),
            status: 'todo',
            elapsed_seconds: 0,
            stuck_count: 0,
            sort_order: stepIdx,
            completed_at: null,
            created_at: nowIso,
            updated_at: nowIso,
          });
          if (taskDraft.is_primary && firstStepId === null) {
            firstStepId = realStepId;
          }
        });
      }

      if (taskDraft.is_primary && primaryTaskId === null) {
        primaryTaskId = realTaskId;
      }
    });

    if (!primaryTaskId || !firstStepId) {
      return {
        ok: false,
        errors: ['主任务至少需要包含 1 个最小步骤。'],
        field: 'steps',
      };
    }

    return {
      ok: true,
      result: {
        goalId,
        stageId: selectedRealStageId,
        taskId: primaryTaskId,
        firstStepId,
        createdTaskIds,
        payload: {
          goal,
          stages,
          tasks,
          microSteps,
        },
      },
    };
  }

  // single_task 模式：不建 Goal / Stage，显式 goal_id = null, stage_id = null
  const tasks: Task[] = [];
  const microSteps: MicroStep[] = [];
  const createdTaskIds: string[] = [];
  let primaryTaskId: string | null = null;
  let firstStepId: string | null = null;

  params.actionDraft.tasks.forEach((taskDraft, taskIdx) => {
    const realTaskId = createId();
    createdTaskIds.push(realTaskId);
    const hasSteps = taskDraft.micro_steps.length > 0;
    const isExpandedTask = taskDraft.is_primary || hasSteps;

    tasks.push({
      id: realTaskId,
      goal_id: null,
      stage_id: null,
      title: taskDraft.title.trim(),
      status: isExpandedTask ? 'active' : 'pending_split',
      background_summary: taskDraft.is_primary ? trimmedSummary : '',
      sort_order: (params.taskSortOrderStart ?? 0) + taskIdx,
      created_at: nowIso,
      updated_at: nowIso,
    });

    if (hasSteps) {
      taskDraft.micro_steps.forEach((stepDraft, stepIdx) => {
        const realStepId = createId();
        microSteps.push({
          id: realStepId,
          task_id: realTaskId,
          title: stepDraft.title.trim(),
          est_minutes: Math.floor(stepDraft.est_minutes),
          status: 'todo',
          elapsed_seconds: 0,
          stuck_count: 0,
          sort_order: stepIdx,
          completed_at: null,
          created_at: nowIso,
          updated_at: nowIso,
        });
        if (taskDraft.is_primary && firstStepId === null) {
          firstStepId = realStepId;
        }
      });
    }

    if (taskDraft.is_primary && primaryTaskId === null) {
      primaryTaskId = realTaskId;
    }
  });

  if (!primaryTaskId || !firstStepId) {
    return {
      ok: false,
      errors: ['主任务至少需要包含 1 个最小步骤。'],
      field: 'steps',
    };
  }

  return {
    ok: true,
    result: {
      goalId: null,
      stageId: null,
      taskId: primaryTaskId,
      firstStepId,
      createdTaskIds,
      payload: {
        goal: null,
        stages: [],
        tasks,
        microSteps,
      },
    },
  };
}

/**
 * 统一确认网关原子落库入口。
 * 绝不静默写入：仅在用户显式确认时调用，先校验后一次性调用 storage.commitActionPlan。
 */
export async function commitActionPlanThroughGateway(
  params: CommitActionPlanGatewayParams,
): Promise<CommitGatewayResult> {
  const built = buildCommitActionPlanPayload(params);
  if (!built.ok) {
    return built;
  }

  try {
    await params.storage.commitActionPlan(built.result.payload);
  } catch (err) {
    return {
      ok: false,
      errors: [
        err instanceof Error && err.message.trim().length > 0
          ? err.message
          : '保存计划时遇到了存储异常，你的草案已保留，请重试。',
      ],
    };
  }

  return {
    ok: true,
    result: built.result,
  };
}

export type { ActionCardPayload, ActionTaskDraft, MicroStepDraft, SkeletonStage };
