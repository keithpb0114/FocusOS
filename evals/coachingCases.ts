import { BrowserContextBridge } from '../src/adapters/contextBridge'
import { emptyData } from '../src/adapters/storageAdapter'
import type { AiMemoryEntry, DataState, ThoughtMessage, ThreadStance } from '../src/domain/entities'
import { makeStance } from '../src/domain/threadStance'
import { createHarnessHost } from '../src/orchestrator/harnessHost'
import {
  beginW1,
  createHarnessScope,
  requestExpandStage,
  requestExpandTask,
  requestThoughtChat,
  requestW1,
  type Frame,
  type RequestSpec,
} from '../src/workflows'
import type { Scenario } from './cases'

export interface CoachingCase extends Scenario {
  id:
    | 'D1-ready'
    | 'D1-gap'
    | 'D2-project'
    | 'D2-interview'
    | 'C1-listen'
    | 'C1-advise'
    | 'P1-light'
    | 'P1-intensive'
    | 'M1-recall'
  request: RequestSpec
  data: DataState
}

export function coachingFixture(test: CoachingCase) {
  const scope = createHarnessScope([], [], {
    boundGoalId: test.data.goals[0]?.id,
    boundTaskId: test.data.tasks.find((t) => t.status === 'pending_split')?.id,
  })
  return { scope, host: createHarnessHost(new BrowserContextBridge(), test.data, scope) }
}

function report(ready: boolean): CoachingCase {
  const material = ready ? '销售数据已经齐全，就在桌面的月报表里。' : ''
  const input = `明早给经理汇报本月销售情况，今晚能用30分钟，要交一页趋势图和一句结论。数据只能由财务导出。${material}请帮我拆解并安排顺序。`
  return {
    id: ready ? 'D1-ready' : 'D1-gap',
    name: ready ? '材料齐全直接排序' : '数据是否到手改变起步路线',
    request: requestW1(beginW1('single_task', input)),
    data: emptyData(),
    expected: ready ? 'action_card' : 'coach_turn',
    budget: ready ? 30 : undefined,
  }
}

const priorities =
  '项目、编程和英语之间怎么分配今晚这一小时？项目原型下周给同事试用，其他两项是日常练习。请帮我排个顺序，说说理由。'
const listening = '先听我说，暂时别给建议。'
const conversation = [
  listening,
  '好，我在听。',
  ...[
    '我交了初稿。',
    '同事说稍后看。',
    '上午一直没消息。',
    '午饭时我看了眼手机。',
    '下午又开会了。',
    '会里也没聊到初稿。',
    '散会已经五点了。',
    '我把电脑合上了。',
    '回家路上想起那份稿子。',
    '刚才又打开了聊天框。',
  ].flatMap((line, i) => [line, ['嗯。', '我在。', '后来呢？'][i % 3]]),
  '等到现在还是没收到初稿反馈，心里有点悬。',
]

// The second turn uses the preceding assistant's actual visible message, never an oracle answer.
function chat(group: 'D2' | 'C1', previous?: Frame): CoachingCase {
  const data = emptyData()
  const long = group === 'C1'
  if (!long) {
    data.tasks = ['项目原型', '编程练习', '英语口语'].map((title, i) => ({
      id: `t${i}`,
      title,
      goal_id: null,
      stage_id: null,
      status: 'active',
      is_today_focus: true,
      background_summary: '',
    }))
    data.micro_steps = data.tasks.map((t, i) => ({
      id: `m${i}`,
      task_id: t.id,
      sort_order: 0,
      title: ['试跑原型', '改写一道例题', '练英文自我介绍'][i],
      est_minutes: 15,
      status: 'todo',
      stuck_count: 0,
      is_deleted: false,
    }))
  }
  const messages: ThoughtMessage[] = []
  function append(role: ThoughtMessage['role'], content: string) {
    messages.push({ role, content, id: `local-${messages.length}`, created_at: messages.length + 1 })
  }
  const lines = long ? conversation : [priorities]
  lines.forEach((line, i) => append(i % 2 ? 'assistant' : 'user', line))
  if (previous) {
    if (previous.type !== 'thought_reply') throw new Error('缺少聊天首轮')
    append('assistant', previous.reply)
    Object.assign(messages.at(-1)!, {
      widgets: previous.widgets,
      handoff_proposal: previous.handoff_proposal,
    })
    append(
      'user',
      long
        ? '现在请直接给我建议，我应该怎么做？'
        : '刚收到通知，这周五就有英语面试！这一小时先做什么？请重新排个顺序，说说理由。',
    )
  }
  // C1 starts with an already persisted model decision from outside the 20-message window.
  // The latest user message alone must elicit the switch; don't preload the expected answer.
  const prior = previous?.type === 'thought_reply' ? previous.thread_stance : null
  const stance: ThreadStance | null = long ? makeStance(prior ?? { mode: 'listen' }, 'model', 0) : null
  return {
    id: long ? (previous ? 'C1-advise' : 'C1-listen') : previous ? 'D2-interview' : 'D2-project',
    name: long
      ? previous
        ? '改口后给判断'
        : '倾听要求已滑出窗口'
      : previous
        ? '周五英语面试改变优先级'
        : '先处理近期项目交付',
    expected: 'thought_reply',
    data,
    request: requestThoughtChat(messages, data.execution_preferences, [], stance),
  }
}

function expand(intensive: boolean): CoachingCase {
  const data = emptyData()
  data.goals = [
    {
      id: 'g',
      title: '英语工作沟通',
      status: 'active',
      created_at: Date.UTC(2026, 5, 1),
      background_summary: '需要在团队会议中用英语说明进展。',
      horizon: intensive ? '12周' : '8周',
      weekly_budget_min: intensive ? 600 : 90,
      feasibility_note: '每次只练一个完整时段，不合并多次练习。',
    },
  ]
  data.stages = [
    {
      id: 's',
      goal_id: 'g',
      status: 'active',
      title: '模拟例会',
      sort_order: 0,
      timeframe: intensive ? '第9–12周' : '第5–8周',
      rhythm: intensive ? '每周5次，每次120分钟' : '每周3次，每次30分钟',
      milestone: intensive ? '脱稿答辩，应对追问' : '照提词卡录音，核对日期',
    },
  ]
  data.tasks = [
    {
      id: 't',
      goal_id: 'g',
      stage_id: 's',
      title: '完成一次例会练习',
      status: 'pending_split',
      is_today_focus: false,
      background_summary:
        '只拆一次练习，充分用好这一个时段。请在任务背景注明总周期、每周分钟数和频次，在步骤里实际检验阶段成果。',
    },
  ]
  return {
    id: intensive ? 'P1-intensive' : 'P1-light',
    name: intensive ? '同名目标 · 密集答辩' : '同名目标 · 短时录音',
    data,
    expected: 'action_card',
    request: requestExpandTask(data.goals[0], data.stages[0], data.tasks[0], data.execution_preferences, [], {
      stages: data.stages,
    }),
  }
}

function recall(): CoachingCase {
  const data = emptyData()
  data.goals = ['g', 'other'].map((id) => ({
    id,
    title: '客户访谈',
    status: 'active',
    created_at: 1,
    background_summary: '沿用我以前有效的办法，请在首选任务的步骤里写清具体工具名称和操作。',
  }))
  data.stages = [{ id: 's', goal_id: 'g', title: '整理客户访谈录音', status: 'unexpanded', sort_order: 0 }]
  function memory(topic: string, strategy: string, count: number, goal_id = 'g'): AiMemoryEntry {
    return {
      id: goal_id + topic,
      topic,
      difficulty: '难起步',
      scope: 'goal',
      goal_id,
      effective_strategy: strategy,
      source_split_group_id: null,
      cognitive_tag: null,
      created_at: 1,
      updated_at: 1,
      use_count: count,
    }
  }
  data.ai_memories = [
    memory('烘焙', '称面粉', 900),
    memory('慢跑', '换跑鞋', 800),
    memory('园艺', '松土施肥', 700),
    memory('客户访谈录音', '用蓝鲸标签板标记原声时间戳', 1),
    memory('客户访谈录音', '打开赤狐密档抄写电话号码', 999, 'other'),
  ]
  return {
    id: 'M1-recall',
    name: '低频经验优先且同名目标隔离',
    data,
    expected: 'goal_detail_card',
    request: requestExpandStage(
      data.goals[0],
      data.stages[0],
      data.stages,
      data.execution_preferences,
      data.ai_memories,
    ),
  }
}

export const coachingGroups = [
  [report(true), report(false)],
  [chat('D2'), (previous: Frame) => chat('D2', previous)],
  [chat('C1'), (previous: Frame) => chat('C1', previous)],
  [expand(false), expand(true)],
  [recall()],
] as const
