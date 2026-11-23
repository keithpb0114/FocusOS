import type { W1Mode } from '../../domain';
import { BACKGROUND_SUMMARY_MAX_LENGTH } from '../../domain';
import { BANNED_VERB_PROMPT_RULES } from './bannedVerbs';
import { buildSystemPersonaPrompt } from './persona';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export type W1PromptStage =
  | 'dump_calm'
  | 'pick_one'
  | 'goal_stage_qa'
  | 'skeleton_adjustment'
  | 'action_detail_qa'
  | 'task_quick_qa'
  | 'skeleton_draft'
  | 'action_draft';

export interface W1PromptHistoryItem {
  role: 'user' | 'assistant';
  content: string;
}

export interface W1PromptSkeletonStage {
  temp_id: string;
  title: string;
  done_signal: string;
  recommended_first: boolean;
}

export interface W1PromptSkeletonContext {
  goal_title: string;
  stages: W1PromptSkeletonStage[];
  selected_stage_temp_id?: string;
}

export interface W1PromptBuildInput {
  mode: W1Mode;
  promptStage: W1PromptStage;
  qaRound: number;
  forceDraft: boolean;
  history: readonly W1PromptHistoryItem[];
  userInput?: string;
  dumpContext?: string;
  pickedItem?: string | null;
  skeletonContext?: W1PromptSkeletonContext | null;
  adjustmentFeedback?: string;
}

const QUESTION_JSON_SPEC = [
  '输出严格 JSON 对象（json_object），格式如下：',
  '{',
  '  "frame_type": "question",',
  '  "empathy_line": "可选，最多1句轻承接；无情绪需求时为空字符串 \\"\\"",',
  '  "question": {',
  '    "text": "仅问 1 个清晰问题",',
  '    "quick_options": ["选项1", "选项2", "还没想好，你帮我定个默认"],',
  '    "allow_skip_to_draft": true',
  '  }',
  '}',
  '约束：',
  '1. 每轮严格只问 1 个问题，严禁并列多个问题。',
  '2. empathy_line.trim().length + question.text.trim().length 必须 <= 60 字。',
  '3. quick_options 必须为 2–4 项，每项非空且 <= 15 字，包含贴合语境选项及兜底项（如“还没想好，你帮我定个默认”）。',
].join('\n');

const SKELETON_CARD_JSON_SPEC = [
  '输出严格 JSON 对象（json_object），格式如下：',
  '{',
  '  "frame_type": "skeleton_card",',
  '  "empathy_line": "",',
  '  "skeleton_card": {',
  '    "goal_title": "收敛后的目标标题",',
  '    "stages": [',
  '      { "temp_id": "s1", "title": "阶段1标题", "done_signal": "一句话完成标志", "recommended_first": true },',
  '      { "temp_id": "s2", "title": "阶段2标题", "done_signal": "一句话完成标志", "recommended_first": false }',
  '    ]',
  '  }',
  '}',
  '约束：',
  '1. stages 数量严格为 2–5 个宏观阶段，每个阶段仅含 temp_id、title、done_signal、recommended_first。',
  '2. 至少 1 个阶段设置 recommended_first: true（默认推荐第 1 阶段为主攻阶段）。',
  '3. 严禁在 skeleton_card 或 stages 内出现 tasks 或 micro_steps 字段（不可泄露下层细节）。',
].join('\n');

function buildActionCardJsonSpec(mode: W1Mode, targetStageId: string | null): string {
  const isLongTerm = mode === 'long_term_goal';
  const taskCountRule = isLongTerm
    ? '1. tasks 数量建议为 2–5 个（聚焦当前主攻阶段）；仅且仅有 1 个任务设置 is_primary: true 并包含 2–5 个 micro_steps，其余任务 micro_steps 必须为空数组 []。'
    : '1. tasks 数量严格为 1 个（眼前一件事直奔落地）；该任务设置 is_primary: true 并包含 2–5 个 micro_steps，target_stage_id 设为 null。';

  return [
    '输出严格 JSON 对象（json_object），格式如下：',
    '{',
    '  "frame_type": "action_card",',
    '  "empathy_line": "",',
    '  "action_card": {',
    `    "target_stage_id": ${targetStageId === null ? 'null' : `"${targetStageId}"`},`,
    '    "tasks": [',
    '      {',
    '        "temp_id": "t1",',
    '        "title": "首要任务标题",',
    '        "is_primary": true,',
    '        "micro_steps": [',
    '          { "title": "具体物理动词开头的最小步骤", "est_minutes": 5 },',
    '          { "title": "下一步具体物理动词动作", "est_minutes": 8 }',
    '        ]',
    '      }',
    '    ],',
    `    "initial_background_summary": "客观精炼的目标背景摘要（<= ${BACKGROUND_SUMMARY_MAX_LENGTH} 字）"`,
    '  }',
    '}',
    '约束：',
    taskCountRule,
    '2. 每条 micro_step.est_minutes 建议为 5–15 的正整数（低门槛，一眼看得到终点）。',
    `3. initial_background_summary 非空且长度 <= ${BACKGROUND_SUMMARY_MAX_LENGTH} 字，客观记录目标、时间节点、现状与约束。`,
    '',
    BANNED_VERB_PROMPT_RULES,
  ].join('\n');
}

function buildStageInstruction(input: W1PromptBuildInput): string {
  const { mode, promptStage, qaRound, forceDraft } = input;

  switch (promptStage) {
    case 'dump_calm': {
      if (qaRound >= 1) {
        return [
          '当前处于【模式3 · 脑子很乱先理头绪（DumpCalm 第 2 轮收敛）】。',
          '请立即把用户刚才倒出的杂事整理为 2–4 个具体选项放进 quick_options，并温和提问“如果今天只能先卸下其中一件，你最想先碰哪一个？”。',
          '若用户提到的事较少，可保留明确事项并补充 1 个轻兜底选项，确保选项数 2–4 且每项 <= 15 字。',
          QUESTION_JSON_SPEC,
        ].join('\n\n');
      }
      return [
        '当前处于【模式3 · 脑子很乱先理头绪（DumpCalm 第 1 轮）】。',
        '若用户已经列出 2–4 件明确杂事，可直接将其作为 quick_options 引导用户选出今天最想先卸下的 1 件；若倾诉内容仍比较笼统，可轻承接后用 1 个简短问题邀请用户补全最烦的 2–3 件事。',
        '严禁此时做长篇规划或直接拆一大堆任务。',
        QUESTION_JSON_SPEC,
      ].join('\n\n');
    }

    case 'pick_one': {
      return [
        '当前处于【模式3 · 选定 1 件事（PickOne）】。',
        '请将用户倾诉内容收敛为 2–4 个可点选事项放在 quick_options，每项 <= 15 字，询问用户今天最想先卸下哪一件。',
        QUESTION_JSON_SPEC,
      ].join('\n\n');
    }

    case 'goal_stage_qa': {
      const roundLabel = qaRound + 1;
      return [
        `当前处于【模式1 · 长期大目标阶段前问答（GoalStageQA 第 ${roundLabel}/3 问）】。`,
        '问法策略：第 1 问优先定边界/时间感（最急迫交付物或截止节点）；第 2 问摸现状（做到哪一步、手头已有材料）；第 3 问探约束（每天可用时间或最大顾虑）。',
        '如果当前已知信息已经足够划分 2–5 个宏观阶段，也可以直接输出 skeleton_card；否则输出 1 个 question 帧。',
        '严禁重复追问用户在历史倾诉/对话中已经说过的信息。',
        `【可返回帧 1（继续单问）】\n${QUESTION_JSON_SPEC}`,
        `【可返回帧 2（信息已足，直接出骨架卡）】\n${SKELETON_CARD_JSON_SPEC}`,
      ].join('\n\n');
    }

    case 'skeleton_adjustment': {
      return [
        '当前处于【模式1 · 骨架卡重调方向（SkeletonAdjustment）】。',
        '用户对上一版阶段骨架卡提出了调整方向/修改意见。请结合用户意见，若意图明确请直接输出更新后的 skeleton_card；若仍有关键歧义可轻问 1 题（question）。',
        '新骨架仍必须满足 2–5 个阶段且严禁泄露任何 tasks 或 micro_steps。',
        `【优先返回（更新后的骨架卡）】\n${SKELETON_CARD_JSON_SPEC}`,
        `【可选返回（仅关键歧义时轻问 1 题）】\n${QUESTION_JSON_SPEC}`,
      ].join('\n\n');
    }

    case 'skeleton_draft': {
      const escapeHint = forceDraft
        ? '用户已点击「不用问了，先出草案」（支持第 1 轮极少信息直接出草案）。即使目前信息非常简短模糊，也绝对不要拒绝生成或继续追问，请主动用合理常识补齐默认边界，直接生成一份低压力阶段骨架草案。'
        : '问答已达 3 问封顶，必须在本轮立即收敛并输出 skeleton_card，绝对不能再继续提问。';
      return [
        '当前处于【模式1 · 生成阶段骨架确认卡（SkeletonDraft）】。',
        escapeHint,
        SKELETON_CARD_JSON_SPEC,
      ].join('\n\n');
    }

    case 'action_detail_qa': {
      return [
        '当前处于【模式1 · 确认骨架后补充问答（ActionDetailQA，严格 0–1 问）】。',
        '如果前文与已选主攻阶段已经具备足够的上手信息，请【直接 0 问】输出 action_card；仅在明显缺乏关键上手前提（如是否有现成模板/素材）时轻问 1 题（question）。',
        `【优先返回（0 问直出行动卡）】\n${buildActionCardJsonSpec(mode, input.skeletonContext?.selected_stage_temp_id ?? null)}`,
        `【可选返回（仅明显缺前提时问 1 题）】\n${QUESTION_JSON_SPEC}`,
      ].join('\n\n');
    }

    case 'task_quick_qa': {
      const roundLabel = qaRound + 1;
      return [
        `当前处于【模式2 · 眼前一件事快问（TaskQuickQA 第 ${roundLabel}/3 问）】。`,
        '跳过阶段骨架，重点问清“做到什么程度算完”与“现在卡在哪个小环节”。',
        '如果已知信息足够拆出 1 个任务与 2–5 个最小步骤，可直接输出 action_card；否则输出 1 个 question 帧。',
        '严禁重复追问用户在历史倾诉/对话中已经提到过的背景。',
        `【可返回帧 1（继续单问）】\n${QUESTION_JSON_SPEC}`,
        `【可返回帧 2（信息已足，直出行动卡）】\n${buildActionCardJsonSpec('single_task', null)}`,
      ].join('\n\n');
    }

    case 'action_draft': {
      const targetStageId =
        mode === 'long_term_goal' ? (input.skeletonContext?.selected_stage_temp_id ?? null) : null;
      const escapeHint = forceDraft
        ? '用户已触发「不用问了，先出草案」（支持第 1 轮极少信息直接出草案）。绝对不要以信息不足为由拒绝生成或反问，请自动设定合理默认标准，直接产出可立即动手的第一版 action_card。'
        : '本段问答已达轮次上限，必须在本轮立即输出 action_card，绝对不能再返回 question。';
      return [
        '当前处于【生成当前行动确认卡（ActionDraft）】。',
        escapeHint,
        buildActionCardJsonSpec(mode, targetStageId),
      ].join('\n\n');
    }
  }
}

function buildContextSummarySection(input: W1PromptBuildInput): string {
  const blocks: string[] = [];

  if (input.dumpContext && input.dumpContext.trim().length > 0) {
    blocks.push(
      `【来自脑子很乱倾倒阶段的已知上下文（请直接继承，严禁重复追问）】\n${input.dumpContext.trim()}`,
    );
  }

  if (input.pickedItem && input.pickedItem.trim().length > 0) {
    const modeName = input.mode === 'long_term_goal' ? '长期大目标' : '眼前一件事';
    blocks.push(`【用户选定优先推进事项】\n${input.pickedItem.trim()}（当前归类模式：${modeName}）`);
  }

  if (input.skeletonContext) {
    const selectedId = input.skeletonContext.selected_stage_temp_id;
    const stagesText = input.skeletonContext.stages
      .map(
        (stage, idx) =>
          `${idx + 1}. [${stage.temp_id}] ${stage.title}（完成标志：${stage.done_signal}）${
            stage.temp_id === selectedId ? ' <-- 【当前选定主攻阶段】' : ''
          }`,
      )
      .join('\n');
    blocks.push(
      `【已确认的目标骨架】\n目标标题：${input.skeletonContext.goal_title}\n阶段列表：\n${stagesText}`,
    );
  }

  if (input.adjustmentFeedback && input.adjustmentFeedback.trim().length > 0) {
    blocks.push(`【用户希望重调骨架的方向反馈】\n${input.adjustmentFeedback.trim()}`);
  }

  return blocks.join('\n\n');
}

/**
 * 构建 W1 阶段发送给 DeepSeek 的完整 Chat Completions messages
 */
export function buildW1PromptMessages(input: W1PromptBuildInput): ChatMessage[] {
  const systemParts = [
    buildSystemPersonaPrompt(),
    '你必须只返回一个合法 JSON 对象（response_format: json_object），不要包裹 Markdown 代码块或附加解释文字。',
    buildStageInstruction(input),
  ];

  const contextSection = buildContextSummarySection(input);
  if (contextSection.length > 0) {
    systemParts.push(contextSection);
  }

  const messages: ChatMessage[] = [
    {
      role: 'system',
      content: systemParts.join('\n\n---\n\n'),
    },
  ];

  for (const turn of input.history) {
    if (turn.content.trim().length > 0) {
      messages.push({
        role: turn.role,
        content: turn.content,
      });
    }
  }

  if (input.userInput && input.userInput.trim().length > 0) {
    const lastTurn = input.history[input.history.length - 1];
    const trimmedInput = input.userInput.trim();
    if (!lastTurn || lastTurn.role !== 'user' || lastTurn.content.trim() !== trimmedInput) {
      messages.push({
        role: 'user',
        content: trimmedInput,
      });
    }
  } else if (messages.length === 1) {
    const fallbackSeed =
      input.pickedItem?.trim() ||
      input.dumpContext?.trim() ||
      input.skeletonContext?.goal_title ||
      '请基于当前已选阶段直接生成行动草案。';
    messages.push({
      role: 'user',
      content: fallbackSeed,
    });
  }

  return messages;
}

/**
 * 构建最多 1 次的静默修复重试 Prompt（携带原始错误输出与结构化错误清单）
 */
export function buildRepairPromptMessages(
  originalMessages: readonly ChatMessage[],
  rawOutput: string,
  validationErrors: readonly string[],
): ChatMessage[] {
  const errorChecklist =
    validationErrors.length > 0
      ? validationErrors.map((err, idx) => `${idx + 1}. ${err}`).join('\n')
      : '1. 返回内容不是合法 JSON 或字段不符合契约。';

  return [
    ...originalMessages,
    {
      role: 'assistant',
      content: rawOutput.trim().length > 0 ? rawOutput : '(empty output)',
    },
    {
      role: 'user',
      content: [
        '你刚才返回的 JSON 未通过结构与质检校验，存在以下具体问题：',
        errorChecklist,
        '',
        '请在不丢失用户原意的前提下，严格修复上述全部问题，并只返回一个合法的 json_object（禁止输出 Markdown 代码块或任何多余文字）。',
      ].join('\n'),
    },
  ];
}
