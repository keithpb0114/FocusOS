import {
  callDeepSeekFrame,
  DeepSeekClientError,
  type DeepSeekClientDeps,
} from '../llm/deepseekClient';
import { buildW2ExpansionPromptMessages, buildW2SplitPromptMessages } from '../prompts/w2Prompts';
import type { ActionCardPayload, BackgroundPatch, QuestionPayload, SplitCardPayload } from '../schemas/frames';
import type { FrameValidationOptions } from '../validators/frameValidator';
import type { W1TurnError } from '../w1/w1StateMachine';

export const W2_BLOCKER_QUESTION = '这一步还是不好下手，现在最卡你的是哪一种？';

export const W2_BLOCKER_OPTIONS = [
  { kind: 'missing_material', label: '缺资料或工具，不知道去哪找' },
  { kind: 'unclear_standard', label: '不清楚做到什么标准才算完' },
  { kind: 'emotional_resistance', label: '心里抗拒、怕做不好，不想面对' },
  { kind: 'other', label: '其他原因' },
] as const;

export type W2BlockerKind = typeof W2_BLOCKER_OPTIONS[number]['kind'];

export interface W2Blocker {
  kind: W2BlockerKind;
  details: string;
}

export interface W2SplitContext {
  type: 'split_step';
  sourceStep: { id: string; title: string; est_minutes: number; stuck_count: number };
  taskTitle: string;
  goalTitle: string | null;
  backgroundSummary: string;
  siblingSteps: readonly { title: string; status: string }[];
  maxReplacementSteps?: 2 | 3;
}

export interface W2ExpansionContext {
  type: 'expand_node';
  targetType: 'task' | 'stage';
  targetId: string;
  title: string;
  goalTitle: string | null;
  backgroundSummary: string;
  siblingProgress: readonly { title: string; status: string; completedTasks?: readonly string[] }[];
  doneSignal?: string;
}

export type W2Context = W2SplitContext | W2ExpansionContext;

interface W2SessionContext<Context extends W2Context> {
  context: Context;
  blocker: W2Blocker | null;
  expansionAnswer: string | null;
}

export type W2SessionState =
  | (W2SessionContext<W2SplitContext> & { stage: 'diagnosing_blocker' })
  | (W2SessionContext<W2Context> & { stage: 'generating' })
  | (W2SessionContext<W2ExpansionContext> & {
      stage: 'clarifying_expansion';
      question: QuestionPayload;
      empathyLine: string;
    })
  | (W2SessionContext<W2SplitContext> & {
      stage: 'split_confirm_card';
      card: SplitCardPayload;
      backgroundPatch: BackgroundPatch | null;
    })
  | (W2SessionContext<W2ExpansionContext> & {
      stage: 'expansion_confirm_card';
      card: ActionCardPayload;
    });

export type W2StepResult =
  | { ok: true; nextSession: W2SessionState; repaired: boolean; attempts: number }
  | { ok: false; nextSession: W2SessionState; error: W1TurnError };

export const W2Engine = {
  start(context: W2Context): W2SessionState {
    if (context.type === 'split_step' && context.sourceStep.stuck_count >= 1) {
      return { stage: 'diagnosing_blocker', context, blocker: null, expansionAnswer: null };
    }
    return { stage: 'generating', context, blocker: null, expansionAnswer: null };
  },

  provideBlocker(session: W2SessionState, kind: W2BlockerKind, details = ''): W2SessionState {
    if (session.stage !== 'diagnosing_blocker') {
      return session;
    }
    return {
      stage: 'generating', context: session.context,
      blocker: { kind, details: details.trim() }, expansionAnswer: null,
    };
  },

  answerExpansion(session: W2SessionState, answer?: string): W2SessionState {
    if (session.stage !== 'clarifying_expansion' || (answer !== undefined && !answer.trim())) {
      return session;
    }
    return {
      stage: 'generating', context: session.context,
      blocker: null, expansionAnswer: answer?.trim() ?? '',
    };
  },
} as const;

export async function runW2Turn(
  deps: DeepSeekClientDeps,
  session: W2SessionState,
  signal?: AbortSignal,
): Promise<W2StepResult> {
  if (session.stage !== 'generating') {
    return {
      ok: false, nextSession: session,
      error: { code: 'INVALID_STATE', userMessage: '请先选定卡点或回答展开问题。', retryable: false },
    };
  }

  const { context, blocker, expansionAnswer } = session;
  const isSplit = context.type === 'split_step';
  const isStage = !isSplit && context.targetType === 'stage';
  const contextState = { blocker, expansionAnswer };
  const validationOptions: FrameValidationOptions = isSplit ? {
    expectedFrameTypes: ['split_card'],
    expectedSourceStepId: context.sourceStep.id,
    maxSplitSteps: context.maxReplacementSteps,
  } : {
    expectedFrameTypes: isStage && expansionAnswer === null ? ['action_card', 'question'] : ['action_card'],
    mode: isStage ? 'long_term_goal' : 'single_task',
    expectedTargetStageId: isStage ? context.targetId : null,
    knownQuestionContext: [context.backgroundSummary],
  };
  const messages = isSplit
    ? buildW2SplitPromptMessages(context, blocker)
    : buildW2ExpansionPromptMessages(context, expansionAnswer);

  try {
    const { frame, repaired, attempts } = await callDeepSeekFrame(deps, { messages, validationOptions }, signal);
    if (isSplit && frame.frame_type === 'split_card') {
      return {
        ok: true, repaired, attempts,
        nextSession: {
          ...contextState, stage: 'split_confirm_card', context, card: frame.split_card,
          backgroundPatch: blocker && frame.background_patch?.has_update ? frame.background_patch : null,
        },
      };
    }
    if (!isSplit && frame.frame_type === 'question') {
      return {
        ok: true, repaired, attempts,
        nextSession: {
          ...contextState, stage: 'clarifying_expansion', context,
          question: frame.question, empathyLine: frame.empathy_line,
        },
      };
    }
    if (!isSplit && frame.frame_type === 'action_card') {
      return {
        ok: true, repaired, attempts,
        nextSession: { ...contextState, stage: 'expansion_confirm_card', context, card: frame.action_card },
      };
    }
    return {
      ok: false, nextSession: session,
      error: { code: 'REPAIR_EXHAUSTED', userMessage: '这次没生成可用的草案，可以稍后重试。', retryable: true },
    };
  } catch (error) {
    return {
      ok: false, nextSession: session,
      error: error instanceof DeepSeekClientError ? {
        code: error.code, userMessage: error.userMessage, status: error.status,
        retryable: error.retryable, cause: error,
      } : {
        code: 'NETWORK_ERROR', userMessage: '这次没能完成拆解，之前的输入还在，可以稍后重试。',
        retryable: true, cause: error,
      },
    };
  }
}
