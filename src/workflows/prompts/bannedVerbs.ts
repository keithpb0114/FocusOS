/**
 * 最小可执行步骤（MicroStep）抽象动词禁用词表与检测规则（独立文件，便于高频调优）
 * 严格对应 docs/v0.1/decomposition-workflow.md §五 最小可执行步骤硬性质检标准。
 */

/**
 * 10 个核心禁用抽象动词（按长度降序排列以优先匹配长词组）
 */
export const CORE_BANNED_ABSTRACT_VERBS = [
  '理清思路',
  '做好准备',
  '思考',
  '研究',
  '学习',
  '了解',
  '优化',
  '完善',
  '准备',
  '调研',
] as const;

export type BannedAbstractVerb = (typeof CORE_BANNED_ABSTRACT_VERBS)[number];

/**
 * 常见起手前置修饰语（如“先思考”“再认真研究一下”“进一步优化”）
 */
export const OPTIONAL_PREFIX_MODIFIERS = [
  '进一步',
  '尝试着',
  '尝试',
  '试着',
  '继续',
  '深入',
  '仔细',
  '简单',
  '初步',
  '重新',
  '认真',
  '好好',
  '稍微',
  '快速',
  '抽空',
  '顺便',
  '尽快',
  '开始',
  '动手',
  '接着',
  '然后',
  '可以',
  '请',
  '先',
  '再',
  '去',
] as const;

const ADVERBIAL_MODIFIERS = new Set<string>([
  '进一步',
  '深入',
  '仔细',
  '简单',
  '初步',
  '重新',
  '认真',
  '好好',
  '稍微',
  '快速',
]);

/**
 * 推荐使用的具体可观测物理动作动词示例
 */
export const PHYSICAL_ACTION_VERBS = [
  '打开',
  '新建',
  '创建',
  '写下',
  '写出',
  '列出',
  '复制',
  '粘贴',
  '搜索',
  '检索',
  '下载',
  '截图',
  '填入',
  '填写',
  '发送',
  '回复',
  '保存',
  '导出',
  '重命名',
  '删除',
  '移动',
  '整理',
  '归类',
  '摘抄',
  '朗读',
  '录制',
  '打印',
  '勾选',
  '标记',
  '拨打',
  '预约',
  '擦拭',
  '收走',
] as const;

export interface BannedVerbDetectionResult {
  isBanned: boolean;
  matchedVerb: BannedAbstractVerb | null;
  reason: string | null;
}

const CN_NUMBER_PATTERN = '[一二三四五六七八九十百千万两]+';
const CIRCLED_NUMBER_PATTERN = '[①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳]';
const LEADING_LIST_MARKER_RE = new RegExp(
  `^(?:\\s*(?:[-*•·]+|step\\s*\\d+\\s*(?:[:：.)、.]|\\s+)|第\\s*(?:\\d+|${CN_NUMBER_PATTERN})\\s*步\\s*[:：.)、.]?|[（(\\[【]\\s*(?:\\d+|${CN_NUMBER_PATTERN})\\s*[)）\\]】]|(?:\\d+|${CN_NUMBER_PATTERN})\\s*[.)、.:：]|${CIRCLED_NUMBER_PATTERN})\\s*)+`,
  'i',
);

const DURATION_NUMBER_OR_RANGE =
  '(?:\\d+(?:\\s*[-~～到至]\\s*\\d+)?|[一二三四五六七八九十两半]+(?:\\s*[-~～到至]\\s*[一二三四五六七八九十两半]+)?)';
const TIME_DURATION_LEAD_RE = new RegExp(
  `^(?:(?:花|用|在)\\s*${DURATION_NUMBER_OR_RANGE}\\s*分钟(?:之内|内|左右|时间|来)?|${DURATION_NUMBER_OR_RANGE}\\s*分钟(?:之内|内))\\s*`,
);

const QU_SAFE_NOUN_RE =
  /^(?:(?:学习|研究|调研)(?:室|所|院|组|区|角|厅|馆|中心|基地|群|网站|官网|平台|页面)|(?:准备|研究|学习|调研|优化|完善)(?:好|完|中|过|前|后|用|使用|提交|上交|发布|打印)?的)/;

const SORTED_MODIFIERS = [...OPTIONAL_PREFIX_MODIFIERS].sort((a, b) => b.length - a.length);
const SORTED_BANNED_VERBS = [...CORE_BANNED_ABSTRACT_VERBS].sort((a, b) => b.length - a.length);
const PREPARING_PHRASE_RE = /^(?:做好.{0,12}准备|做(?:一下|一点|些)?准备)/;

/**
 * 剥离序号前缀、时长引导词与起手抽象修饰词至不动点，保留真正的起始动作短语。
 * 若句首本身以具体物理动词（如“打开”“新建”“复制”）或“去+地点/定语名词”（如“去学习室”“去准备好的文件夹”）开头，
 * 则不会命中前置剥离，从而避免误杀合法物理动作。
 */
function extractLeadingActionPhrase(stepTitle: string): string {
  let phrase = stepTitle.trim().replace(LEADING_LIST_MARKER_RE, '').trim();

  let changed = true;
  while (changed) {
    changed = false;

    const afterDuration = phrase.replace(TIME_DURATION_LEAD_RE, '').trimStart();
    if (afterDuration !== phrase && afterDuration.length > 0) {
      phrase = afterDuration;
      changed = true;
      continue;
    }

    for (const modifier of SORTED_MODIFIERS) {
      if (phrase.startsWith(modifier)) {
        let rest = phrase.slice(modifier.length).trimStart();
        if (rest.length === 0) {
          continue;
        }
        if (modifier === '去' && QU_SAFE_NOUN_RE.test(rest)) {
          continue;
        }
        if (ADVERBIAL_MODIFIERS.has(modifier) && rest.startsWith('地')) {
          const afterDe = rest.slice(1).trimStart();
          if (afterDe.length > 0) {
            rest = afterDe;
          }
        }
        phrase = rest;
        changed = true;
        break;
      }
    }
  }

  return phrase;
}

/**
 * 检测最小步骤标题是否以禁用抽象动词（含前置修饰语起手变体）开头。
 */
export function detectBannedAbstractVerb(stepTitle: string): BannedVerbDetectionResult {
  const trimmed = stepTitle.trim();
  if (trimmed.length === 0) {
    return {
      isBanned: false,
      matchedVerb: null,
      reason: null,
    };
  }

  const leadingPhrase = extractLeadingActionPhrase(trimmed);

  for (const verb of SORTED_BANNED_VERBS) {
    if (leadingPhrase.startsWith(verb)) {
      return {
        isBanned: true,
        matchedVerb: verb,
        reason: `步骤「${trimmed}」以抽象动词「${verb}」起手，请改写为具体可观测的物理动作（如：打开、新建、写下、搜索、复制、发送）。`,
      };
    }
  }

  if (PREPARING_PHRASE_RE.test(leadingPhrase)) {
    return {
      isBanned: true,
      matchedVerb: '做好准备',
      reason: `步骤「${trimmed}」以抽象表述「做好准备」起手，请改写为具体可观测的物理动作（如：打开、新建、写下、列出）。`,
    };
  }

  return {
    isBanned: false,
    matchedVerb: null,
    reason: null,
  };
}

/**
 * 供 Prompt 拼接的最小步骤 4 维质检与禁用词表约束文本
 */
export const BANNED_VERB_PROMPT_RULES = [
  '【最小步骤 4 维硬性质检标准】',
  `1. 物理动作性：必须以具体、可观测的物理动词开头（推荐：${PHYSICAL_ACTION_VERBS.slice(0, 14).join('、')}）。`,
  `2. 严禁使用以下抽象动词开头（含“先/再/去/继续/深入/进一步/简单/认真+抽象词”变体）：${CORE_BANNED_ABSTRACT_VERBS.join('、')}。`,
  '3. 极低启动门槛：单步预计耗时 5–15 分钟（拆分微动作时 2–5 分钟），一眼能看到终点。',
  '4. 无前置重大决策且有明确完成感：工具/范围/数量尽量直接给出默认建议，完成后可直接勾选。',
].join('\n');
