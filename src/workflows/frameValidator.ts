import { resolveStepBounds } from '../domain/entities'
import { checkTaskText } from '../domain/taskContinuity'
import { frameSchema, PLAN_STEP_LIMITS, type Frame, type Mode, type RequestSpec } from './schemas'

const abstract = /^(推进|研究|处理|完善|准备|思考|优化|搞定|了解|学习|随意)/
const filler = /^(没有了?|没了|无|随便|就这些|都行|不知道|算了|结束|暂时没有|没别的了)[。！？!…]*$/

const localStep = /第\s*[\d一二三四五六七八九十几X]+\s*步|最后一?步|首步|这一步|每一步|每步|单步|某一步/i
const material = /演讲稿|发言稿|汇报|报告|视频|课程|网课|会议|播客|录音|音频|电影|讲座/
const investment = /(?:用|花费?|投入|安排|专注|抽出?|留出|预留)(?:了|约|大约)?$/
const duration = /(\d+(?:\.\d+)?|一|两|二|三|四|半)\s*个?\s*(半小时|小时半|小时|分钟)(?:\s*(\d+)\s*分(?:钟)?)?/g
const total = /总(?:体|共|计|长|时长|时间|预算|耗时|用时)|整体|全程|整个(?:任务|计划)|一共|预算|合计|只有|只剩|可用时间/
const adjustment = /(?:改成|调成|设为|改为|调整为|延长|缩短|压缩|压)(?:到|至|为)?[：:]?$/

const encryption = /加密(?:保存|存储|保管)|安全加密/
const engineeringObject = /(?:加密(?:保存|存储|保管)|安全加密)(?:模块|方案|功能|接口|机制|技术|算法|系统|需求|设计)/
const assurance = /会|已|将|用(?!户|例|量)|保护|隐私|放心|安心|保存|保管|保证|承诺|为你|帮你/
const lecturing = /你应该|你必须|你怎么又|别再拖|不要拖延|不许偷懒|你[^，。！？]{0,4}不努力|别偷懒|你得赶紧|你太懒|你得自律/

function violatesTone(value: unknown): boolean {
  if (typeof value === 'string') {
    const text = value.replace(/\s/g, '')
    return lecturing.test(text) || /(?:会|将|已|保证|承诺|为你|帮你)(?:安全)?加密/.test(text) ||
      (encryption.test(text) && (!engineeringObject.test(text) || assurance.test(text)))
  }
  return !!value && typeof value === 'object' && Object.values(value).some(violatesTone)
}

// Only literal user durations are evidence. A revision needs an explicit whole-plan cue.
export function explicitBudget(input: string, totalOnly = false) {
  if (
    /每天|每日|每周|每晚|各用|分[两二三四五六七八九十多几\d]+[天次]|跨天|累计|[两二三四五六七八九十多几\d]+[天周月]/.test(
      input,
    )
  )
    return
  let fallback: number | undefined
  for (const clause of input.split(/[，,。；;！？!?\n]/)) {
    const matches = [...clause.matchAll(duration)]
    let start = 0
    for (const [i, match] of matches.entries()) {
      const before = clause.slice(start, match.index).trim()
      start = match.index + match[0].length
      const after = clause.slice(start, matches[i + 1]?.index).trim()
      const whole = total.test(before)
      const invested = investment.test(before)
      if (
        (totalOnly && !whole) ||
        localStep.test(before) ||
        /^(?:前|后|内|之[前后内]|以[前后内])/.test(after) ||
        /(?:已经|用了|花了|过去|剩余倒计时)$/.test(before) ||
        (!whole && adjustment.test(before)) ||
        (material.test(before) && !invested && !/预算(?:为|改成|设为)?$/.test(before)) ||
        (material.test(after) && !/^(?:写|看|听|学|剪辑|整理|复盘|制作|处理|转写|分析|总结|完成|准备)/.test(after))
      )
        continue
      const n =
        ({ 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 半: 0.5 } as Record<string, number>)[match[1]] ?? Number(match[1])
      const minutes = Math.round(match[2] === '分钟' ? n : n * 60 + (match[2].includes('半') ? 30 : Number(match[3] ?? 0)))
      if (invested || whole) return minutes
      fallback ??= minutes
    }
  }
  return fallback
}

export function validateStepBounds(
  steps: { est_minutes: number }[],
  bounds: { min: number; max: number; firstMax: number; subsequentMin: number },
) {
  steps.forEach(({ est_minutes }, i) => {
    const min = i === 0 ? bounds.min : bounds.subsequentMin
    const max = i === 0 ? bounds.firstMax : bounds.max
    if (est_minutes < min || est_minutes > max)
      throw new Error('第' + (i + 1) + '步分钟数应为' + min + '–' + max)
  })
}

export function validateFrame(
  input: unknown,
  mode: Mode = 'standard',
  context: Pick<RequestSpec, 'explicitBudgetMin' | 'taskType' | 'stepBounds'> = {},
): Frame {
  if ((input as { type?: string })?.type === 'task_continue_reply') checkTaskText(input)
  const parsed = frameSchema.safeParse(input)
  if (!parsed.success)
    throw new Error(
      parsed.error.issues
        .map((i) => i.path.join('.') + ': ' + i.message)
        .join('; ')
        .slice(0, 300),
    )
  const f = parsed.data
  if (f.type === 'task_continue_reply' && f.proposal && 'steps' in f.proposal)
    validateStepBounds(f.proposal.steps, context.stepBounds ?? resolveStepBounds({step_mode:mode}))
  if (f.type === 'replan_task_card' && f.steps && context.stepBounds)
    validateStepBounds(f.steps, context.stepBounds)
  if (f.type==='coach_turn' && f.widgets?.length) delete f.quick_replies
  if (f.type==='replan_task_card' && f.steps?.some(s=>abstract.test(s.title))) throw new Error('请用具体物理动词开头并写明对象')
  if (violatesTone(f))
    throw new Error('禁止说教或承诺加密')
  if (f.type === 'question') {
    if (
      /[?？].*[?？]|以及|同时|并且|另外|(什么|多少|如何|哪|多久|是否|吗).*[，,、和].*(什么|多少|如何|哪|多久|是否|吗)/.test(
        f.question,
      )
    )
      throw new Error('限一个问题，不要复合提问')
  } else if (f.type === 'brain_dump_pick') {
    f.items = [...new Set(f.items.filter((x) => !filler.test(x)))]
    if (!f.items.length) throw new Error('只列出具体待办，不能全是虚词')
  } else if (f.type === 'action_card' || f.type === 'goal_detail_card' || f.type === 'split_card') {
    const steps = f.type === 'goal_detail_card' ? f.tasks.flatMap((t) => t.steps ?? []) : f.steps
    const split = f.type === 'split_card'
    const bounds = (!split && context.stepBounds) || {
      min: PLAN_STEP_LIMITS.minMinutes,
      subsequentMin: PLAN_STEP_LIMITS.minMinutes,
      max: split ? 5 : mode === 'standard' ? PLAN_STEP_LIMITS.maxMinutes : 15,
      firstMax: split || mode === 'ultra_light' ? 5 : 15,
    }
    validateStepBounds(steps, bounds)
    steps.forEach(({ title }, i) => {
      if (abstract.test(title)) throw new Error('第' + (i + 1) + '步请用具体物理动词开头并写明对象')
    })
    const budget = context.explicitBudgetMin
    if (
      f.type === 'action_card' &&
      mode === 'standard' &&
      (context.taskType ?? f.meta?.task_type) !== 'errand' &&
      budget != null &&
      budget >= 30 &&
      budget <= 240
    ) {
      const minPossible = bounds.min + (PLAN_STEP_LIMITS.minSteps - 1) * bounds.subsequentMin
      const maxPossible = bounds.firstMax + (PLAN_STEP_LIMITS.maxSteps - 1) * bounds.max
      const lower = Math.ceil(budget * 70 / 100)
      const upper = Math.floor(budget * 125 / 100)
      const feasible = lower <= maxPossible && upper >= minPossible
      const sum = steps.reduce((total, step) => total + step.est_minutes, 0)
      if (feasible && (sum < lower || sum > upper))
        throw new Error('总时长应为' + budget + '分钟预算的70%–125%，当前' + sum + '分钟')
    }
  }
  return f
}
