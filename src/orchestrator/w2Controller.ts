import type { StoreApi } from 'zustand/vanilla';
import { EntityNotFoundOrClearedError, type GoalTree, type StorageAdapter, type TaskNode } from '../adapters';
import type { Goal, MicroStep, Task } from '../domain';
import {
  ACTION_MAX_MICRO_STEPS,
  SPLIT_STEP_MAX_COUNT,
  W2Engine,
  runW2Turn,
  type ActionCardPayload,
  type DeepSeekClientDeps,
  type SplitCardPayload,
  type W1TurnError,
  type W2BlockerKind,
  type W2Context,
  type W2SessionState,
} from '../workflows';
import { collectActionDraftVerbHints, type ActionDraft } from './confirmationGateway';
import { createActiveTimer } from './timerService';
import type { FocusStoreState } from './useFocusStore';
import {
  commitLocalExpansionThroughGateway,
  commitSplitThroughGateway,
  replaceActionDraftStep,
  validateSplitDraft,
  type ExpansionTarget,
} from './w2ConfirmationGateway';

export interface W2StoreState {
  w2Session: W2SessionState | null;
  w2Error: W1TurnError | null;
  w2Busy: boolean;
  startW2Split(stepId: string): Promise<void>;
  startW2DraftSplit(taskTempId: string, stepIndex: number): Promise<void>;
  startW2Expansion(targetType: 'task' | 'stage', id: string): Promise<void>;
  answerW2Blocker(choice: W2BlockerKind, detail?: string): Promise<void>;
  answerW2Expansion(answer?: string): Promise<void>;
  retryW2(): Promise<void>;
  closeW2(): void;
  confirmW2(card: SplitCardPayload | ActionCardPayload, syncSummary: boolean): Promise<boolean>;
}

type W2Origin =
  | { type: 'stored'; step: MicroStep; task: Task; goal: Goal | null }
  | { type: 'draft'; draft: ActionDraft; taskTempId: string; stepIndex: number }
  | { type: 'expansion'; target: ExpansionTarget };

interface W2ControllerDeps {
  get: StoreApi<FocusStoreState>['getState'];
  set: StoreApi<FocusStoreState>['setState'];
  storage: StorageAdapter;
  clientDeps: DeepSeekClientDeps;
  now: () => Date;
  createId: () => string;
  refreshBusinessState: () => Promise<unknown>;
  prepareTimer: (stepId: string) => Promise<boolean>;
  syncMissingEntity: (error: unknown) => Promise<void>;
  findStepNode: (tree: GoalTree, stepId: string) => { step: MicroStep; taskNode: TaskNode } | null;
  findTaskNode: (tree: GoalTree, taskId: string) => TaskNode | null;
}

export function createW2Controller(deps: W2ControllerDeps): W2StoreState & { cancelW2Request(): void } {
  const { get, set, storage } = deps;
  let origin: W2Origin | null = null;
  let request: AbortController | null = null;
  let opening = 0;
  let saving = false;

  function resetW2() {
    opening += 1;
    request?.abort();
    request = null;
    origin = null;
    const isDisclosure = get().w2Error?.code === 'DISCLOSURE_REQUIRED';
    set({
      w2Session: null,
      w2Busy: false,
      w2Error: null,
      ...(isDisclosure ? { isDisclosureModalOpen: false } : {}),
    });
  }

  function showError(userMessage: string, retryable = false) {
    set({ w2Error: { code: 'INVALID_STATE', userMessage, retryable } });
  }

  async function verifyOrigin() {
    const source = origin;
    if (!source) {
      return;
    }
    if (source.type === 'draft') {
      if (get().actionDraft !== source.draft) {
        throw new Error('行动卡已经更新，可以返回行动卡后重新拆解。');
      }
      return;
    }

    const tree = await storage.getGoalTree();
    if (source.type === 'stored') {
      const current = deps.findStepNode(tree, source.step.id);
      if (!current) {
        throw new EntityNotFoundOrClearedError('步骤', source.step.id);
      }
      if (current.step.title !== source.step.title || current.step.status === 'completed' || current.step.status === 'running') {
        throw new Error('原步骤已有改动，可以打开最新步骤再拆细。');
      }
      return;
    }

    const target = source.target;
    if (target.type === 'task') {
      const current = deps.findTaskNode(tree, target.task.id);
      if (!current) {
        throw new EntityNotFoundOrClearedError('任务', target.task.id);
      }
      if (current.task.title !== target.task.title || current.task.status === 'completed' || current.microSteps.length > 0) {
        throw new Error('这个任务已有改动，可以在清单中查看。');
      }
    } else {
      const current = tree.goals.flatMap(({ stages }) => stages).find(({ stage }) => stage.id === target.stage.id);
      if (!current) {
        throw new EntityNotFoundOrClearedError('阶段', target.stage.id);
      }
      if (current.stage.title !== target.stage.title || current.stage.status !== 'unexpanded' || current.tasks.length > 0) {
        throw new Error('这个阶段已有改动，可以在清单中查看。');
      }
    }
  }

  async function send(next: W2SessionState, checkOrigin = true) {
    const controller = new AbortController();
    request = controller;
    set({ w2Session: next, w2Busy: true, w2Error: null });
    if (checkOrigin) {
      try {
        await verifyOrigin();
      } catch (error) {
        if (request === controller) {
          request = null;
          if (error instanceof EntityNotFoundOrClearedError) {
            resetW2();
            await deps.syncMissingEntity(error);
          } else {
            set({ w2Busy: false });
            showError(error instanceof Error ? error.message : '暂时读不到这条记录，可以稍后重试。');
          }
        }
        return;
      }
    }
    if (request !== controller) {
      return;
    }
    const result = await runW2Turn(deps.clientDeps, next, controller.signal);
    if (request !== controller) {
      return;
    }
    request = null;
    set({
      w2Session: result.nextSession,
      w2Busy: false,
      w2Error: result.ok ? null : result.error,
      ...(!result.ok && result.error.code === 'DISCLOSURE_REQUIRED' ? { isDisclosureModalOpen: true } : {}),
    });
  }

  async function begin(prepare: () => Promise<{ source: W2Origin; context: W2Context } | null>) {
    const state = get();
    if (saving || state.w2Session || state.w2Busy || state.w1Loading || state.isCommittingDraft) {
      return;
    }
    const token = ++opening;
    set({ w2Busy: true, w2Error: null, lastError: null });
    try {
      const prepared = await prepare();
      if (token !== opening) {
        return;
      }
      if (!prepared) {
        set({ w2Busy: false });
        return;
      }
      origin = prepared.source;
      const next = W2Engine.start(prepared.context);
      if (next.stage === 'diagnosing_blocker') {
        set({ w2Session: next, w2Busy: false });
      } else {
        await send(next, false);
      }
    } catch (error) {
      if (token !== opening) {
        return;
      }
      set({ w2Busy: false });
      if (error instanceof EntityNotFoundOrClearedError) {
        await deps.syncMissingEntity(error);
      } else {
        set({ lastError: error instanceof Error ? error.message : '暂时打不开这一步，请稍后重试。' });
      }
    }
  }

  return {
    w2Session: null,
    w2Error: null,
    w2Busy: false,

    startW2Split(stepId) {
      return begin(async () => {
        let tree = await storage.getGoalTree();
        let found = deps.findStepNode(tree, stepId);
        if (found?.step.status === 'running') {
          if (!await deps.prepareTimer(stepId)) {
            throw new Error('这一步正在另一个页面计时，可以先回到那个页面暂停。');
          }
          tree = await storage.getGoalTree();
          found = deps.findStepNode(tree, stepId);
        }
        if (!found) {
          throw new EntityNotFoundOrClearedError('步骤', stepId);
        }
        if (found.step.status === 'completed' || found.step.status === 'running') {
          throw new Error('请先回到这一步的待办或暂停状态，再试着拆细。');
        }
        const { step, taskNode } = found;
        const { task, microSteps } = taskNode;
        const goal = tree.goals.find((node) => node.goal.id === task.goal_id)?.goal ?? null;
        return {
          source: { type: 'stored', step, task, goal },
          context: {
            type: 'split_step',
            sourceStep: { id: step.id, title: step.title, est_minutes: step.est_minutes, stuck_count: step.stuck_count },
            taskTitle: task.title,
            goalTitle: goal?.title ?? null,
            backgroundSummary: goal?.background_summary ?? task.background_summary,
            siblingSteps: microSteps.filter((item) => item.id !== stepId).map(({ title, status }) => ({ title, status })),
          },
        };
      });
    },

    startW2DraftSplit(taskTempId, stepIndex) {
      return begin(async () => {
        const { actionDraft, w1Session } = get();
        const task = actionDraft?.tasks.find((item) => item.temp_id === taskTempId);
        const step = task?.micro_steps[stepIndex];
        if (!actionDraft || !task?.is_primary || !step) {
          return null;
        }
        if (!task.title.trim() || !step.title.trim()) {
          set({ draftValidationError: '可以先给任务和这一步写一个标题。' });
          return null;
        }
        if (task.micro_steps.length >= ACTION_MAX_MICRO_STEPS) {
          set({ draftValidationError: `行动卡最多保留 ${ACTION_MAX_MICRO_STEPS} 步。可以先删掉一条暂时用不到的步骤，再拆细这一步。` });
          return null;
        }
        return {
          source: { type: 'draft', draft: actionDraft, taskTempId, stepIndex },
          context: {
            type: 'split_step',
            sourceStep: { ...step, id: `${taskTempId}:${stepIndex}`, stuck_count: step.stuck_count ?? 0 },
            taskTitle: task.title,
            goalTitle: w1Session.skeletonDraft?.goal_title ?? null,
            backgroundSummary: actionDraft.initial_background_summary,
            siblingSteps: task.micro_steps.filter((_, index) => stepIndex !== index).map(({ title }) => ({ title, status: 'todo' })),
            maxReplacementSteps: task.micro_steps.length === ACTION_MAX_MICRO_STEPS - 1 ? 2 : 3,
          },
        };
      });
    },

    startW2Expansion(targetType, id) {
      return begin(async () => {
        const tree = await storage.getGoalTree();
        if (targetType === 'task') {
          const node = deps.findTaskNode(tree, id);
          if (!node) {
            throw new EntityNotFoundOrClearedError('任务', id);
          }
          if (node.task.status === 'completed' || node.microSteps.length > 0) {
            throw new Error('这项任务已经有步骤或已完成，可以直接在清单里继续。');
          }
          const { task } = node;
          const goalNode = tree.goals.find(({ goal }) => goal.id === task.goal_id);
          const siblings = task.stage_id !== null
            ? goalNode?.stages.find(({ stage }) => stage.id === task.stage_id)?.tasks ?? []
            : goalNode?.directTasks ?? tree.looseTasks;
          return {
            source: { type: 'expansion', target: { type: 'task', task } },
            context: {
              type: 'expand_node',
              targetType,
              targetId: id,
              title: task.title,
              goalTitle: goalNode?.goal.title ?? null,
              backgroundSummary: goalNode?.goal.background_summary ?? task.background_summary,
              siblingProgress: siblings.filter((item) => item.task.id !== id).map(({ task: { title, status } }) => ({ title, status })),
            },
          };
        }
        const goalNode = tree.goals.find(({ stages }) => stages.some(({ stage }) => stage.id === id));
        const target = goalNode?.stages.find(({ stage }) => stage.id === id);
        if (!goalNode || !target) {
          throw new EntityNotFoundOrClearedError('阶段', id);
        }
        if (target.stage.status !== 'unexpanded' || target.tasks.length > 0) {
          throw new Error('这个阶段已经展开，可以直接在清单里继续。');
        }
        return {
          source: { type: 'expansion', target: { type: 'stage', stage: target.stage } },
          context: {
            type: 'expand_node',
            targetType,
            targetId: id,
            title: target.stage.title,
            doneSignal: target.stage.done_signal,
            goalTitle: goalNode.goal.title,
            backgroundSummary: goalNode.goal.background_summary,
            siblingProgress: goalNode.stages.filter(({ stage }) => stage.id !== id).map(({ stage, tasks }) => ({
              title: stage.title,
              status: stage.status,
              completedTasks: tasks.filter(({ task }) => task.status === 'completed').map(({ task }) => task.title),
            })),
          },
        };
      });
    },

    async answerW2Blocker(choice, detail) {
      const { w2Session, w2Busy } = get();
      if (w2Busy || w2Session?.stage !== 'diagnosing_blocker') {
        return;
      }
      const next = W2Engine.provideBlocker(w2Session, choice, detail);
      if (next.stage !== 'generating') {
        showError('可以先选一个最接近的卡点，或补充一句原因。');
        return;
      }
      await send(next);
    },

    async answerW2Expansion(answer) {
      const { w2Session, w2Busy } = get();
      if (!w2Busy && w2Session?.stage === 'clarifying_expansion') {
        const next = W2Engine.answerExpansion(w2Session, answer);
        if (next.stage === 'generating') {
          await send(next);
        }
      }
    },

    async retryW2() {
      const { w2Session, w2Busy } = get();
      if (!w2Busy && w2Session?.stage === 'generating') {
        await send(w2Session);
      }
    },

    closeW2() {
      if (!saving) {
        resetW2();
      }
    },

    cancelW2Request() {
      if (request) {
        request.abort();
        request = null;
        set({ w2Busy: false, w2Error: { code: 'ABORTED', userMessage: '已暂停这次 AI 请求，可以随时重试。', retryable: true } });
      }
    },

    async confirmW2(card, syncSummary) {
      const { w2Session, w2Busy } = get();
      const source = origin;
      if (!w2Session || w2Busy || !source) {
        return false;
      }

      saving = true;
      set({ w2Busy: true, w2Error: null });
      let focusReplacement: MicroStep | null = null;
      try {
        if (w2Session.stage === 'split_confirm_card' && w2Session.context.type === 'split_step' && 'replacement_steps' in card) {
          const context = w2Session.context;
          validateSplitDraft(card, context.sourceStep.id, context.maxReplacementSteps ?? SPLIT_STEP_MAX_COUNT);
          const summary = syncSummary && w2Session.backgroundPatch?.has_update
            ? w2Session.backgroundPatch.merged_summary
            : undefined;

          if (source.type === 'draft') {
            if (get().actionDraft !== source.draft) {
              throw new Error('行动卡已经更新。可以先返回行动卡，再重新拆细这一步。');
            }
            const draft = replaceActionDraftStep(source.draft, source.taskTempId, source.stepIndex, card.replacement_steps, summary);
            set({ actionDraft: draft, actionDraftVerbHints: collectActionDraftVerbHints(draft), draftValidationError: null });
            resetW2();
            return true;
          }
          if (source.type !== 'stored') {
            return false;
          }

          const result = await commitSplitThroughGateway(deps, source.step, card, summary === undefined ? null : {
            goalId: source.goal?.id,
            taskId: source.goal ? undefined : source.task.id,
            expectedSummary: context.backgroundSummary,
            mergedSummary: summary,
          });
          if (get().activeView === 'timer' && get().activeTimer?.stepId === source.step.id) {
            focusReplacement = result.insertedSteps[0];
          }
        } else if (w2Session.stage === 'expansion_confirm_card' && source.type === 'expansion' && 'tasks' in card) {
          await commitLocalExpansionThroughGateway(deps, source.target, card);
        } else {
          return false;
        }

        resetW2();
        try {
          await deps.refreshBusinessState();
          const state = get();
          if (focusReplacement && state.activeView === 'timer' && !state.activeTimer &&
            deps.findStepNode(state.goalTree, focusReplacement.id)?.step.status === 'todo') {
            const nowMs = deps.now().getTime();
            set({ activeTimer: { ...createActiveTimer(focusReplacement, nowMs), status: 'paused' }, timerNowMs: nowMs });
          }
        } catch {
          set({ lastError: '已保存这次拆解。清单暂时没有刷新，可以稍后重新打开。' });
        }
        return true;
      } catch (error) {
        if (error instanceof EntityNotFoundOrClearedError) {
          resetW2();
          await deps.syncMissingEntity(error);
        } else {
          showError(error instanceof Error ? error.message : '暂时保存不了这份草案，可以稍后重试。');
        }
        return false;
      } finally {
        saving = false;
        set({ w2Busy: false });
      }
    },
  };
}
