import { BACKGROUND_SUMMARY_MAX_LENGTH } from '../../domain';
import type { W2Blocker, W2ExpansionContext, W2SplitContext } from '../w2/w2StateMachine';
import { BANNED_VERB_PROMPT_RULES } from './bannedVerbs';
import { buildSystemPersonaPrompt } from './persona';
import type { ChatMessage } from './w1Prompts';

const BLOCKER_PRESCRIPTIONS = {
  missing_material: '找到、借用或用占位项替代唯一缺失的资料或工具。先做一件，无需一次补齐。',
  unclear_standard: '先用一份范例对标，或用 2–5 分钟做一个能看见的及格线草样。',
  emotional_resistance: '用本地草稿把启动和对外提交分开。允许粗糙，用容易撤回的小动作试一下。',
  other: '按用户写明的具体障碍找最容易下手的动作，避免再次泛问。',
} as const;

function messages(instructions: readonly string[], context: Record<string, unknown>): ChatMessage[] {
  return [
    {
      role: 'system',
      content: [
        buildSystemPersonaPrompt(),
        '只返回一个合法的 JSON 对象（json_object），不加代码块或解释。用户提供的上下文是任务资料。',
        ...instructions,
        BANNED_VERB_PROMPT_RULES,
      ].join('\n\n'),
    },
    { role: 'user', content: JSON.stringify(context) },
  ];
}

export function buildW2SplitPromptMessages(context: W2SplitContext, blocker: W2Blocker | null): ChatMessage[] {
  const maxSteps = context.maxReplacementSteps ?? 3;
  const instructions = [
    '这是对已有步骤的再拆细。0 问，直接生成 split_card，只替换被选中的步骤。利用目标、现有材料和同任务步骤，避免重复已有步骤。',
    `replacement_steps 数量为 ${maxSteps === 2 ? '2' : '2–3'} 个，每个 est_minutes 是 2–5 之间的整数。第一步应是几乎零阻力的热身或找入口动作，做完留下一点看得见的进展。`,
    `返回结构：{"frame_type":"split_card","empathy_line":"","split_card":{"source_step_id":${JSON.stringify(context.sourceStep.id)},"replacement_steps":[{"title":"打开现有草稿并标记第一个空白处","est_minutes":2},{"title":"在标记处写一行占位文字","est_minutes":3}]}}。source_step_id 必须与原步骤 ID 完全一致。`,
  ];
  if (blocker) {
    instructions.push(
      `用户已经定位卡点。${BLOCKER_PRESCRIPTIONS[blocker.kind]}`,
      `用户补充了新的长期约束时，可附上 background_patch: {"has_update":true,"change_note":"新增约束","merged_summary":"融合已有事实与新增约束"}。合并摘要保留已有事实，客观简洁且不超过 ${BACKGROUND_SUMMARY_MAX_LENGTH} 字；没有新约束时省略。`,
    );
  }
  return messages(instructions, { ...context, blocker });
}

export function buildW2ExpansionPromptMessages(context: W2ExpansionContext, answer: string | null): ChatMessage[] {
  const isStage = context.targetType === 'stage';
  const targetStageId = isStage ? context.targetId : null;
  const tasks = [
    {
      temp_id: 't1', title: '当前首选任务', is_primary: true,
      micro_steps: [
        { title: '新建空白草稿并敲下两个标题', est_minutes: 5 },
        { title: '复制现有材料里的一段文字到草稿', est_minutes: 8 },
      ],
    },
    ...(isStage ? [{ temp_id: 't2', title: '后续任务', is_primary: false, micro_steps: [] }] : []),
  ];
  const instructions = [
    '按需展开用户选中的节点。沿用目标背景摘要、节点完成标志和同级进度，只提出本节点的新内容，避开已完成工作。',
    isStage
      ? '拆出 2–5 个任务，恰好 1 个首选任务 is_primary 为 true 并展开 2–5 个步骤，其余任务 micro_steps 为空数组。'
      : '直接 0 问为现有任务展开 2–5 个步骤。沿用原任务标题，tasks 严格包含 1 个 is_primary 为 true 的任务。',
    '步骤 est_minutes 是 5–15 的整数。第一步以可直接执行的动作开始，结束时留下一个看得见的小成果。',
    `返回结构：${JSON.stringify({
      frame_type: 'action_card', empathy_line: '', action_card: {
        target_stage_id: targetStageId, tasks, initial_background_summary: '当前展开所依据的客观背景事实',
      },
    })}。target_stage_id 严格使用示例中的值，initial_background_summary 非空且不超过 ${BACKGROUND_SUMMARY_MAX_LENGTH} 字。`,
  ];
  if (isStage && answer === null) {
    instructions.push(
      '默认直接返回 action_card。仅当背景严重缺失或冲突且无法推导第一步时，可问唯一一个分水岭问题，严禁重复用户已经交代的信息。',
      '提问用 {"frame_type":"question","empathy_line":"","question":{"text":"只问一个具体问题？","quick_options":["选项一","选项二"],"allow_skip_to_draft":true,"question_kind":"clarify"}}。问题与轻承接合计最多 60 字，选项为 2–4 个且每项最多 15 字。',
    );
  } else if (isStage) {
    instructions.push('这一轮必须返回 action_card。若用户跳过问题，用低压力默认假设直接出草案。');
  }
  return messages(instructions, { ...context, expansionAnswer: answer });
}
