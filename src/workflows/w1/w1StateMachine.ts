import type { W1Mode } from '../../domain';
import {
  callDeepSeekFrame,
  DeepSeekClientError,
  type DeepSeekClientDeps,
  type DeepSeekClientErrorCode,
} from '../llm/deepseekClient';
import {
  buildW1PromptMessages,
  type W1PromptHistoryItem,
  type W1PromptStage,
} from '../prompts/w1Prompts';
import type {
  ActionCardPayload,
  QuestionPayload,
  SkeletonCardPayload,
  SkeletonStage,
  W1OutputFrame,
} from '../schemas/frames';
import {
  isPickOneQuestion,
  SINGLE_TASK_ACTION_TASK_COUNT,
  type FrameValidationOptions,
} from '../validators/frameValidator';

export const DUMP_CALM_MAX_ROUNDS = 2;
export const GOAL_STAGE_QA_MAX_ROUNDS = 3;
export const TASK_QUICK_QA_MAX_ROUNDS = 2;
export const ACTION_DETAIL_QA_MAX_ROUNDS = 1;

export type W1Stage =
  | 'select_mode'
  | 'dump_calm'
  | 'pick_one'
  | 'goal_stage_qa'
  | 'skeleton_card'
  | 'action_detail_qa'
  | 'task_quick_qa'
  | 'action_card'
  | 'committed';

export type W1TargetMode = Exclude<W1Mode, 'brain_dump'>;

export interface W1ChatTurn {
  role: 'user' | 'assistant';
  stage: W1Stage;
  content: string;
}

export interface SkeletonCardDraft {
  goal_title: string;
  stages: SkeletonStage[];
  selected_stage_temp_id: string;
}

export interface W1SessionState {
  mode: W1Mode | null;
  stage: W1Stage;
  qaRound: number;
  adjustmentCount: number;
  messages: W1ChatTurn[];
  dumpContext: string;
  dumpItems: string[];
  pickedItem: string | null;
  suggestedTargetMode: W1TargetMode | null;
  currentQuestion: QuestionPayload | null;
  currentEmpathyLine: string;
  skeletonDraft: SkeletonCardDraft | null;
  actionDraft: ActionCardPayload | null;
  lastUserInput: string;
  adjustmentFeedback: string;
}

export type W1TurnErrorCode = DeepSeekClientErrorCode | 'EMPTY_INPUT' | 'INVALID_STATE';

export interface W1TurnError {
  code: W1TurnErrorCode;
  userMessage: string;
  status?: number;
  retryable: boolean;
  cause?: unknown;
}

export type W1TurnAction =
  | { type: 'submit_user_turn'; input: string }
  | { type: 'escape_to_draft'; input?: string }
  | { type: 'resume_in_mode' }
  | { type: 'start_action_detail' }
  | { type: 'adjust_skeleton'; feedback?: string };

export type W1PrepareResult =
  | {
      ok: true;
      session: W1SessionState;
      action: W1TurnAction;
    }
  | {
      ok: false;
      session: W1SessionState;
      error: W1TurnError;
    };

export type W1StepResult =
  | {
      ok: true;
      nextSession: W1SessionState;
      frame: W1OutputFrame;
      repaired: boolean;
      attempts: number;
    }
  | {
      ok: false;
      nextSession: W1SessionState;
      error: W1TurnError;
    };

function initialStageForMode(mode?: W1Mode | null): W1Stage {
  switch (mode) {
    case 'brain_dump':
      return 'dump_calm';
    case 'long_term_goal':
      return 'goal_stage_qa';
    case 'single_task':
      return 'task_quick_qa';
    default:
      return 'select_mode';
  }
}

function targetStageForMode(targetMode: W1TargetMode): 'goal_stage_qa' | 'task_quick_qa' {
  return targetMode === 'long_term_goal' ? 'goal_stage_qa' : 'task_quick_qa';
}

function resolveSelectedStageId(
  stages: readonly SkeletonStage[],
  preferredId?: string,
): string {
  if (preferredId && stages.some((stage) => stage.temp_id === preferredId)) {
    return preferredId;
  }
  const recommended = stages.find((stage) => stage.recommended_first);
  return recommended ? recommended.temp_id : stages[0].temp_id;
}

function appendDumpContext(existing: string, addition: string): string {
  const trimmedAddition = addition.trim();
  if (trimmedAddition.length === 0) {
    return existing;
  }
  if (existing.trim().length === 0) {
    return trimmedAddition;
  }
  return `${existing.trim()}\n${trimmedAddition}`;
}

function hasSubmittedContext(session: W1SessionState): boolean {
  return session.messages.some((message) => message.role === 'user') ||
    Boolean(session.dumpContext.trim() || session.pickedItem?.trim() || session.skeletonDraft);
}

function buildSkeletonDraft(
  payload: SkeletonCardPayload,
  preferredStageId?: string,
): SkeletonCardDraft {
  const selectedId = resolveSelectedStageId(payload.stages, preferredStageId);
  return {
    goal_title: payload.goal_title,
    stages: payload.stages.map((stage) => ({
      ...stage,
      recommended_first: stage.temp_id === selectedId,
    })),
    selected_stage_temp_id: selectedId,
  };
}

/**
 * 纯 TS 不可变 W1 状态机引擎（零 React / DOM / Storage 依赖）
 */
export const W1Engine = {
  createInitialSession(mode?: W1Mode): W1SessionState {
    return {
      mode: mode ?? null,
      stage: initialStageForMode(mode),
      qaRound: 0,
      adjustmentCount: 0,
      messages: [],
      dumpContext: '',
      dumpItems: [],
      pickedItem: null,
      suggestedTargetMode:
        mode === 'long_term_goal' || mode === 'single_task' ? mode : null,
      currentQuestion: null,
      currentEmpathyLine: '',
      skeletonDraft: null,
      actionDraft: null,
      lastUserInput: '',
      adjustmentFeedback: '',
    };
  },

  submitUserTurn(session: W1SessionState, input: string): W1PrepareResult {
    const trimmed = input.trim();
    if (trimmed.length === 0) {
      return {
        ok: false,
        session,
        error: {
          code: 'EMPTY_INPUT',
          userMessage: '可以先写一两句当下的想法，再开始梳理。',
          retryable: true,
        },
      };
    }

    if (
      session.stage === 'select_mode' ||
      session.stage === 'skeleton_card' ||
      session.stage === 'action_card' ||
      session.stage === 'committed'
    ) {
      return {
        ok: false,
        session,
        error: {
          code: 'INVALID_STATE',
          userMessage: '当前阶段不支持自由提问提交，请先完成确认卡操作或切换模式。',
          retryable: false,
        },
      };
    }

    return {
      ok: true,
      session: {
        ...session,
        lastUserInput: trimmed,
      },
      action: {
        type: 'submit_user_turn',
        input: trimmed,
      },
    };
  },

  triggerEscapeDraft(session: W1SessionState, input?: string): W1PrepareResult {
    if (
      session.stage === 'select_mode' ||
      session.stage === 'skeleton_card' ||
      session.stage === 'action_card' ||
      session.stage === 'committed'
    ) {
      return {
        ok: false,
        session,
        error: {
          code: 'INVALID_STATE',
          userMessage: '当前不在问答阶段，无需再次触发先出草案。',
          retryable: false,
        },
      };
    }

    return {
      ok: true,
      session: input === undefined ? session : { ...session, lastUserInput: input.trim() },
      action: {
        type: 'escape_to_draft',
        input: input?.trim(),
      },
    };
  },

  selectDumpItem(
    session: W1SessionState,
    item: string,
    targetMode: W1TargetMode = session.suggestedTargetMode ?? 'single_task',
  ): W1SessionState {
    const trimmedItem = item.trim();
    if (trimmedItem.length === 0) {
      throw new Error('选定事项不能为空');
    }

    const nextStage = targetStageForMode(targetMode);
    const selectionSummary = `我决定今天先处理这一件事：${trimmedItem}`;
    const alreadyRecorded =
      session.messages[session.messages.length - 1]?.content === selectionSummary;

    return {
      ...session,
      mode: targetMode,
      stage: nextStage,
      qaRound: 0,
      pickedItem: trimmedItem,
      suggestedTargetMode: targetMode,
      currentQuestion: null,
      currentEmpathyLine: '',
      lastUserInput: '',
      messages: alreadyRecorded
        ? session.messages
        : [
            ...session.messages,
            {
              role: 'user',
              stage: session.stage,
              content: selectionSummary,
            },
          ],
    };
  },

  switchDumpTargetMode(
    session: W1SessionState,
    targetMode: W1TargetMode,
  ): W1SessionState {
    if (session.stage === 'pick_one') {
      if (session.pickedItem) {
        return {
          ...session,
          mode: targetMode,
          suggestedTargetMode: targetMode,
          stage: targetStageForMode(targetMode),
          qaRound: 0,
          currentQuestion: null,
          currentEmpathyLine: '',
        };
      }
      return {
        ...session,
        suggestedTargetMode: targetMode,
      };
    }

    if (session.stage === 'goal_stage_qa' || session.stage === 'task_quick_qa') {
      return W1Engine.switchModeWithContext(session, targetMode);
    }

    return {
      ...session,
      suggestedTargetMode: targetMode,
    };
  },

  switchModeWithContext(session: W1SessionState, targetMode: W1TargetMode): W1SessionState {
    if (
      session.mode === targetMode ||
      (session.stage !== 'goal_stage_qa' && session.stage !== 'task_quick_qa' && session.stage !== 'skeleton_card')
    ) {
      return session;
    }

    return {
      ...session,
      mode: targetMode,
      suggestedTargetMode: targetMode,
      stage: targetStageForMode(targetMode),
      qaRound: 0,
      adjustmentCount: 0,
      currentQuestion: null,
      currentEmpathyLine: '',
      skeletonDraft: null,
      actionDraft: null,
      adjustmentFeedback: '',
    };
  },

  confirmSkeleton(
    session: W1SessionState,
    editedSkeleton: SkeletonCardPayload,
    selectedStageTempId?: string,
  ): W1SessionState {
    if (editedSkeleton.stages.length === 0) {
      throw new Error('请至少保留 1 个阶段再继续。');
    }

    const normalizedStages = editedSkeleton.stages.map((stage) => ({
      ...stage,
      title: stage.title.trim(),
      done_signal: stage.done_signal.trim(),
    }));
    const selectedId = resolveSelectedStageId(normalizedStages, selectedStageTempId);
    const updatedDraft = buildSkeletonDraft(
      {
        goal_title: editedSkeleton.goal_title.trim(),
        stages: normalizedStages,
      },
      selectedId,
    );

    const selectedStage = updatedDraft.stages.find(
      (stage) => stage.temp_id === selectedId,
    );

    return {
      ...session,
      mode: 'long_term_goal',
      stage: 'action_detail_qa',
      qaRound: 0,
      currentQuestion: null,
      currentEmpathyLine: '',
      skeletonDraft: updatedDraft,
      lastUserInput: '',
      messages: [
        ...session.messages,
        {
          role: 'user',
          stage: 'skeleton_card',
          content: `已确认阶段骨架「${updatedDraft.goal_title}」，当前主攻阶段：${selectedStage?.title ?? selectedId}。`,
        },
      ],
    };
  },

  requestSkeletonAdjustment(
    session: W1SessionState,
    feedback?: string,
  ): W1SessionState {
    const trimmedFeedback = feedback?.trim() ?? '';
    return {
      ...session,
      mode: 'long_term_goal',
      stage: 'goal_stage_qa',
      qaRound: 0,
      adjustmentCount: session.adjustmentCount + 1,
      currentQuestion: null,
      currentEmpathyLine: '',
      adjustmentFeedback: trimmedFeedback,
      lastUserInput: trimmedFeedback,
    };
  },

  markCommitted(session: W1SessionState): W1SessionState {
    return {
      ...session,
      stage: 'committed',
    };
  },
} as const;

interface ResolvedTurnPlan {
  workingSession: W1SessionState;
  modeForPrompt: W1Mode;
  promptStage: W1PromptStage;
  forceDraft: boolean;
  userInputForPrompt?: string;
  validationOptions: FrameValidationOptions;
}

function buildHistoryForPrompt(messages: readonly W1ChatTurn[]): W1PromptHistoryItem[] {
  return messages.map((item) => ({
    role: item.role,
    content: item.content,
  }));
}

function resolveTurnPlan(
  session: W1SessionState,
  action: W1TurnAction,
): { ok: true; plan: ResolvedTurnPlan } | { ok: false; error: W1TurnError } {
  if (action.type === 'submit_user_turn') {
    const trimmed = action.input.trim();
    if (trimmed.length === 0) {
      return {
        ok: false,
        error: {
          code: 'EMPTY_INPUT',
          userMessage: '可以先写一两句当下的想法，再开始梳理。',
          retryable: true,
        },
      };
    }
  }

  if (action.type === 'start_action_detail' && session.stage !== 'action_detail_qa') {
    return {
      ok: false,
      error: {
        code: 'INVALID_STATE',
        userMessage: '仅在确认阶段骨架后的行动问答阶段才能调用 start_action_detail。',
        retryable: false,
      },
    };
  }

  if (action.type === 'resume_in_mode' && session.stage !== 'goal_stage_qa' && session.stage !== 'task_quick_qa') {
    return {
      ok: false,
      error: { code: 'INVALID_STATE', userMessage: '请先选择要继续梳理的模式。', retryable: false },
    };
  }

  if (
    action.type === 'adjust_skeleton' &&
    session.stage !== 'skeleton_card' &&
    session.stage !== 'goal_stage_qa'
  ) {
    return {
      ok: false,
      error: {
        code: 'INVALID_STATE',
        userMessage: '仅在阶段骨架阶段或阶段前问答阶段才能调用 adjust_skeleton。',
        retryable: false,
      },
    };
  }

  let workingSession = session;
  let userInputForPrompt: string | undefined;

  if (action.type === 'submit_user_turn') {
    userInputForPrompt = action.input.trim();
    if (workingSession.stage === 'pick_one') {
      workingSession = W1Engine.selectDumpItem(
        workingSession,
        userInputForPrompt,
        workingSession.suggestedTargetMode ?? 'single_task',
      );
      userInputForPrompt = undefined;
    }
  } else if (action.type === 'escape_to_draft') {
    const candidate = (action.input ?? workingSession.lastUserInput).trim();
    if (!candidate && !hasSubmittedContext(workingSession)) {
      return {
        ok: false,
        error: {
          code: 'EMPTY_INPUT',
          userMessage: '可以先写一两句当下的想法，再开始梳理。',
          retryable: true,
        },
      };
    }
    userInputForPrompt = candidate.length > 0 ? candidate : undefined;
  } else if (action.type === 'adjust_skeleton') {
    if (workingSession.stage === 'skeleton_card') {
      workingSession = W1Engine.requestSkeletonAdjustment(
        workingSession,
        action.feedback,
      );
    }
    const fb = action.feedback?.trim() || workingSession.adjustmentFeedback.trim();
    userInputForPrompt = fb.length > 0 ? fb : '请根据我的反馈调整阶段骨架。';
  }

  switch (workingSession.stage) {
    case 'dump_calm':
    case 'pick_one': {
      if (action.type === 'escape_to_draft') {
        if (workingSession.suggestedTargetMode === 'long_term_goal') {
          return {
            ok: true,
            plan: {
              workingSession,
              modeForPrompt: 'long_term_goal',
              promptStage: 'skeleton_draft',
              forceDraft: true,
              userInputForPrompt,
              validationOptions: {
                mode: 'long_term_goal',
                expectedFrameTypes: ['skeleton_card'],
              },
            },
          };
        }

        return {
          ok: true,
          plan: {
            workingSession,
            modeForPrompt: 'single_task',
            promptStage: 'action_draft',
            forceDraft: true,
            userInputForPrompt,
            validationOptions: {
              mode: 'single_task',
              expectedFrameTypes: ['action_card'],
              minTasks: SINGLE_TASK_ACTION_TASK_COUNT,
              maxTasks: SINGLE_TASK_ACTION_TASK_COUNT,
            },
          },
        };
      }

      const promptStage: W1PromptStage =
        workingSession.qaRound >= 1 ? 'pick_one' : 'dump_calm';
      return {
        ok: true,
        plan: {
          workingSession,
          modeForPrompt: 'brain_dump',
          promptStage,
          forceDraft: false,
          userInputForPrompt,
          validationOptions: {
            mode: 'brain_dump',
            expectedFrameTypes: ['question'],
            requirePickOneOptions: promptStage === 'pick_one',
          },
        },
      };
    }

    case 'goal_stage_qa': {
      const isEscape = action.type === 'escape_to_draft';
      const capReached = workingSession.qaRound >= GOAL_STAGE_QA_MAX_ROUNDS;
      const isAdjustment = workingSession.adjustmentCount > 0;

      if (isEscape || capReached) {
        return {
          ok: true,
          plan: {
            workingSession,
            modeForPrompt: 'long_term_goal',
            promptStage: 'skeleton_draft',
            forceDraft: isEscape,
            userInputForPrompt,
            validationOptions: {
              mode: 'long_term_goal',
              expectedFrameTypes: ['skeleton_card'],
            },
          },
        };
      }

      const promptStage: W1PromptStage = isAdjustment
        ? 'skeleton_adjustment'
        : 'goal_stage_qa';
      return {
        ok: true,
        plan: {
          workingSession,
          modeForPrompt: 'long_term_goal',
          promptStage,
          forceDraft: false,
          userInputForPrompt,
          validationOptions: {
            mode: 'long_term_goal',
            expectedFrameTypes: ['question', 'skeleton_card'],
          },
        },
      };
    }

    case 'action_detail_qa': {
      const isEscape = action.type === 'escape_to_draft';
      const capReached = workingSession.qaRound >= ACTION_DETAIL_QA_MAX_ROUNDS;
      const expectedTargetStageId = workingSession.skeletonDraft?.selected_stage_temp_id;

      if (isEscape || capReached) {
        return {
          ok: true,
          plan: {
            workingSession,
            modeForPrompt: 'long_term_goal',
            promptStage: 'action_draft',
            forceDraft: isEscape,
            userInputForPrompt,
            validationOptions: {
              mode: 'long_term_goal',
              expectedFrameTypes: ['action_card'],
              expectedTargetStageId,
            },
          },
        };
      }

      return {
        ok: true,
        plan: {
          workingSession,
          modeForPrompt: 'long_term_goal',
          promptStage: 'action_detail_qa',
          forceDraft: false,
          userInputForPrompt,
          validationOptions: {
            mode: 'long_term_goal',
            expectedFrameTypes: ['question', 'action_card'],
            expectedTargetStageId,
          },
        },
      };
    }

    case 'task_quick_qa': {
      const isEscape = action.type === 'escape_to_draft';
      const capReached = workingSession.qaRound >= TASK_QUICK_QA_MAX_ROUNDS;

      if (isEscape || capReached) {
        return {
          ok: true,
          plan: {
            workingSession,
            modeForPrompt: 'single_task',
            promptStage: 'action_draft',
            forceDraft: isEscape,
            userInputForPrompt,
            validationOptions: {
              mode: 'single_task',
              expectedFrameTypes: ['action_card'],
              minTasks: SINGLE_TASK_ACTION_TASK_COUNT,
              maxTasks: SINGLE_TASK_ACTION_TASK_COUNT,
            },
          },
        };
      }

      return {
        ok: true,
        plan: {
          workingSession,
          modeForPrompt: 'single_task',
          promptStage: 'task_quick_qa',
          forceDraft: false,
          userInputForPrompt,
          validationOptions: {
            mode: 'single_task',
            expectedFrameTypes: ['question', 'action_card'],
            minTasks: SINGLE_TASK_ACTION_TASK_COUNT,
            maxTasks: SINGLE_TASK_ACTION_TASK_COUNT,
          },
        },
      };
    }

    default:
      return {
        ok: false,
        error: {
          code: 'INVALID_STATE',
          userMessage: '当前处于确认卡或完成态，请先完成确认卡操作再继续对话。',
          retryable: false,
        },
      };
  }
}

function summarizeAssistantFrame(frame: W1OutputFrame): string {
  if (frame.frame_type === 'question') {
    return frame.empathy_line.trim().length > 0
      ? `${frame.empathy_line.trim()} ${frame.question.text.trim()}`
      : frame.question.text.trim();
  }
  if (frame.frame_type === 'skeleton_card') {
    const titles = frame.skeleton_card.stages.map((s) => s.title).join(' -> ');
    return `已生成阶段骨架「${frame.skeleton_card.goal_title}」：${titles}`;
  }
  const taskTitles = frame.action_card.tasks.map((t) => t.title).join('、');
  return `已生成行动确认卡：${taskTitles}`;
}

function toTurnError(err: unknown): W1TurnError {
  if (err instanceof DeepSeekClientError) {
    return {
      code: err.code,
      userMessage: err.userMessage,
      status: err.status,
      retryable: err.retryable,
      cause: err,
    };
  }

  return {
    code: 'NETWORK_ERROR',
    userMessage:
      err instanceof Error
        ? `本次 AI 梳理未能完成：${err.message}`
        : '本次 AI 梳理未能完成，你的输入已保留，请稍后重试。',
    retryable: true,
    cause: err,
  };
}

/**
 * 执行一轮 W1 状态机异步调用（前置拦截 → Prompt 构建 → DeepSeek json_object → 校验与最多 1 次修复重试 → 不可变状态推进）。
 * 绝不读写本地数据库；异常/取消时完整保留原 session 与用户输入。
 */
export async function runW1Turn(
  deps: DeepSeekClientDeps,
  session: W1SessionState,
  action: W1TurnAction,
  signal?: AbortSignal,
): Promise<W1StepResult> {
  const resolved = resolveTurnPlan(session, action);
  const preservedInput =
    action.type === 'submit_user_turn'
      ? action.input
      : action.type === 'escape_to_draft' && action.input !== undefined
        ? action.input
        : action.type === 'adjust_skeleton' && action.feedback !== undefined
          ? action.feedback
          : session.lastUserInput;

  if (!resolved.ok) {
    return {
      ok: false,
      nextSession: {
        ...session,
        lastUserInput: preservedInput,
      },
      error: resolved.error,
    };
  }

  const { plan } = resolved;
  const { workingSession } = plan;

  const promptMessages = buildW1PromptMessages({
    mode: plan.modeForPrompt,
    promptStage: plan.promptStage,
    qaRound: workingSession.qaRound,
    forceDraft: plan.forceDraft,
    resumeInMode: action.type === 'resume_in_mode',
    history: buildHistoryForPrompt(workingSession.messages),
    userInput: plan.userInputForPrompt,
    dumpContext: workingSession.dumpContext,
    pickedItem: workingSession.pickedItem,
    skeletonContext: workingSession.skeletonDraft
      ? {
          goal_title: workingSession.skeletonDraft.goal_title,
          stages: workingSession.skeletonDraft.stages,
          selected_stage_temp_id: workingSession.skeletonDraft.selected_stage_temp_id,
        }
      : null,
    adjustmentFeedback: workingSession.adjustmentFeedback,
  });

  try {
    const response = await callDeepSeekFrame(
      deps,
      {
        messages: promptMessages,
        validationOptions: {
          ...plan.validationOptions,
          knownQuestionContext: plan.modeForPrompt === 'brain_dump' ? undefined : [
            ...workingSession.messages.filter((message) => message.role === 'user').map((message) => message.content),
            workingSession.dumpContext,
            workingSession.pickedItem ?? '',
            plan.userInputForPrompt ?? '',
          ],
        },
      },
      signal,
    );

    const frame = response.frame as W1OutputFrame;
    const nextMessages: W1ChatTurn[] = [...workingSession.messages];
    if (plan.userInputForPrompt && plan.userInputForPrompt.trim().length > 0) {
      nextMessages.push({
        role: 'user',
        stage: workingSession.stage,
        content: plan.userInputForPrompt.trim(),
      });
    }
    nextMessages.push({
      role: 'assistant',
      stage: workingSession.stage,
      content: summarizeAssistantFrame(frame),
    });

    const nextDumpContext =
      workingSession.stage === 'dump_calm' && plan.userInputForPrompt
        ? appendDumpContext(workingSession.dumpContext, plan.userInputForPrompt)
        : workingSession.dumpContext;

    if (frame.frame_type === 'question') {
      const nextRound = workingSession.qaRound + 1;
      const isDumpStage = workingSession.stage === 'dump_calm';
      const isPickOne = isDumpStage && (nextRound >= DUMP_CALM_MAX_ROUNDS || isPickOneQuestion(frame.question));
      const nextStage: W1Stage =
        isPickOne ? 'pick_one' : workingSession.stage;

      return {
        ok: true,
        nextSession: {
          ...workingSession,
          stage: nextStage,
          qaRound: nextRound,
          messages: nextMessages,
          dumpContext: nextDumpContext,
          dumpItems: isPickOne ? [...frame.question.quick_options] : workingSession.dumpItems,
          suggestedTargetMode: isDumpStage
            ? (workingSession.suggestedTargetMode ?? 'single_task')
            : workingSession.suggestedTargetMode,
          currentQuestion: frame.question,
          currentEmpathyLine: frame.empathy_line,
          lastUserInput: '',
          adjustmentFeedback: '',
        },
        frame,
        repaired: response.repaired,
        attempts: response.attempts,
      };
    }

    if (frame.frame_type === 'skeleton_card') {
      const draft = buildSkeletonDraft(frame.skeleton_card);
      const normalizedFrame: W1OutputFrame = {
        ...frame,
        skeleton_card: {
          goal_title: draft.goal_title,
          stages: draft.stages,
        },
      };
      return {
        ok: true,
        nextSession: {
          ...workingSession,
          mode: 'long_term_goal',
          stage: 'skeleton_card',
          qaRound: 0,
          messages: nextMessages,
          dumpContext: nextDumpContext,
          currentQuestion: null,
          currentEmpathyLine: '',
          skeletonDraft: draft,
          lastUserInput: '',
          adjustmentFeedback: '',
        },
        frame: normalizedFrame,
        repaired: response.repaired,
        attempts: response.attempts,
      };
    }

    const nextMode: W1Mode =
      workingSession.stage === 'dump_calm' || workingSession.stage === 'pick_one'
        ? 'single_task'
        : (workingSession.mode ?? 'single_task');

    return {
      ok: true,
      nextSession: {
        ...workingSession,
        mode: nextMode,
        stage: 'action_card',
        qaRound: 0,
        messages: nextMessages,
        dumpContext: nextDumpContext,
        currentQuestion: null,
        currentEmpathyLine: '',
        actionDraft: frame.action_card,
        lastUserInput: '',
        adjustmentFeedback: '',
      },
      frame,
      repaired: response.repaired,
      attempts: response.attempts,
    };
  } catch (err) {
    return {
      ok: false,
      nextSession: {
        ...session,
        lastUserInput: preservedInput,
      },
      error: toTurnError(err),
    };
  }
}
