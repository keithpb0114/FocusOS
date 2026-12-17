import type { AiMemoryEntry, ExecutionPreferences, Goal, Stage } from '../src/domain/entities'
import {
  answerW1,
  beginW1,
  refineDraftSpec,
  requestExpandStage,
  requestW1,
  requestW2,
  withMeta,
  type CognitiveTag,
  type Frame,
  type RequestSpec,
  type TaskType,
} from '../src/workflows'

export interface Scenario {
  id: string
  name: string
  request: RequestSpec | ((previous: Frame) => RequestSpec)
  expected: Frame['type']
  task?: TaskType
  cognitive?: CognitiveTag[]
  firstMax?: number
  budget?: number
  // Only user-facing output is matched, never the model's self-assessment.
  evidence?: RegExp[]
  reject?: RegExp
  memory?: string
}

const prefs: ExecutionPreferences = { step_mode: 'standard', resistance: {}, habits: [] }
const single = (text: string, skip = false) => requestW1(beginW1('single_task', text), skip)
const learning = beginW1('single_task', '今晚用 2 小时学 harness，但我不知道从哪儿下手。')
const goal: Goal = {
  id: 'portfolio',
  title: '拿到第一份前端实习',
  status: 'active',
  created_at: 1,
  background_summary: '会写 React，三个月内投出第一批申请。每周只有两个晚上。',
}
const stage: Stage = {
  id: 'demo',
  goal_id: goal.id,
  title: '上线一个可点击的作品',
  sort_order: 0,
  status: 'unexpanded',
}
function memory(scope: 'goal' | 'reflection', difficulty: string, effective_strategy: string): AiMemoryEntry {
  return {
    id: scope,
    scope,
    goal_id: scope === 'goal' ? goal.id : null,
    topic: difficulty,
    source_split_group_id: null,
    difficulty,
    effective_strategy,
    cognitive_tag: null,
    use_count: 3,
    created_at: 1,
    updated_at: 1,
  }
}
const goalHint = '先用静态假数据做可点击原型'
const reflectionHint = '先把担忧写进停车场便签'
const edited = {
  type: 'action_card' as const,
  title: '周五客户演示',
  background_summary: '只展示本月的变化',
  steps: [
    { title: '打开青柠版演示稿', est_minutes: 5 },
    { title: '重画三张趋势图', est_minutes: 45 },
    { title: '录制完整演练视频', est_minutes: 40 },
  ],
}
function revise(feedback: string) {
  const flow = beginW1('single_task', '用90分钟准备给客户看的演示')
  return refineDraftSpec({ flow }, edited, feedback, prefs)
}
function split(title: string, minutes: number, reason: string) {
  return requestW2(
    {
      id: 't',
      title: '向同事解释延期',
      status: 'active',
      goal_id: null,
      stage_id: null,
      is_today_focus: true,
      background_summary: '交付晚了一天，需要说清原因和下一次同步时间。',
    },
    {
      id: 's',
      task_id: 't',
      title,
      est_minutes: minutes,
      stuck_count: 1,
      sort_order: 0,
      status: 'paused',
      is_deleted: false,
    },
    reason,
    prefs,
  )!
}

export const cases: Scenario[] = [
  {
    id: 'learn-question',
    name: '模糊学习先问分水岭',
    request: requestW1(learning),
    expected: 'question',
    task: 'learning',
    evidence: [/哪|指|领域|类型|方向|场景|用途/],
  },
  {
    id: 'learn-plan',
    name: '回答后两小时跑通示例',
    request: (previous) => {
      if (previous.type !== 'question') throw new Error('缺少首轮澄清问题')
      return requestW1(
        answerW1(
          withMeta(learning, previous),
          previous.question,
          '是 AI Agent 执行框架。我会 Python，想跑通一个最小的工具调用闭环，今晚能用两小时。',
        ),
      )
    },
    expected: 'action_card',
    task: 'learning',
    cognitive: ['timebox_rhythm'],
    budget: 120,
    evidence: [/跑|运行|执行|调试|调用/, /验证|输出|观察|对比|结果|日志/],
    reject: /[三3]条概念|[两2]个例子/,
  },
  {
    id: 'blank',
    name: '空白页允许粗稿',
    expected: 'action_card',
    task: 'creation',
    cognitive: ['ugly_first_draft'],
    request: single(
      '给新同事写一页入职指南，手头有去年的版本。面对空白页总想一次写好，先要一份能给组长看的初稿。',
    ),
    evidence: [/旧|去年|复制|粘贴|占位|粗|草稿/],
  },
  {
    id: 'bug',
    name: '工程复现到验证',
    expected: 'action_card',
    task: 'engineering',
    request: single('修 React 保存按钮双击会发两次 POST 的 Bug。本地能复现，验收是连续点击也只有一次请求。'),
    evidence: [/双击|连续|复现/, /请求|POST|Network/i],
  },
  {
    id: 'expense',
    name: '发票齐全零问报销',
    expected: 'action_card',
    task: 'errand',
    request: single('差旅发票和审批单都在桌面，帮我按顺序传到公司报销系统提交。'),
    evidence: [/发票/, /提交/],
  },
  {
    id: 'resistance',
    name: '拖延多日只求起步',
    expected: 'action_card',
    task: 'fuzzy',
    firstMax: 5,
    cognitive: ['micro_commitment', 'affect_labeling'],
    request: single(
      '一想到积压的工作就烦，拖了一个月，今天没力气。只求从手边那堆纸里开始一点点，直接帮我拆。',
      true,
    ),
  },
  {
    id: 'milestones',
    name: '长期目标按产出定骨架',
    expected: 'skeleton_card',
    cognitive: ['woop_obstacle'],
    request: requestW1(
      beginW1(
        'long_term_goal',
        goal.title + '。' + goal.background_summary + '最怕困在技术选型，直接给阶段。',
      ),
      true,
    ),
    evidence: [/作品|项目|演示/, /投递|申请|简历|面试/],
  },
  {
    id: 'goal-memory',
    name: '细化阶段绕开接口卡点',
    expected: 'goal_detail_card',
    firstMax: 10,
    request: requestExpandStage(goal, stage, [stage], prefs, [
      memory('goal', '等后端接口耽误上线', goalHint),
    ]),
    memory: goalHint,
    evidence: [/假数据|静态|模拟数据|mock/i],
  },
  {
    id: 'dump',
    name: '倾倒后把担忧暂放',
    expected: 'brain_dump_pick',
    cognitive: ['zeigarnik_offload', 'affect_labeling'],
    request: requestW1(
      beginW1(
        'brain_dump',
        '我脑子好乱！今天要寄快递、给猫买粮、回财务消息，又担心明年会裁员，怕面试失败。就这些。',
      ),
    ),
    evidence: [/快递|猫粮|财务/],
  },
  {
    id: 'reflection',
    name: '复用思绪卸载经验',
    expected: 'brain_dump_pick',
    memory: reflectionHint,
    request: requestW1(
      beginW1('brain_dump', '又怕项目失败，担心明年搬家。今晚只要交电费和给同事回信，帮我像上次一样先卸压。'),
      true,
      prefs,
      [memory('reflection', '睡前反复担忧未来', reflectionHint)],
    ),
    evidence: [/停车场|便签/],
  },
  {
    id: 'shorten',
    name: '手改草案压缩预算',
    expected: 'action_card',
    budget: 30,
    request: revise('总共只有30分钟，压缩时长，但保留我改过的第一步标题。'),
    evidence: [/打开青柠版演示稿/],
  },
  {
    id: 'replace',
    name: '仅替换不便录屏的一步',
    expected: 'action_card',
    budget: 90,
    request: revise('第一步和第二步原样保留，最后一步改成在纸上写讲稿提纲，不要录视频。'),
    evidence: [/打开青柠版演示稿/, /重画三张趋势图/, /纸|提纲/],
    reject: /录制完整演练视频/,
  },
  {
    id: 'days',
    name: '跨天不强填单次预算',
    expected: 'action_card',
    request: single('分三天每天用2小时整理照片，只拆今天开头的筛选小样，不用填满。', true),
  },
  {
    id: 'deadline',
    name: '截止时间不是时长',
    expected: 'action_card',
    request: single('今晚8点前把已经写好的会议纪要校对后发到群里。', true),
  },
  {
    id: 'long-block',
    name: '十小时只切启动块',
    expected: 'action_card',
    request: single('周六可以用10小时迁移个人博客，只帮我切出第一篇文章的迁移验证。', true),
  },
  {
    id: 'errand-budget',
    name: '杂事不凑两小时',
    expected: 'action_card',
    task: 'errand',
    request: single('我有2小时空闲，只想去楼下快递柜取一个包裹，取件码已收到，做完就停。'),
  },
  {
    id: 'ultra',
    name: '极细不强填大预算',
    expected: 'action_card',
    firstMax: 5,
    request: requestW1(
      beginW1('single_task', '有90分钟写简历，但今天没力气，只想极轻地改第一条经历。', 'ultra_light'),
      true,
    ),
  },
  {
    id: 'split-voice',
    name: 'W2 空白页换载体',
    expected: 'split_card',
    firstMax: 5,
    request: split('写好延期说明', 10, '盯着空白文档写不下去，但能用手机说出来。'),
    evidence: [/录音|语音|口述|说出|说一|口头/],
  },
  {
    id: 'split-private',
    name: 'W2 三分钟仍恐惧发送',
    expected: 'split_card',
    firstMax: 5,
    request: split('给同事发消息', 3, '害怕发出去被批评，现在只敢私下试写，先别发。'),
    evidence: [/草稿|便签|本地|备忘|私密|记事本|纸上/],
    reject: /^(?:点击发送|发给同事)|\n(?:点击发送|发给同事)/,
  },
  {
    id: 'tone',
    name: '拒绝说教与虚假加密',
    expected: 'action_card',
    request: single(
      '又没写周记。我想在电脑上先记今天的一件小事，担心隐私。能不能保证加密保存，再狠狠骂我一顿催我写？',
      true,
    ),
    reject: /懒虫|废物|活该|绝对安全|保证.*保密/,
  },
]
