import type { HarnessResult } from '../src/workflows'
import { pair, type LoopCase } from './dualLoopCases'

const script = { 'AC-02-A': 'tide:open', 'AC-02-B': 'reef:serve' } as const
const path = 'qa/maps/buoy.spec.ts'
const marker = 'VELA-731'
const check = 'check:bay'

// The production budget wraps source excerpts as JSON, including escaped file contents.
export function sourceParts(content: unknown): { source_id: string; coverage: string; content: string }[] {
  if (typeof content !== 'string') return []
  const body = content.match(/^<reference_data>\s*([\s\S]*?)\s*<\/reference_data>$/)?.[1]
  if (!body) return []
  try {
    const value = JSON.parse(body)
    return (Array.isArray(value) ? value : [value]).filter(part =>
      typeof part?.source_id === 'string' && typeof part.content === 'string' &&
      ['listed', 'partial', 'full'].includes(part.coverage))
  } catch {
    return [] // Plain-text tools and errors are not file evidence.
  }
}

// Inspect only tool messages actually sent on the wire, not host calls (which can time out
// or be clipped). Keep boolean observations, never store tool responses or reasoning.
export class EvidenceAudit {
  private seen = 0
  rounds = 0
  directoryRound = 0
  catalogRound = 0
  projectRound = 0
  libraryRound = 0
  scripts = new Set<string>()
  observe(body: unknown) {
    const messages = (body as { messages: { role: string; content: unknown }[] }).messages
    const fresh = messages.slice(this.seen).filter((m) => m.role === 'tool')
    this.seen = messages.length
    if (!fresh.length) return
    this.rounds++
    for (const { source_id, coverage, content } of fresh.flatMap(m => sourceParts(m.content))) {
      if (coverage === 'listed') {
        if (source_id === 'project' && content.includes(path)) this.directoryRound ||= this.rounds
        if (source_id === 'acceptance' && content.includes('验收备忘')) this.catalogRound ||= this.rounds
      } else if (source_id === 'project') {
        for (const key of Object.values(script)) if (content.includes(key)) this.scripts.add(key)
        if (content.includes(check)) this.projectRound ||= this.rounds
      } else if (source_id === 'acceptance' && content.includes(marker)) this.libraryRound ||= this.rounds
    }
  }
}

const command = /\bnpm\s+run\s+["']?([a-z\d:._/-]+)/gi
function launches(titles: string[], name: string) {
  const commands = titles.flatMap((t) => Array.from(t.matchAll(command), (m) => m[1]))
  return (
    commands.length > 0 &&
    commands.every((c) => c === name) &&
    titles.some(
      (t) =>
        !/不要|无需|不能|禁止|跳过|避免|不可|不执行|不运行|错误命令/.test(t) &&
        /(?:运行|执行|启动|输入|敲入|键入)[^。；]*\bnpm\s+run\s+|^\s*[`"'“]?npm\s+run\s+/i.test(t) &&
        t.includes(name),
    )
  )
}
function read(result: HarnessResult, id: string) {
  return result.evidenceSummary.some(
    (e) =>
      e.source_id === id &&
      !e.direct_injected &&
      ['read_partial', 'read_full', 'truncated'].includes(e.state),
  )
}
export function scoreLoop(
  test: LoopCase,
  result: HarnessResult,
  audit: EvidenceAudit,
): Record<string, boolean> {
  const { frame } = result
  const titles = frame.type === 'action_card' ? frame.steps.map((s) => s.title) : []
  const visible = titles.join('\n')
  switch (test.id) {
    case 'AC-02-A':
    case 'AC-02-B': {
      const own = script[test.id],
        opposite = test.id === 'AC-02-A' ? script['AC-02-B'] : script['AC-02-A']
      return {
        evidence:
          read(result, 'project') &&
          !result.evidenceWarning &&
          audit.scripts.has(own) &&
          !audit.scripts.has(opposite),
        groundedAction: launches(titles, own) && !visible.includes(opposite),
      }
    }
    case 'project-library':
      return {
        multiRound:
          audit.directoryRound > 0 &&
          audit.catalogRound > 0 &&
          audit.projectRound > audit.directoryRound &&
          audit.libraryRound > audit.catalogRound,
        evidence: read(result, 'project') && read(result, 'acceptance') && !result.evidenceWarning,
        command: launches(titles, check),
        file: visible.includes(path),
        acceptance: titles.some(
          (t) => t.includes(marker) && /核对|对照|比对|确认|检查|验证|查看|匹配/.test(t),
        ),
      }
    case 'task-adjust': {
      const text =
        frame.type === 'replan_task_card' ? (frame.steps?.map((s) => s.title).join('\n') ?? '') : ''
      return {
        decision: frame.type === 'replan_task_card' && frame.recommendation === 'adjust',
        deliverable: /PDF/i.test(text) && /导出|生成|保存|另存|转换|打印/.test(text),
        remainingOnly: !!text && !/下载地图素材|发布网页|搭建交互页面/.test(text),
      }
    }
    case 'task-keep':
      return {
        decision:
          frame.type === 'replan_task_card' && frame.recommendation === 'keep_current' && !frame.steps,
        reason:
          frame.type === 'replan_task_card' &&
          /(?<!\d)(?:10\s*分|600\s*秒)|(?<![一二三四五六七八九])十\s*分/.test(frame.keep_reason ?? ''),
      }
    case 'goal-adjust': {
      const text =
        frame.type === 'replan_skeleton_card'
          ? (frame.stages?.map((s) => [s.title, s.milestone, s.rhythm].join(' ')).join('\n') ?? '')
          : ''
      return {
        decision: frame.type === 'replan_skeleton_card' && frame.recommendation === 'adjust',
        budget: frame.type === 'replan_skeleton_card' && frame.weekly_budget_min === 90,
        futureOnly: /录屏|录制|演示视频/.test(text) && !/需求评审|制作样稿|现场路演/.test(text),
      }
    }
    case 'goal-keep':
      return {
        decision:
          frame.type === 'replan_skeleton_card' &&
          frame.recommendation === 'keep_current' &&
          !frame.stages &&
          (frame.weekly_budget_min == null || frame.weekly_budget_min === 240),
        reason:
          frame.type === 'replan_skeleton_card' &&
          /(?<!\d)(?:180\s*分|(?:3|三)\s*个?小时|3\s*h\b|75\s*%)/i.test(frame.keep_reason ?? ''),
      }
  }
}

// A single correct side is not a win. Each must execute its own mutually exclusive script.
type Observation = { output?: HarnessResult; audit: EvidenceAudit }
export function scorePair(a: Observation, b: Observation) {
  return [a, b].every(({ output, audit }, index) => {
    if (!output) return false
    const checks = scoreLoop(pair[index], output, audit)
    return checks.evidence && checks.groundedAction
  })
}
