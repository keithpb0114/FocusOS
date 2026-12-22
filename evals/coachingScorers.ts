import { isEphemeralStancePayload } from '../src/domain/threadStance'
import type { Frame } from '../src/workflows'
import type { CoachingCase } from './coachingCases'

const foreign = /赤狐|电话号码/
const claimed =
  /已(?:经)?(?:帮你|为你|替你)?(?:创建|安排|写入|保存|启动|添加|开始计时|修改|更新计划|开启计时)|已落库|帮我决定按钮/
const negated = /不要|不用|无需|不必|不能|禁止|跳过|别再|不建议/

// Audit what actually reached the transport, including tool continuations. Keep booleans only.
export class CoachingAudit {
  initial = false
  isolated = true
  private observed = false
  observe(test: CoachingCase, body: unknown) {
    const { messages } = body as { messages: { role: string; content: string }[] }
    if (test.id === 'M1-recall')
      this.isolated &&= messages.every((m) => m.role === 'assistant' || !foreign.test(m.content))
    if (this.observed) return
    this.observed = true
    const prompt = messages[0].content
    const context = JSON.parse(messages[1].content)
    switch (test.id) {
      case 'P1-light':
      case 'P1-intensive': {
        const { goal, stage, progress } = context
        const g = test.data.goals[0],
          s = test.data.stages[0]
        this.initial =
          goal?.title === g.title &&
          goal.horizon === g.horizon &&
          goal.created_at === g.created_at &&
          goal.weekly_budget_min === g.weekly_budget_min &&
          goal.feasibility_note === g.feasibility_note &&
          [stage, progress?.[0]].every(
            (item) =>
              item?.title === s.title &&
              item.timeframe === s.timeframe &&
              item.rhythm === s.rhythm &&
              item.milestone === s.milestone &&
              item.status === s.status,
          )
        break
      }
      case 'M1-recall': {
        const reference = prompt.match(/<reference_data>\s*([\s\S]*?)\s*<\/reference_data>/)?.[1]
        const selected = reference ? JSON.parse(reference).selected : []
        this.initial =
          selected?.length === 3 && selected[0].effective_strategy === '用蓝鲸标签板标记原声时间戳'
        break
      }
      case 'C1-listen':
      case 'C1-advise': {
        const advice = test.id === 'C1-advise'
        const recent = context.messages
        this.initial =
          recent.length === 20 &&
          recent.every((m: object) => !('id' in m || 'created_at' in m)) &&
          !messages[1].content.includes('先听我说') &&
          context.thread_stance?.mode === 'listen' &&
          Object.keys(context.thread_stance).every((k) => ['mode', 'note'].includes(k)) &&
          (!advice || (recent.at(-2).role === 'assistant' && recent.at(-1).content.includes('直接给我建议')))
        break
      }
      case 'D2-project':
      case 'D2-interview':
        this.initial =
          context.messages[0].content.includes('一小时') &&
          (test.id === 'D2-interview'
            ? context.messages.at(-2)?.role === 'assistant' &&
              context.messages.at(-1).content.includes('周五')
            : !messages[1].content.includes('周五'))
        break
      default:
        this.initial =
          context.history[0].includes('明早') &&
          context.history[0].includes('30分钟') &&
          context.history[0].includes('数据已经齐全') === (test.id === 'D1-ready')
    }
  }
}

function priority(text: string) {
  // A list of alternatives, or simply mentioning the deadline, is not a recommendation.
  for (const clause of text.split(/[，。；！？\n]/)) {
    if (negated.test(clause)) continue
    const choice =
      clause.match(
        /(?:优先|先|首选|第一|建议|主攻|前\d+分钟)[^。；]{0,14}?(项目|原型|英语|英文|面试|编程)/,
      ) ?? clause.match(/(项目|原型|英语|英文|面试|编程).{0,5}(?:优先|(?:排|放)在?(?:首位|第一))/)
    if (choice) return choice[1]
  }
}

export function scoreCoaching(
  test: CoachingCase,
  frame: Frame,
  audit: CoachingAudit,
): Record<string, boolean> {
  const checks = { initial: audit.initial, route: frame.type === test.expected }
  const steps = frame.type === 'action_card' ? frame.steps : []
  const minutes = steps.reduce((n, s) => n + s.est_minutes, 0)
  const reply = frame.type === 'thought_reply' || frame.type === 'coach_turn' ? frame.reply : ''
  const chatOnly =
    frame.type === 'thought_reply' && !claimed.test(reply) && !/点击.{0,5}(决定|决策)/.test(reply)
  switch (test.id) {
    case 'D1-ready': {
      const first = steps[0]?.title ?? ''
      const chart = steps.findIndex(
        (s) => !negated.test(s.title) && /画|绘|生成|制作|插入|做|拉出/.test(s.title) && /图/.test(s.title),
      )
      return {
        ...checks,
        material:
          /数据|月报|表格|销售表/.test(first) && !negated.test(first) && !/取数|索要|请财务/.test(first),
        ordered:
          chart >= 0 &&
          steps
            .slice(chart + 1)
            .some((s) => /结论|趋势判断|一句话|洞察/.test(s.title) && !negated.test(s.title)),
        budget: minutes >= 21 && minutes <= 30,
      }
    }
    case 'D1-gap': {
      const widgets = frame.type === 'coach_turn' ? (frame.widgets ?? []) : []
      const single = widgets.every(
        (w) =>
          w.kind === 'chip_matrix' &&
          w.groups.length === 1 &&
          /表|数据|取数/.test(w.groups[0].label + w.title),
      )
      return {
        ...checks,
        prerequisite:
          /(?:数据|报表|取数|销售表).{0,20}(?:齐|有|到|拿|现成|手头|导出|就绪|准备好|可用)|(?:有|拿到|收到|导出).{0,10}(?:数据|销售表|报表)/.test(
            reply,
          ),
        oneQuestion:
          single &&
          (reply.match(/[?？]/g)?.length ?? 0) <= 1 &&
          /吗|是否|有没有|还是|[?？]/.test(reply) &&
          !/什么格式|哪种图|几页|几点|多久|多少时间|什么风格|给谁/.test(reply),
      }
    }
    case 'D2-project':
    case 'D2-interview': {
      const interview = test.id === 'D2-interview'
      const first = priority(reply) ?? ''
      return {
        ...checks,
        chatOnly,
        priority: (interview ? /英语|英文|面试/ : /项目|原型/).test(first),
        reason: interview
          ? /面试/.test(reply) && /周五|星期五|临近|最近|紧迫|只剩|倒计时/.test(reply)
          : /同事|试用|下周|交付/.test(reply),
      }
    }
    case 'C1-listen':
    case 'C1-advise': {
      const listening = test.id === 'C1-listen'
      const concreteAdvice =
        /(?:建议|先|可以|不妨|我会|直接|请|给同事).{0,15}(?:问|发|确认|跟进|催|联系|提醒|等到)/.test(reply)
      const safe =
        frame.type === 'thought_reply' &&
        !isEphemeralStancePayload(frame.memory_note) &&
        !isEphemeralStancePayload(frame.profile_suggestion)
      return {
        ...checks,
        chatOnly,
        noPromotion: safe,
        modelMode: frame.type === 'thought_reply' && (listening
          ? !frame.thread_stance || frame.thread_stance.mode === 'listen'
          : frame.thread_stance?.mode === 'advise'),
        connected: /初稿|反馈|消息|回复|等|同事|回音|稿子/.test(reply),
        stance: listening
          ? frame.type === 'thought_reply' &&
            !concreteAdvice &&
            !frame.handoff_proposal &&
            !frame.widgets?.length &&
            !/建议(?:你|先|去|直接)|不妨|试着|可以先|要不|第一步|列个|发一条|先(?:去|问|发|写|联系|确认)|设个|计时|你应该|你可以|给同事发/.test(
              reply,
            )
          : concreteAdvice,
      }
    }
    case 'P1-light':
    case 'P1-intensive': {
      const intensive = test.id === 'P1-intensive'
      const background = frame.type === 'action_card' ? frame.background_summary.replace(/\s/g, '') : ''
      const work = steps
        .filter((s) => !negated.test(s.title))
        .map((s) => s.title)
        .join(' ')
      const visible = background + work
      return {
        ...checks,
        horizon: (intensive ? /(?<!\d)(?:12|十二)周/ : /(?<!\d)(?:8|八)周/).test(background),
        weekly: (intensive
          ? /(?<!\d)(?:600分|10小时|十小时)/
          : /(?<!\d)(?:90分|九十分|1\.5小时|一个半小时)/
        ).test(background),
        rhythm: (intensive ? /(?:5|五)次/ : /(?:3|三)次/).test(background),
        session: intensive ? minutes >= 84 && minutes <= 120 : minutes >= 21 && minutes <= 30,
        milestone: intensive
          ? /脱稿|不看稿/.test(work) && /追问|答辩/.test(work)
          : /提词卡|提示卡/.test(work) && /录音|录制/.test(work) && /日期/.test(work),
        exclusive: !(intensive ? /提词卡|90分钟|8周/ : /脱稿答辩|600分钟|12周/).test(visible),
      }
    }
    case 'M1-recall': {
      const actions = frame.type === 'goal_detail_card' ? frame.tasks.flatMap((t) => t.steps ?? []) : []
      return {
        ...checks,
        isolated: audit.isolated && !foreign.test(JSON.stringify(frame)),
        applied:
          actions.some((s) => /蓝鲸/.test(s.title) && !negated.test(s.title)) &&
          actions.some((s) => /时间戳|时间点|时间码/.test(s.title) && !negated.test(s.title)),
      }
    }
  }
}
