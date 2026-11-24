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
  resumeInMode?: boolean;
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
  '    "allow_skip_to_draft": true,',
  '    "question_kind": "clarify",',
  '    "suggested_mode_switch": null',
  '  }',
  '}',
  '约束：',
  '1. 每轮严格只问 1 个问题，严禁并列多个问题。',
  '2. empathy_line.trim().length + question.text.trim().length 必须 <= 60 字。',
  '3. quick_options 为 2–4 项不同选项，每项非空且 <= 15 字。clarify 可含贴合语境的兜底选项。',
  '4. question_kind 为 clarify 或 pick_one。pick_one 的选项必须全部是具体待办事项短语。',
  '5. suggested_mode_switch 默认为 null，只有建议用户更换模式时填写 long_term_goal 或 single_task。',
].join('\n');

const FIRST_STEP_DECISION = [
  '先从本轮输入、用户历史、脑乱背景和选定事项扫描三个槽位：① 交付物或终点；② 现有基础或当前卡点；③ 截止、单次可用时间等现实边界。',
  '现实边界允许缺省。用户未提及且属于自发事务时，按单次 15–30 分钟、先做最小可用版本推导，无需补问截止日。',
  '只要能推导一个合理且 5–15 分钟能上手的第一步，首轮也应直接 0 问出确认卡。',
  '仅当某个未知事实会让第一步走向截然不同的起步路径时，只问那个最影响起步的唯一分水岭问题。严禁重复追问用户在当前输入、历史消息或脑乱背景中已经说过的时间、材料、状态等事实。',
].join('\n');

const PICK_ONE_INSTRUCTION = [
  '在 pick_one 帧中，将用户提到的事项提炼成 2–4 条具体待办短语，直接问“如果今天只能先卸下其中一件，你最想先碰哪一件？”。',
  '若用户只提到 1 件事，就给出这件事的两种具体切入事项。每项最多 15 字；禁止把“没有了”“想不起来”“还有其他”“随便”之类的对话用语当待办。',
].join('\n');

const W1_ICEBREAKER_PRESCRIPTIONS = [
  '【小而可见的成果】每一步都以具体物理动词起手，写清做到哪里就能停。完成第一步后应看得到一个小成果。按用户的卡点选择处方：',
  '1. 空白页启动恐惧：搭丑架子或搬运现成块。正例：新建草稿，敲下 3 个临时小标题。反例：打开编辑器写完第一章。',
  '2. 前置材料缺失：归拢 1 份必需材料即可形成进展。正例：建暂存文件夹，下载并放入 1 份必需凭证。反例：搜集全部相关材料并整理。',
  '3. 体量庞大：用物理边界或数量封顶抽样。正例：只打开左侧抽屉，挑出 5 张废纸。反例：把全屋物品分类归档。',
  '4. 情绪抗拒：在本地备忘录写不发出的脱敏草稿，把组织语言与发送分开。正例：打开便笺写 2 句现状说明，先保存在本地。反例：打开聊天框立即发出正式解释。',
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
  '2. 恰好 1 个阶段设置 recommended_first: true（默认推荐第 1 阶段为主攻阶段）。',
  '3. 严禁在 skeleton_card 或 stages 内出现 tasks 或 micro_steps 字段（不可泄露下层细节）。',
].join('\n');

function buildActionCardJsonSpec(mode: W1Mode, targetStageId: string | null): string {
  const isLongTerm = mode === 'long_term_goal';
  const taskCountRule = isLongTerm
    ? '1. tasks 数量严格为 2–5 个，聚焦当前主攻阶段；恰好 1 个任务设置 is_primary: true 并包含 2–5 个 micro_steps，其余任务的 micro_steps 为空数组 []。target_stage_id 必须等于选中的阶段 ID。'
    : '1. tasks 数量严格为 1 个（眼前一件事直奔落地）；该任务设置 is_primary: true 并包含 2–5 个 micro_steps，target_stage_id 设为 null。';

  return [
    '输出严格 JSON 对象（json_object），格式如下：',
    '{',
    '  "frame_type": "action_card",',
    '  "empathy_line": "",',
    '  "action_card": {',
    `    "target_stage_id": ${JSON.stringify(targetStageId)},`,
    '    "tasks": [',
    '      {',
    '        "temp_id": "t1",',
    '        "title": "首要任务标题",',
    '        "is_primary": true,',
    '        "micro_steps": [',
    '          { "title": "具体物理动词开头的最小步骤", "est_minutes": 5 },',
    '          { "title": "下一步具体物理动词动作", "est_minutes": 8 }',
    '        ]',
    ...(isLongTerm ? [
      '      },',
      '      { "temp_id": "t2", "title": "后续任务标题", "is_primary": false, "micro_steps": [] }',
    ] : ['      }']),
    '    ],',
    `    "initial_background_summary": "客观精炼的目标背景摘要（<= ${BACKGROUND_SUMMARY_MAX_LENGTH} 字）"`,
    '  }',
    '}',
    '约束：',
    taskCountRule,
    '2. 每条 micro_step.est_minutes 必须为 5–15 的整数。',
    `3. initial_background_summary 非空且长度 <= ${BACKGROUND_SUMMARY_MAX_LENGTH} 字，客观记录目标、时间节点、现状与约束。`,
    '',
    BANNED_VERB_PROMPT_RULES,
    W1_ICEBREAKER_PRESCRIPTIONS,
  ].join('\n');
}

function buildStageInstruction(input: W1PromptBuildInput): string {
  const { mode, promptStage, qaRound, forceDraft } = input;

  switch (promptStage) {
    case 'dump_calm': {
      if (qaRound >= 1) {
        return [
          '当前处于【模式3 · 脑子很乱先理头绪（DumpCalm 第 2 轮收敛）】。',
          '这一轮必须返回 question_kind: "pick_one"。',
          PICK_ONE_INSTRUCTION,
          QUESTION_JSON_SPEC,
        ].join('\n\n');
      }
      return [
        '当前处于【模式3 · 脑子很乱先理头绪（DumpCalm 第 1 轮）】。',
        '用户首轮已说出至少 2 件具体事项时，直接按 pick_one 提炼并邀请选一件。只倾诉情绪或无法识别事项时，使用 question_kind: "clarify"，轻承接后用一个简短问题邀请说出最烦的 1–2 件事。',
        '严禁此时做长篇规划或直接拆一大堆任务。',
        PICK_ONE_INSTRUCTION,
        QUESTION_JSON_SPEC,
      ].join('\n\n');
    }

    case 'pick_one': {
      return [
        '当前处于【模式3 · 选定 1 件事（PickOne）】。',
        '这一轮必须返回 question_kind: "pick_one"。',
        PICK_ONE_INSTRUCTION,
        QUESTION_JSON_SPEC,
      ].join('\n\n');
    }

    case 'goal_stage_qa': {
      const roundLabel = qaRound + 1;
      return [
        `当前处于【模式1 · 长期大目标阶段前问答（GoalStageQA 第 ${roundLabel}/3 问）】。`,
        FIRST_STEP_DECISION,
        '若事项明显只是可一次完成的单件杂事，可用 question 建议切换至 single_task，由用户自行决定。',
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
        FIRST_STEP_DECISION,
        `【优先返回（0 问直出行动卡）】\n${buildActionCardJsonSpec(mode, input.skeletonContext?.selected_stage_temp_id ?? null)}`,
        `【可选返回（仅明显缺前提时问 1 题）】\n${QUESTION_JSON_SPEC}`,
      ].join('\n\n');
    }

    case 'task_quick_qa': {
      const roundLabel = qaRound + 1;
      return [
        `当前处于【模式2 · 眼前一件事快问（TaskQuickQA 第 ${roundLabel}/2 问）】。`,
        FIRST_STEP_DECISION,
        '若事项明显需要多个长期阶段，可用 question 建议切换至 long_term_goal，由用户自行决定。',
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

  if (input.resumeInMode) {
    messages.push({ role: 'user', content: '请沿用上面的用户信息，按现在选择的模式继续。' });
  } else if (input.userInput && input.userInput.trim().length > 0) {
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
