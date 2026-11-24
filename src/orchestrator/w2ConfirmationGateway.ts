import type { ReplaceMicroStepWithSplitPayload, StorageAdapter } from '../adapters';
import { toUtcIso, type MicroStep, type Stage, type Task } from '../domain';
import {
  ACTION_MAX_MICRO_STEPS,
  SPLIT_STEP_MIN_COUNT,
  type ActionCardPayload,
  type MicroStepDraft,
  type SplitCardPayload,
} from '../workflows';
import { createActionDraft, validateActionDraft, type ActionDraft } from './confirmationGateway';

interface W2CommitDeps {
  storage: StorageAdapter;
  now: () => Date;
  createId: () => string;
}

export type ExpansionTarget =
  | { type: 'stage'; stage: Stage }
  | { type: 'task'; task: Task };

export function validateSplitDraft(card: SplitCardPayload, sourceId: string, maxSteps: number): void {
  if (card.source_step_id !== sourceId) {
    throw new Error('要替换的步骤已变更，请从清单重新打开。');
  }
  if (card.replacement_steps.length < SPLIT_STEP_MIN_COUNT || card.replacement_steps.length > maxSteps) {
    throw new Error(`请保留 ${SPLIT_STEP_MIN_COUNT}–${maxSteps} 个替换步骤。`);
  }
  if (card.replacement_steps.some((step) => !step.title.trim() || !Number.isInteger(step.est_minutes) || step.est_minutes < 1)) {
    throw new Error('请给每个步骤填上标题和至少 1 分钟的预计时长。');
  }
}

export function replaceActionDraftStep(
  draft: ActionDraft,
  taskTempId: string,
  stepIndex: number,
  replacements: MicroStepDraft[],
  summary?: string,
): ActionDraft {
  const task = draft.tasks.find((entry) => entry.temp_id === taskTempId);
  const source = task?.micro_steps[stepIndex];
  if (!task || !source || task.micro_steps.length - 1 + replacements.length > ACTION_MAX_MICRO_STEPS) {
    throw new Error(`请保留 ${ACTION_MAX_MICRO_STEPS} 个以内的行动步骤，再试一次。`);
  }

  const inheritedCount = (source.stuck_count ?? 0) + 1;
  return {
    ...draft,
    initial_background_summary: summary ?? draft.initial_background_summary,
    tasks: draft.tasks.map((entry) => entry === task ? {
      ...entry,
      micro_steps: [
        ...entry.micro_steps.slice(0, stepIndex),
        ...replacements.map((step) => ({
          title: step.title.trim(),
          est_minutes: step.est_minutes,
          stuck_count: inheritedCount,
        })),
        ...entry.micro_steps.slice(stepIndex + 1),
      ],
    } : entry),
  };
}

function buildSteps(
  deps: W2CommitDeps,
  taskId: string,
  draft: readonly MicroStepDraft[],
  timestamp: string,
  stuckCount: number,
): MicroStep[] {
  return draft.map((step, index) => ({
    id: deps.createId(),
    task_id: taskId,
    title: step.title.trim(),
    est_minutes: step.est_minutes,
    status: 'todo',
    elapsed_seconds: 0,
    stuck_count: stuckCount,
    sort_order: index,
    completed_at: null,
    created_at: timestamp,
    updated_at: timestamp,
  }));
}

export function commitSplitThroughGateway(
  deps: W2CommitDeps,
  source: MicroStep,
  card: SplitCardPayload,
  backgroundPatch?: ReplaceMicroStepWithSplitPayload['backgroundPatch'],
) {
  return deps.storage.replaceMicroStepWithSplit({
    sourceStepId: source.id,
    expectedSourceTitle: source.title,
    replacementSteps: buildSteps(deps, source.task_id, card.replacement_steps, toUtcIso(deps.now()), source.stuck_count + 1),
    backgroundPatch,
  });
}

export function commitLocalExpansionThroughGateway(
  deps: W2CommitDeps,
  target: ExpansionTarget,
  card: ActionCardPayload,
) {
  const targetStageId = target.type === 'stage' ? target.stage.id : undefined;
  const draft = createActionDraft({ ...card, mode: target.type === 'stage' ? 'long_term_goal' : 'single_task' });
  const valid = validateActionDraft(draft, targetStageId);
  if (!valid.ok) {
    throw new Error(valid.errors[0]);
  }
  const primary = draft.tasks.find((task) => task.is_primary)!;
  const timestamp = toUtcIso(deps.now());
  if (target.type === 'task') {
    return deps.storage.commitLocalExpansion({
      targetType: 'task',
      taskId: target.task.id,
      expectedTargetTitle: target.task.title,
      newTasks: [],
      newMicroSteps: buildSteps(deps, target.task.id, primary.micro_steps, timestamp, 0),
    });
  }

  const newTasks: Task[] = [primary, ...draft.tasks.filter((task) => task !== primary)].map((task, index) => ({
    id: deps.createId(),
    goal_id: target.stage.goal_id,
    stage_id: target.stage.id,
    title: task.title.trim(),
    status: task.is_primary ? 'active' : 'pending_split',
    background_summary: '',
    sort_order: index,
    created_at: timestamp,
    updated_at: timestamp,
  }));
  return deps.storage.commitLocalExpansion({
    targetType: 'stage',
    stageId: target.stage.id,
    expectedTargetTitle: target.stage.title,
    newTasks,
    newMicroSteps: buildSteps(deps, newTasks[0].id, primary.micro_steps, timestamp, 0),
  });
}
