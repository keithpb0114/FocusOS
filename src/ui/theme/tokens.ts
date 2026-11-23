import type {
  GoalStatus,
  MicroStepStatus,
  ScheduleBlockStatus,
  SlotType,
  StageStatus,
  TaskStatus,
  W1Mode,
} from '../../domain';

export const SLOT_LABELS: Record<SlotType, string> = {
  morning: '上午',
  afternoon: '下午',
  evening: '晚上',
  custom: '自定义时段',
};

export const GOAL_STATUS_LABELS: Record<GoalStatus, string> = {
  active: '进行中',
  completed: '已完成',
  paused: '已暂停',
};

export const STAGE_STATUS_LABELS: Record<StageStatus, string> = {
  unexpanded: '未拆解',
  active: '主攻阶段',
  completed: '已完成',
};

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  pending_split: '待拆解',
  active: '进行中',
  completed: '已完成',
};

export const MICRO_STEP_STATUS_LABELS: Record<MicroStepStatus, string> = {
  todo: '待开始',
  running: '进行中',
  paused: '已暂停',
  completed: '已完成',
};

export const SCHEDULE_STATUS_LABELS: Record<ScheduleBlockStatus, string> = {
  scheduled: '待进行',
  completed: '已完成',
};

export interface W1ModeMeta {
  mode: W1Mode;
  title: string;
  subtitle: string;
  openingPrompt: string;
  inputPlaceholder: string;
}

export const W1_MODE_META: Record<W1Mode, W1ModeMeta> = {
  long_term_goal: {
    mode: 'long_term_goal',
    title: '长期大目标',
    subtitle: '先定 2–5 个阶段骨架，再拆当下最想推进的那一块',
    openingPrompt: '说说你心里那个想做但一直觉得很大、无从下手的长期目标吧，不用想得太完美。',
    inputPlaceholder: '写下你想推进的长期目标，例如：两个月内做出个人作品集网站',
  },
  single_task: {
    mode: 'single_task',
    title: '眼前一件事',
    subtitle: '跳过大目标，1–2 问直奔今天就能动手的第一小步',
    openingPrompt: '眼前最想解决哪一件事？简单写一两句，我们直接把它缩成可动手的小步。',
    inputPlaceholder: '写下今天要处理的具体事情，例如：给客户发周度沟通邮件',
  },
  brain_dump: {
    mode: 'brain_dump',
    title: '脑子很乱先理头绪',
    subtitle: '先把杂念倒出来，帮你挑出今天最想卸下的那 1 件事',
    openingPrompt: '把脑子里此刻最烦或最乱的几件事随便倒出来，不用讲顺序和逻辑。',
    inputPlaceholder: '随便写下几件压在心头的事，例如：周报没写、房间很乱、还要约牙医',
  },
};

export const CALM_SURFACE_CLASSES = {
  card: 'bg-white border border-[#E7E5E0] rounded-2xl',
  softPanel: 'bg-[#F5F3EE] border border-[#E7E5E0] rounded-2xl',
  primaryButton:
    'bg-[#4F7A65] text-white hover:bg-[#416755] disabled:bg-[#C8D4CE] disabled:text-white/90 disabled:cursor-not-allowed transition-colors rounded-xl',
  secondaryButton:
    'bg-white border border-[#E7E5E0] text-slate-700 hover:bg-[#F5F3EE] disabled:opacity-60 disabled:cursor-not-allowed transition-colors rounded-xl',
  gentleNotice:
    'bg-[#FEF7EA] border border-[#FDE68A] text-[#92400E] rounded-xl',
  sageBadge:
    'bg-[#EBF3EE] text-[#355A48] rounded-full px-2.5 py-0.5 text-xs font-medium',
  neutralBadge:
    'bg-[#F1EFEA] text-slate-600 rounded-full px-2.5 py-0.5 text-xs font-medium',
  input:
    'w-full rounded-xl border border-[#E7E5E0] bg-white px-3.5 py-2.5 text-sm text-slate-800 placeholder:text-slate-400 focus:border-[#4F7A65] focus:outline-none focus:ring-2 focus:ring-[#4F7A65]/15',
} as const;
