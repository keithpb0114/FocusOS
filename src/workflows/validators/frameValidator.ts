import type { W1Mode } from '../../domain';
import { BACKGROUND_SUMMARY_MAX_LENGTH } from '../../domain';
import { detectBannedAbstractVerb } from '../prompts/bannedVerbs';
import {
  type ActionCardFrame,
  type BackgroundPatch,
  type DiffCardFrame,
  type FrameType,
  type MicroStepDraft,
  type QuestionFrame,
  type QuestionPayload,
  type SkeletonCardFrame,
  type SplitCardFrame,
  type WorkflowFrame,
  WorkflowFrameSchema,
} from '../schemas/frames';

export const QUESTION_COMBINED_MAX_LENGTH = 60;
export const QUICK_OPTIONS_MIN_COUNT = 2;
export const QUICK_OPTIONS_MAX_COUNT = 4;
export const QUICK_OPTION_MAX_LENGTH = 15;
export const SKELETON_MIN_STAGES = 2;
export const SKELETON_MAX_STAGES = 5;
export const ACTION_MIN_TASKS = 1;
export const ACTION_MAX_TASKS = 5;
export const LONG_TERM_ACTION_MIN_TASKS = 2;
export const SINGLE_TASK_ACTION_TASK_COUNT = 1;
export const ACTION_MIN_MICRO_STEPS = 2;
export const ACTION_MAX_MICRO_STEPS = 5;
export const ACTION_STEP_MINUTES_MIN = 5;
export const ACTION_STEP_MINUTES_MAX = 15;
export const SPLIT_STEP_MIN_COUNT = 2;
export const SPLIT_STEP_MAX_COUNT = 3;
export const SPLIT_STEP_MINUTES_MIN = 2;
export const SPLIT_STEP_MINUTES_MAX = 5;

export interface FrameValidationIssue {
  path: string;
  code: string;
  message: string;
}

export interface FrameValidationOptions {
  mode?: W1Mode;
  expectedFrameTypes?: readonly FrameType[];
  minTasks?: number;
  maxTasks?: number;
  expectedTargetStageId?: string | null;
  expectedSourceStepId?: string;
  maxSplitSteps?: 2 | 3;
  requirePickOneOptions?: boolean;
  knownQuestionContext?: readonly string[];
  actionStepMinutesRange?: readonly [number, number];
  splitStepMinutesRange?: readonly [number, number];
}

export type FrameValidationResult =
  | {
      ok: true;
      frame: WorkflowFrame;
      errors: [];
      errorMessages: [];
    }
  | {
      ok: false;
      frame: null;
      errors: FrameValidationIssue[];
      errorMessages: string[];
    };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function detectSkeletonLeakHints(raw: unknown): FrameValidationIssue[] {
  const issues: FrameValidationIssue[] = [];
  if (!isPlainRecord(raw) || raw.frame_type !== 'skeleton_card') {
    return issues;
  }

  if ('tasks' in raw || 'micro_steps' in raw) {
    issues.push({
      path: '(root)',
      code: 'SKELETON_DETAIL_LEAK',
      message: '阶段骨架卡（skeleton_card）顶层严禁包含 tasks 或 micro_steps 下层字段，只保留宏观阶段。',
    });
  }

  const card = raw.skeleton_card;
  if (!isPlainRecord(card)) {
    return issues;
  }

  if ('tasks' in card || 'micro_steps' in card) {
    issues.push({
      path: 'skeleton_card',
      code: 'SKELETON_DETAIL_LEAK',
      message: '阶段骨架卡（skeleton_card）严禁包含 tasks 或 micro_steps 下层字段，只保留宏观阶段。',
    });
  }

  if (Array.isArray(card.stages)) {
    card.stages.forEach((stage, idx) => {
      if (isPlainRecord(stage) && ('tasks' in stage || 'micro_steps' in stage)) {
        issues.push({
          path: `skeleton_card.stages.${idx}`,
          code: 'SKELETON_DETAIL_LEAK',
          message: `阶段骨架卡第 ${idx + 1} 个阶段严禁包含 tasks 或 micro_steps 下层字段，只允许 temp_id、title、done_signal、recommended_first。`,
        });
      }
    });
  }

  return issues;
}

function validateBackgroundPatch(
  patch: BackgroundPatch | null | undefined,
  issues: FrameValidationIssue[],
): void {
  if (!patch) {
    return;
  }

  const mergedLen = patch.merged_summary.trim().length;
  if (mergedLen > BACKGROUND_SUMMARY_MAX_LENGTH) {
    issues.push({
      path: 'background_patch.merged_summary',
      code: 'BACKGROUND_SUMMARY_TOO_LONG',
      message: `background_patch.merged_summary 当前为 ${mergedLen} 字，超过上限 ${BACKGROUND_SUMMARY_MAX_LENGTH} 字。`,
    });
  }

  if (patch.has_update && patch.change_note.trim().length === 0) {
    issues.push({
      path: 'background_patch.change_note',
      code: 'BACKGROUND_PATCH_CHANGE_NOTE_EMPTY',
      message: 'background_patch.has_update 为 true 时，change_note 不能为空。',
    });
  }

  if (patch.has_update && mergedLen === 0) {
    issues.push({
      path: 'background_patch.merged_summary',
      code: 'BACKGROUND_SUMMARY_EMPTY',
      message: 'background_patch.has_update 为 true 时，merged_summary 不能为空。',
    });
  }
}

const PREACHY_OR_CLICHE_RE =
  /克服懒惰|自律才能成功|不能再拖了|你应该反省|一定能绽放光芒|拖延是(?:不对|错误)的|你不该拖延|要有自制力|懒惰是|没有借口/;
export const FORBIDDEN_ENCRYPTION_CLAIM_RE = /加密保护|加密存储/;

const QUESTION_CUE_RE = /什么|哪些|哪(?:一|个|种|天|时|里|儿)|几(?:点|号|个|份)|怎么|怎样|如何|多久|多少|何时|有没有|是否|能否|可否|[吗么][？?]?$/;
const PICK_ONE_NON_ITEM_RE = /^(?:暂时)?(?:没有了?|想不起来|差不多(?:了|这些)?|就这些|还有(?:别|其他|什么)|其他|随便|不知道|以上都不是)/;
const DUMP_MORE_ITEMS_RE = /还有(?:别|其他|什么).*吗|补(?:全|充)(?:一下|别的|其他|什么|吗|[一两几]\s*件)|倒出来|哪\s*[23]\s*件|列一下|大致就这些/;
const TIME_REFERENCE = '(?:(?:本|这|下)?(?:周|星期)[一二三四五六日天1-7]|今天|明天|后天|(?:这个|下个|本)?月底|月初|午休|\\d{1,2}月\\d{1,2}[日号]|\\d{1,2}[号日点]|[一二三四五六七八九十两\\d]+(?:天|周|个月)(?:之)?内)';
const DEADLINE_IN_CONTEXT_RE = new RegExp(
  `(?:截止(?:时间|日期|日)?|最晚|期限)[^，。！？]{0,6}${TIME_REFERENCE}|` +
  `${TIME_REFERENCE}(?:上午|中午|下午|晚上|下班)?\\s*(?:之前|前)?\\s*(?:必须|要|得|需要|就|才)?\\s*(?:交|提交|发给|到期|汇报|安排好|完成|要来|来)|` +
  `${TIME_REFERENCE}(?:下班|午休)?\\s*(?:之前|前)\\s*(?:要|需要|必须)?\\s*(?:把|做完|发)|^${TIME_REFERENCE}(?:之前|前)?$`,
);
const DEADLINE_QUESTION_RE = /(?:截止|期限)(?:日期|时间|日)?(?:是|在|到)?(?:什么时候|哪天|几号|几点|何时)|(?:什么时候|哪天|几号|几点|何时)(?:之前|前)?(?:要|需要|必须)?(?:交|提交|完成|截止|到期|汇报)|(?:什么|哪些?)(?:硬性)?(?:截止|期限)|(?:有(?:没有|无)?|是否有)(?:硬性)?(?:截止|期限)|(?:到期|截止|提交|交稿)(?:的)?(?:日期|时间)是/;
const NAMED_DEADLINE_SUBJECT_RE = /^(.{1,16}?)(?:的)?(?:什么时候|哪天|几号|几点|何时)(?:之前|前)?(?:要|需要|必须)?(?:交|提交|完成|截止|到期|汇报)[？?]?$/;
const GENERIC_DEADLINE_SUBJECT_RE = /^(?:(?:请问|你|我们|咱们|大概|希望|打算|计划|这件事|这个任务|这一步|这项工作|预计|这次|目前)\s*)+$/;
const BUDGET_IN_CONTEXT_RE = /(?:每天|每晚|每周|一天)(?:只能|只有|最多|最少|大概|约|可用|能用|能抽出|有)?\s*(?:晚上\s*)?[一二三四五六七八九十两\d]+\s*(?:分钟|小时|钟头|个小时)/;
const BUDGET_QUESTION_RE = /(?:每天|每晚|每周|一天).*(?:多久|多少|几分钟|几小时)|(?:能|可)用时间(?:有)?(?:多久|多少)/;

function repeatsKnownQuestionFact(question: string, context: readonly string[]): boolean {
  const asksForDeadline = DEADLINE_QUESTION_RE.test(question);
  const asksForBudget = BUDGET_QUESTION_RE.test(question);
  if (!asksForDeadline && !asksForBudget) {
    return false;
  }

  const statedSubject = question.match(NAMED_DEADLINE_SUBJECT_RE)?.[1];
  const subject = statedSubject && !GENERIC_DEADLINE_SUBJECT_RE.test(statedSubject)
    ? statedSubject.replace(/^(?:这|那)[份项件些个]/, '') : '';
  const asksForClockTime = /几点/.test(question);
  return context.some((text) => text.split(/[，,。！？?；;\n]/).some((clause) => {
    const fact = clause.trim();
    if (/不确定|不知道|没定|还没|也许|可能|能不能|还是/.test(fact)) {
      return false;
    }
    const knownDeadline = asksForDeadline && DEADLINE_IN_CONTEXT_RE.test(fact) &&
      (!subject || fact.includes(subject)) &&
      (!asksForClockTime || /[一二三四五六七八九十两\d]+点|\d{1,2}:\d{2}/.test(fact));
    return knownDeadline || (asksForBudget && BUDGET_IN_CONTEXT_RE.test(fact));
  }));
}

export function isPickOneQuestion(question: QuestionPayload): boolean {
  if (question.question_kind) {
    return question.question_kind === 'pick_one';
  }
  // 兼容旧帧，同时优先遵循显式 question_kind。
  return !DUMP_MORE_ITEMS_RE.test(question.text) &&
    /卸下|先碰|先做|先处理|挑出|选出|拿出来|选哪|哪一件|哪一个/.test(question.text);
}

function validateRenderedText(
  value: unknown,
  issues: FrameValidationIssue[],
  path: string,
): void {
  if (typeof value === 'string' && FORBIDDEN_ENCRYPTION_CLAIM_RE.test(value)) {
    issues.push({
      path,
      code: 'FORBIDDEN_SECURITY_CLAIM',
      message: `字段 ${path} 含未经证实的安全承诺，请删除承诺并保留业务信息。`,
    });
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      validateRenderedText(child, issues, path ? `${path}.${key}` : key);
    }
  }
}

function validateQuestionFrame(
  frame: QuestionFrame,
  options: FrameValidationOptions,
  issues: FrameValidationIssue[],
): void {
  const empathyTrimmed = frame.empathy_line.trim();
  const questionTrimmed = frame.question.text.trim();

  if (questionTrimmed.length === 0) {
    issues.push({
      path: 'question.text',
      code: 'QUESTION_EMPTY',
      message: 'question.text 不能为空，必须包含 1 个清晰问题。',
    });
  } else {
    const questionMarkCount = (questionTrimmed.match(/[?？]/g) ?? []).length;
    const clauses = questionTrimmed.split(/[，,；;。\n]+/).map((clause) => clause.trim());
    const independentQuestions = clauses.filter((clause) =>
      !/^(?:或(?:者)?|还是|比如|例如)/.test(clause) && QUESTION_CUE_RE.test(clause));
    if (
      questionMarkCount > 1 ||
      independentQuestions.length > 1 ||
      /(?:第一[，、:：].*第二[，、:：]|1[.、].*2[.、])/.test(questionTrimmed)
    ) {
      issues.push({
        path: 'question.text',
        code: 'QUESTION_MULTIPLE_QUESTIONS',
        message: '每轮严格只问 1 个问题，严禁在一轮中并列提问多个问题。',
      });
    }
  }

  const empathySentences = empathyTrimmed
    .split(/[。！？!?]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (empathySentences.length > 1) {
    issues.push({
      path: 'empathy_line',
      code: 'EMPATHY_TOO_MANY_SENTENCES',
      message: 'empathy_line 最多只允许 1 句轻承接，严禁多句长篇铺垫或说教。',
    });
  }

  if ([questionTrimmed, ...frame.question.quick_options].some((text) => PREACHY_OR_CLICHE_RE.test(text))) {
    issues.push({
      path: 'question',
      code: 'PREACHY_TONE_FORBIDDEN',
      message: '严禁使用说教、指责或廉价鸡汤话术，请保持客观温和的平视语气。',
    });
  }

  const combinedLength = empathyTrimmed.length + questionTrimmed.length;
  if (combinedLength > QUESTION_COMBINED_MAX_LENGTH) {
    issues.push({
      path: 'question.text',
      code: 'QUESTION_TOO_LONG',
      message: `empathy_line（${empathyTrimmed.length} 字）+ question.text（${questionTrimmed.length} 字）总计 ${combinedLength} 字，超过上限 ${QUESTION_COMBINED_MAX_LENGTH} 字。`,
    });
  }

  const quickOptions = frame.question.quick_options;
  if (quickOptions.length < QUICK_OPTIONS_MIN_COUNT || quickOptions.length > QUICK_OPTIONS_MAX_COUNT) {
    issues.push({
      path: 'question.quick_options',
      code: 'QUICK_OPTIONS_COUNT_OUT_OF_RANGE',
      message: `question.quick_options 数量当前为 ${quickOptions.length} 项，必须在 ${QUICK_OPTIONS_MIN_COUNT}–${QUICK_OPTIONS_MAX_COUNT} 项之间。`,
    });
  }

  const seenOptions = new Set<string>();
  quickOptions.forEach((opt, idx) => {
    const trimmed = opt.trim();
    if (trimmed.length === 0) {
      issues.push({
        path: `question.quick_options[${idx}]`,
        code: 'QUICK_OPTION_EMPTY',
        message: `第 ${idx + 1} 个快捷选项不能为空字符串。`,
      });
    } else {
      if (trimmed.length > QUICK_OPTION_MAX_LENGTH) {
        issues.push({
          path: `question.quick_options[${idx}]`,
          code: 'QUICK_OPTION_TOO_LONG',
          message: `快捷选项「${trimmed}」长度为 ${trimmed.length} 字，超过每项 ${QUICK_OPTION_MAX_LENGTH} 字上限。`,
        });
      }
      if (seenOptions.has(trimmed)) {
        issues.push({
          path: `question.quick_options[${idx}]`,
          code: 'QUICK_OPTIONS_DUPLICATE',
          message: `快捷选项「${trimmed}」与其他选项重复，请提供互不相同的选项。`,
        });
      } else {
        seenOptions.add(trimmed);
      }
    }
  });

  const isPickOne = options.requirePickOneOptions || frame.question.question_kind === 'pick_one' ||
    (options.mode === 'brain_dump' && isPickOneQuestion(frame.question));
  if (isPickOne && (
    frame.question.question_kind === 'clarify' ||
    DUMP_MORE_ITEMS_RE.test(questionTrimmed) ||
    quickOptions.some((text) => PICK_ONE_NON_ITEM_RE.test(text.replace(/^[“”「『【（(\d.、\s]+/, '')))
  )) {
    issues.push({
      path: 'question.quick_options',
      code: 'PICK_ONE_OPTIONS_NOT_ACTIONABLE',
      message: '请设置 question_kind 为 pick_one，让用户挑一项推进。所有快捷选项都必须是具体待办，避免用否定、泛问或兜底回答充当事项。',
    });
  }
  if (options.knownQuestionContext && repeatsKnownQuestionFact(questionTrimmed, options.knownQuestionContext)) {
    issues.push({
      path: 'question.text',
      code: 'QUESTION_REPEATS_KNOWN_FACT',
      message: '用户已经明确交代了所问的时间或可用时长。请沿用这一事实，直接出卡或只问另一个会改变第一步的未知信息。',
    });
  }
}

function validateSkeletonCardFrame(frame: SkeletonCardFrame, issues: FrameValidationIssue[]): void {
  const { skeleton_card: card } = frame;

  if (card.goal_title.trim().length === 0) {
    issues.push({
      path: 'skeleton_card.goal_title',
      code: 'SKELETON_GOAL_TITLE_EMPTY',
      message: 'skeleton_card.goal_title 不能为空。',
    });
  }

  if (card.stages.length < SKELETON_MIN_STAGES || card.stages.length > SKELETON_MAX_STAGES) {
    issues.push({
      path: 'skeleton_card.stages',
      code: 'SKELETON_STAGES_COUNT_OUT_OF_RANGE',
      message: `skeleton_card.stages 数量当前为 ${card.stages.length} 个，必须在 ${SKELETON_MIN_STAGES}–${SKELETON_MAX_STAGES} 个之间。`,
    });
  }

  let recommendedCount = 0;
  const seenStageIds = new Set<string>();
  card.stages.forEach((stage, idx) => {
    const trimmedId = stage.temp_id.trim();
    if (trimmedId.length === 0) {
      issues.push({
        path: `skeleton_card.stages[${idx}].temp_id`,
        code: 'SKELETON_STAGE_ID_EMPTY',
        message: `第 ${idx + 1} 个阶段的 temp_id 不能为空。`,
      });
    } else if (seenStageIds.has(trimmedId)) {
      issues.push({
        path: `skeleton_card.stages[${idx}].temp_id`,
        code: 'SKELETON_STAGE_ID_DUPLICATE',
        message: `阶段 temp_id「${trimmedId}」重复，每个阶段的 temp_id 必须唯一。`,
      });
    } else {
      seenStageIds.add(trimmedId);
    }

    if (stage.title.trim().length === 0) {
      issues.push({
        path: `skeleton_card.stages[${idx}].title`,
        code: 'SKELETON_STAGE_TITLE_EMPTY',
        message: `第 ${idx + 1} 个阶段的 title 不能为空。`,
      });
    }
    if (stage.done_signal.trim().length === 0) {
      issues.push({
        path: `skeleton_card.stages[${idx}].done_signal`,
        code: 'SKELETON_STAGE_DONE_SIGNAL_EMPTY',
        message: `第 ${idx + 1} 个阶段缺少 1 句完成标志（done_signal）。`,
      });
    }
    if (stage.recommended_first) {
      recommendedCount += 1;
    }
  });

  if (card.stages.length > 0 && recommendedCount !== 1) {
    issues.push({
      path: 'skeleton_card.stages',
      code:
        recommendedCount === 0
          ? 'SKELETON_NO_RECOMMENDED_FIRST'
          : 'SKELETON_MULTIPLE_RECOMMENDED_FIRST',
      message:
        recommendedCount === 0
          ? 'skeleton_card.stages 必须恰好有 1 个阶段设置 recommended_first: true 作为推荐主攻阶段。'
          : `skeleton_card.stages 只能有 1 个阶段设置 recommended_first: true（当前有 ${recommendedCount} 个）。`,
    });
  }
}

function validateMicroStep(
  step: MicroStepDraft,
  pathPrefix: string,
  minutesRange: readonly [number, number],
  issues: FrameValidationIssue[],
): void {
  const trimmedTitle = step.title.trim();
  if (trimmedTitle.length === 0) {
    issues.push({
      path: `${pathPrefix}.title`,
      code: 'MICRO_STEP_TITLE_EMPTY',
      message: `${pathPrefix} 的步骤标题不能为空。`,
    });
  } else {
    const bannedResult = detectBannedAbstractVerb(trimmedTitle);
    if (bannedResult.isBanned) {
      issues.push({
        path: `${pathPrefix}.title`,
        code: 'BANNED_ABSTRACT_VERB',
        message:
          bannedResult.reason ??
          `步骤「${trimmedTitle}」触发禁用抽象动词，请改为具体可观测的物理动作。`,
      });
    }
  }

  const [minMinutes, maxMinutes] = minutesRange;
  if (
    !Number.isInteger(step.est_minutes) ||
    step.est_minutes < minMinutes ||
    step.est_minutes > maxMinutes
  ) {
    issues.push({
      path: `${pathPrefix}.est_minutes`,
      code: 'MICRO_STEP_MINUTES_OUT_OF_RANGE',
      message: `步骤「${trimmedTitle || pathPrefix}」的 est_minutes=${step.est_minutes} 不合规，必须为 ${minMinutes}–${maxMinutes} 分钟之间的低门槛正整数。`,
    });
  }
}

function validateActionCardFrame(
  frame: ActionCardFrame,
  options: FrameValidationOptions,
  issues: FrameValidationIssue[],
): void {
  const { action_card: card } = frame;
  const minTasks = options.mode === 'single_task' ? SINGLE_TASK_ACTION_TASK_COUNT : Math.max(
    options.minTasks ?? ACTION_MIN_TASKS,
    options.mode === 'long_term_goal' ? LONG_TERM_ACTION_MIN_TASKS : ACTION_MIN_TASKS,
  );
  const maxTasks = options.mode === 'single_task'
    ? SINGLE_TASK_ACTION_TASK_COUNT
    : Math.min(options.maxTasks ?? ACTION_MAX_TASKS, ACTION_MAX_TASKS);
  const minutesRange = options.actionStepMinutesRange ?? [
    ACTION_STEP_MINUTES_MIN,
    ACTION_STEP_MINUTES_MAX,
  ];
  const expectedTargetStageId = options.mode === 'single_task' ? null : options.expectedTargetStageId;
  if (expectedTargetStageId !== undefined && card.target_stage_id !== expectedTargetStageId) {
    issues.push({
      path: 'action_card.target_stage_id',
      code: 'ACTION_TARGET_STAGE_MISMATCH',
      message: `action_card.target_stage_id 必须为 ${JSON.stringify(expectedTargetStageId)}。请按当前选中的阶段生成行动卡。`,
    });
  }

  if (card.tasks.length < minTasks || card.tasks.length > maxTasks) {
    issues.push({
      path: 'action_card.tasks',
      code: 'ACTION_TASKS_COUNT_OUT_OF_RANGE',
      message: `action_card.tasks 数量当前为 ${card.tasks.length} 个，必须在 ${minTasks}–${maxTasks} 个之间。`,
    });
  }

  const summaryLength = card.initial_background_summary.trim().length;
  if (summaryLength === 0) {
    issues.push({
      path: 'action_card.initial_background_summary',
      code: 'BACKGROUND_SUMMARY_EMPTY',
      message: 'action_card.initial_background_summary 不能为空，请提炼简洁客观的目标背景摘要。',
    });
  } else if (summaryLength > BACKGROUND_SUMMARY_MAX_LENGTH) {
    issues.push({
      path: 'action_card.initial_background_summary',
      code: 'BACKGROUND_SUMMARY_TOO_LONG',
      message: `action_card.initial_background_summary 当前为 ${summaryLength} 字，超过上限 ${BACKGROUND_SUMMARY_MAX_LENGTH} 字。`,
    });
  }

  const primaryTasks = card.tasks.filter((task) => task.is_primary);
  if (primaryTasks.length !== 1) {
    issues.push({
      path: 'action_card.tasks',
      code: 'ACTION_PRIMARY_TASK_COUNT_INVALID',
      message: `action_card 必须且仅能有 1 个 is_primary: true 的首选任务（当前有 ${primaryTasks.length} 个）。`,
    });
  }

  const seenTaskIds = new Set<string>();
  card.tasks.forEach((task, taskIdx) => {
    const trimmedId = task.temp_id.trim();
    if (trimmedId.length === 0) {
      issues.push({
        path: `action_card.tasks[${taskIdx}].temp_id`,
        code: 'ACTION_TASK_ID_EMPTY',
        message: `第 ${taskIdx + 1} 个任务的 temp_id 不能为空。`,
      });
    } else if (seenTaskIds.has(trimmedId)) {
      issues.push({
        path: `action_card.tasks[${taskIdx}].temp_id`,
        code: 'ACTION_TASK_ID_DUPLICATE',
        message: `任务 temp_id「${trimmedId}」重复，每个任务的 temp_id 必须唯一。`,
      });
    } else {
      seenTaskIds.add(trimmedId);
    }
    if (task.title.trim().length === 0) {
      issues.push({
        path: `action_card.tasks[${taskIdx}].title`,
        code: 'ACTION_TASK_TITLE_EMPTY',
        message: `第 ${taskIdx + 1} 个任务的 title 不能为空。`,
      });
    }

    if (task.is_primary) {
      if (
        task.micro_steps.length < ACTION_MIN_MICRO_STEPS ||
        task.micro_steps.length > ACTION_MAX_MICRO_STEPS
      ) {
        issues.push({
          path: `action_card.tasks[${taskIdx}].micro_steps`,
          code: 'PRIMARY_TASK_STEPS_COUNT_OUT_OF_RANGE',
          message: `首选任务「${task.title}」的 micro_steps 数量当前为 ${task.micro_steps.length} 条，必须在 ${ACTION_MIN_MICRO_STEPS}–${ACTION_MAX_MICRO_STEPS} 条之间。`,
        });
      }
      task.micro_steps.forEach((step, stepIdx) => {
        validateMicroStep(
          step,
          `action_card.tasks[${taskIdx}].micro_steps[${stepIdx}]`,
          minutesRange,
          issues,
        );
      });
    } else if (task.micro_steps.length > 0) {
      issues.push({
        path: `action_card.tasks[${taskIdx}].micro_steps`,
        code: 'NON_PRIMARY_TASK_HAS_STEPS',
        message: `非首选任务「${task.title}」不可展开 micro_steps（必须为空数组 []，仅首选 1 个任务展开步骤）。`,
      });
    }
  });
}

function validateSplitCardFrame(
  frame: SplitCardFrame,
  options: FrameValidationOptions,
  issues: FrameValidationIssue[],
): void {
  const { split_card: card } = frame;
  const minutesRange = options.splitStepMinutesRange ?? [
    SPLIT_STEP_MINUTES_MIN,
    SPLIT_STEP_MINUTES_MAX,
  ];

  if (card.source_step_id.trim().length === 0) {
    issues.push({
      path: 'split_card.source_step_id',
      code: 'SPLIT_SOURCE_STEP_ID_EMPTY',
      message: 'split_card.source_step_id 不能为空。',
    });
  } else if (options.expectedSourceStepId !== undefined && card.source_step_id !== options.expectedSourceStepId) {
    issues.push({
      path: 'split_card.source_step_id',
      code: 'SPLIT_SOURCE_STEP_MISMATCH',
      message: `split_card.source_step_id 必须为 ${JSON.stringify(options.expectedSourceStepId)}。`,
    });
  }

  const maxSteps = options.maxSplitSteps ?? SPLIT_STEP_MAX_COUNT;
  if (
    card.replacement_steps.length < SPLIT_STEP_MIN_COUNT ||
    card.replacement_steps.length > maxSteps
  ) {
    issues.push({
      path: 'split_card.replacement_steps',
      code: 'SPLIT_STEPS_COUNT_OUT_OF_RANGE',
      message: maxSteps === SPLIT_STEP_MIN_COUNT
        ? `split_card.replacement_steps 必须恰好 ${maxSteps} 条。`
        : `split_card.replacement_steps 必须在 ${SPLIT_STEP_MIN_COUNT}–${maxSteps} 条之间。`,
    });
  }

  card.replacement_steps.forEach((step, idx) => {
    validateMicroStep(
      step,
      `split_card.replacement_steps[${idx}]`,
      minutesRange,
      issues,
    );
  });
}

function validateDiffCardFrame(frame: DiffCardFrame, issues: FrameValidationIssue[]): void {
  const { diff_card: card } = frame;
  if (card.summary.trim().length === 0) {
    issues.push({
      path: 'diff_card.summary',
      code: 'DIFF_SUMMARY_EMPTY',
      message: 'diff_card.summary 不能为空。',
    });
  }
  if (card.operations.length === 0) {
    issues.push({
      path: 'diff_card.operations',
      code: 'DIFF_OPERATIONS_EMPTY',
      message: 'diff_card.operations 至少需要包含 1 项调整操作。',
    });
  }
  card.operations.forEach((op, idx) => {
    if (op.target_id.trim().length === 0) {
      issues.push({
        path: `diff_card.operations[${idx}].target_id`,
        code: 'DIFF_TARGET_ID_EMPTY',
        message: `第 ${idx + 1} 项 diff operation 的 target_id 不能为空。`,
      });
    }
  });
}

/**
 * 综合执行 Zod Schema 校验与 4 维业务质检规则，返回结构化错误清单与可读中文修复摘要。
 */
export function validateWorkflowFrame(
  rawFrame: unknown,
  options: FrameValidationOptions = {},
): FrameValidationResult {
  const leakHints = detectSkeletonLeakHints(rawFrame);
  const parsed = WorkflowFrameSchema.safeParse(rawFrame);

  if (!parsed.success) {
    const schemaIssues: FrameValidationIssue[] = [...leakHints];
    for (const issue of parsed.error.issues) {
      const pathStr = issue.path.length > 0 ? issue.path.join('.') : '(root)';
      if (
        issue.code === 'unrecognized_keys' &&
        leakHints.some((hint) => pathStr.startsWith(hint.path))
      ) {
        continue;
      }
      schemaIssues.push({
        path: pathStr,
        code: `ZOD_${issue.code.toUpperCase()}`,
        message: `字段 ${pathStr} 结构校验失败：${issue.message}`,
      });
    }
    return {
      ok: false,
      frame: null,
      errors: schemaIssues,
      errorMessages: schemaIssues.map((item) => item.message),
    };
  }

  const frame = parsed.data;
  const issues: FrameValidationIssue[] = [];

  if (
    options.expectedFrameTypes &&
    options.expectedFrameTypes.length > 0 &&
    !options.expectedFrameTypes.includes(frame.frame_type)
  ) {
    issues.push({
      path: 'frame_type',
      code: 'UNEXPECTED_FRAME_TYPE',
      message: `当前阶段必须返回 frame_type 为 ${options.expectedFrameTypes.join(' 或 ')}，但实际返回了 "${frame.frame_type}"。`,
    });
  }

  validateBackgroundPatch(frame.background_patch, issues);
  validateRenderedText(frame, issues, '');
  if (PREACHY_OR_CLICHE_RE.test(frame.empathy_line)) {
    issues.push({
      path: 'empathy_line',
      code: 'PREACHY_TONE_FORBIDDEN',
      message: '请用一句客观温和的承接语，避免指责或说教。',
    });
  }

  switch (frame.frame_type) {
    case 'question':
      validateQuestionFrame(frame, options, issues);
      break;
    case 'skeleton_card':
      validateSkeletonCardFrame(frame, issues);
      break;
    case 'action_card':
      validateActionCardFrame(frame, options, issues);
      break;
    case 'split_card':
      validateSplitCardFrame(frame, options, issues);
      break;
    case 'diff_card':
      validateDiffCardFrame(frame, issues);
      break;
  }

  if (issues.length > 0) {
    return {
      ok: false,
      frame: null,
      errors: issues,
      errorMessages: issues.map((item) => item.message),
    };
  }

  return {
    ok: true,
    frame,
    errors: [],
    errorMessages: [],
  };
}
