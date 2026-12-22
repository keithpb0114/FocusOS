import { z } from 'zod'
import { redactContext } from '../../domain/memoryPrivacy'
import { canonicalGuideTopic, guideTopics } from '../skills/guides'
import { selectRelevantMemories } from '../../domain/memorySelector'
import { directContent, displayName, substantive, validatedImages, type EvidenceLedger } from './evidenceGate'
import type { HarnessToolHost, HarnessScope, HarnessActivity, HarnessTraceEntry, ToolCall } from './types'

const source_id = z.string().min(1).max(128)
const subpath = z
  .string()
  .max(512)
  .refine((p) => !/[\\:\0]/.test(p) && p.split('/').every((s) => s && s !== '.' && s !== '..'))
  .optional()
const max_hits = z.number().int().min(1).max(20).optional()
const schemas = {
  list_attached_files: z.strictObject({
    source_id: source_id.optional(),
    subpath,
    max_depth: z.number().int().min(1).max(4).optional(),
  }),
  read_attached_excerpt: z.strictObject({
    source_id,
    subpath,
    start_offset: z.number().int().nonnegative().optional(),
    max_chars: z.number().int().min(1).max(3500).optional(),
  }),
  search_attached_content: z.strictObject({
    query: z.string().trim().min(1).max(120),
    source_id: source_id.optional(),
    max_hits,
  }),
  inspect_workspace_state: z.strictObject({
    include_today_load: z.boolean().optional(),
    include_bound_detail: z.boolean().optional(),
    include_action_candidates: z.boolean().optional(),
  }),
  search_past_memories: z.strictObject({
    query: z.string().trim().min(1).max(120).optional(),
    scope: z.enum(['goal', 'reflection', 'coping']).optional(),
  }),
  consult_cognitive_guide: z.strictObject({
    topic: z.enum(guideTopics),
  }),
}
type Name = keyof typeof schemas
const labels: Record<Name, [HarnessActivity['kind'], string, string]> = {
  list_attached_files: [
    'browsing_files',
    '正在浏览资料目录…',
    '查看可用目录，省略 source_id 时仅列授权资料库索引，不代表读过正文',
  ],
  read_attached_excerpt: [
    'reading_file',
    '正在翻阅资料…',
    '读取某份资料正文或查看图片，目录和压缩包须指定相对路径 subpath',
  ],
  search_attached_content: ['searching_files', '正在资料里查找相关内容…', '检索授权范围的正文，返回命中节选'],
  inspect_workspace_state: [
    'checking_workspace',
    '正在结合今天的安排和当前进度…',
    '查看今日负荷、绑定进展，需推荐下一步时用 include_action_candidates 查询可执行候选',
  ],
  search_past_memories: ['checking_memory', '正在回顾你以往的经验…', '查找相关个人经验'],
  consult_cognitive_guide: ['consulting_guide', '正在整理适合你的方法…', '查看认知策略或领域方法'],
}
export const harnessTools = (Object.keys(schemas) as Name[]).map((name) => {
  const { $schema, ...parameters } = z.toJSONSchema(schemas[name], { target: 'draft-7' })
  return { type: 'function', function: { name, description: labels[name][2], parameters } }
})

interface Part {
  text: string
  id?: string
  mode?: 'list' | 'partial' | 'full' | 'failed'
  truncated?: boolean
}
export interface ToolResult {
  parts: Part[]
  images?: string[]
  trace: HarnessTraceEntry
  error?: string
}
export function failedTool(error = '资料读取失败，可换一种方式或请用户补充', id?: string): ToolResult {
  return {
    parts: id ? [{ id, text: error, mode: 'failed' }] : [],
    trace: { kind: 'reading_file', label: '未能完成查阅', status: 'failed' },
    error,
  }
}
export function dataBlock(text: string) {
  return '<reference_data>\n' + text.replaceAll('<', '＜').replaceAll('>', '＞') + '\n</reference_data>'
}
function sourceMessage(part: Part, clean: string, room: number) {
  const encode = (body: string, coverage: string, truncated: boolean) =>
    JSON.stringify({
      source_id: part.id,
      coverage,
      truncated,
      limit_note: part.truncated ? '返回范围有限；若已达解析上限，无法继续翻页。' : undefined,
      content: body,
    })
  const fixed = part.mode === 'failed' ? 'failed' : part.mode === 'list' ? 'listed' : undefined
  let truncated = !!part.truncated
  let body = clean
  const initial = fixed ?? (truncated || part.mode === 'partial' ? 'partial' : 'full')
  if (clean.length > room || encode(clean, initial, truncated).length > room) {
    // Fit the serialized JSON, including escaping, without ever slicing its envelope.
    truncated = true
    let low = 0,
      high = Math.min(clean.length, room)
    while (low < high) {
      const mid = Math.ceil((low + high) / 2)
      if (encode(clean.slice(0, mid), fixed ?? 'partial', true).length <= room) low = mid
      else high = mid - 1
    }
    body = clean.slice(0, low)
  }
  const coverage = fixed ?? (!substantive(body) ? 'empty' : truncated ? 'partial' : initial)
  const message = encode(body, coverage, truncated)
  if (message.length <= room) return { message, coverage, truncated }
}

export class ToolBudget {
  private remaining = 18000
  get exhausted() {
    return this.remaining < 128
  }
  render(result: ToolResult, ledger: EvidenceLedger, pending = 0) {
    const limit = Math.min(
      3500,
      Math.max(this.remaining - pending * 256, Math.floor(this.remaining / (pending + 1))),
    )
    const room = limit - dataBlock('').length
    if (room < 1) {
      result.trace.status = 'failed'
      return ''
    }
    const multi = result.parts.length > 1 && !!result.parts[0].id
    let out = ''
    let partial = false,
      delivered = false
    for (const [index, part] of result.parts.entries()) {
      const clean = redactContext(part.text)
      const separator = out ? (multi ? ',' : '\n') : ''
      const space = room - out.length - separator.length - (multi ? 2 : 0)
      if (!part.id) {
        if (space <= 0) break
        out += separator + clean.slice(0, space)
        delivered ||= !!clean.trim()
        partial ||= clean.length > space
        continue
      }
      // Share space between hits, so one long excerpt cannot hide the other sources.
      const share = Math.floor(space / (result.parts.length - index))
      const item = sourceMessage(part, clean, Math.min(space, Math.max(256, share)))
      if (!item) {
        partial = true
        break
      }
      out += separator + item.message
      const { coverage, truncated } = item
      if (coverage === 'failed') ledger.record(part.id, 'failed')
      else if (coverage === 'listed') ledger.record(part.id, 'listed_only')
      else if (coverage !== 'empty')
        ledger.record(part.id, truncated ? 'truncated' : coverage === 'full' ? 'read_full' : 'read_partial')
      delivered ||= coverage !== 'empty' && coverage !== 'failed'
      partial ||= truncated || coverage === 'partial' || coverage === 'failed'
    }
    result.trace.status = result.error ? 'failed' : !delivered ? 'empty' : partial ? 'partial' : 'ok'
    const payload = out
      ? multi
        ? '[' + out + ']'
        : out
      : (result.error || '没有找到匹配内容').slice(0, room)
    const content = dataBlock(payload)
    this.remaining -= content.length
    return content
  }
}

export const guideKey = (topic: string) => 'guide:' + canonicalGuideTopic(topic)

export async function executeTool(
  call: ToolCall,
  host: HarnessToolHost,
  scope: HarnessScope,
  signal: AbortSignal,
  seen: Set<string>,
  activity: (kind: HarnessActivity['kind'], message: string) => void,
): Promise<ToolResult> {
  const name = call.function.name as Name
  if (!Object.hasOwn(schemas, name)) return failedTool('不支持这项操作')
  let raw: unknown
  try {
    raw = JSON.parse(call.function.arguments)
  } catch {
    return failedTool('请使用有效的 JSON 参数')
  }
  const parsed = schemas[name].safeParse(raw)
  if (!parsed.success) return failedTool('请核对参数和范围')
  const id = 'source_id' in parsed.data ? parsed.data.source_id : undefined
  const source = scope.sources.find((s) => s.id === id)
  if (id && (!scope.allowedSourceIds.has(id) || !source || source.availability === 'missing'))
    return failedTool('这份资料当前不可用', id)
  const key = 'topic' in parsed.data ? guideKey(parsed.data.topic) : name + JSON.stringify(name === 'read_attached_excerpt' && source?.kind === 'image' ? { source_id: id } : parsed.data)
  if (seen.has(key)) return failedTool('本轮已经查过相同内容')
  seen.add(key)
  const [kind, message] = labels[name]
  const subject = source ? '「' + displayName(source.name) + '」' : '相关资料'
  const label = {
    browsing_files: '查看了' + subject + '目录',
    reading_file: '翻阅了' + subject,
    searching_files: '检索了' + subject,
    checking_workspace: '查看了执行记录',
    checking_memory: '查找了以往经验',
    consulting_guide: '查阅了相关方法',
    thinking: '整理思路',
  }[kind]
  activity(kind, source && name === 'read_attached_excerpt' ? '正在翻阅' + subject + '…' : message)
  const trace: HarnessTraceEntry = { kind, label, status: 'ok' }
  const done = (parts: Part[]): ToolResult => ({ trace, parts })
  try {
    signal.throwIfAborted()
    switch (name) {
      case 'list_attached_files': {
        const args = schemas[name].parse(raw)
        if (!args.source_id) {
          if (!scope.allowLibraryAccess) return failedTool('本轮没有开启资料库查阅')
          return done(
            scope.sources
              .filter((s) => s.persisted && s.availability !== 'missing' && scope.allowedSourceIds.has(s.id))
              .map((s) => ({
                text: JSON.stringify({
                  source_id: s.id,
                  name: s.name,
                  kind: s.kind,
                  user_note: s.user_note,
                  summary: s.summary,
                }),
                id: s.id,
                mode: 'list',
              })),
          )
        }
        const listing = await host.listEntries(
          args.source_id,
          args.subpath ?? '',
          args.max_depth ?? 4,
          signal,
        )
        // Offline evaluation hosts may supply an uncapped array.
        const { entries, truncated } = Array.isArray(listing) ? { entries: listing, truncated: false } : listing
        const partial = truncated || entries.length > 120
        if (partial) {
          trace.status = 'partial'
          trace.label += '（已截断）'
        }
        const text = (partial ? '（目录已截断）\n' : '') + entries.slice(0, 120).join('\n')
        return done([{ text, mode: 'list', id, truncated: partial }])
      }
      case 'read_attached_excerpt': {
        const a = schemas[name].parse(raw)
        const directory = source?.kind === 'folder' || source?.kind === 'archive'
        if (directory !== !!a.subpath) return failedTool('请核对文件位置，目录需要指定其中的文件', id)
        if (source?.kind === 'image' && scope.attachedSourceIds.has(a.source_id) && !scope.requiredSourceIds.has(a.source_id)) {
          const images = directContent(source)?.images
          if (images) return done([{
            id,
            mode: source.truncated ? 'partial' : 'full',
            truncated: !!source.truncated,
            text: `该图片（共 ${images.length} 段高清图）已直接附在用户消息中，请直接查看图片内容。${source.parse_warning ?? ''}`,
          }])
        }
        const r = await host.readExcerpt(
          a.source_id,
          a.subpath,
          a.start_offset ?? 0,
          a.max_chars ?? 3500,
          signal,
        )
        if (source?.kind === 'image') {
          const images = validatedImages(r)
          if (!images) return failedTool('未能读取图片，请补充清晰截图或文字', id)
          return {
            trace, images,
            parts: [{
              id, mode: 'full', truncated: r.truncated,
              text: `该图片（共 ${images.length} 段高清图）附在随后的用户消息中。${r.parse_warning ?? ''}`,
            }],
          }
        }
        if (!r.text.trim() && r.parse_warning) return failedTool('这份资料暂时无法读取，请补充文字', id)
        return done([
          {
            id,
            text: r.text,
            mode: directory || a.start_offset ? 'partial' : 'full',
            truncated: r.truncated,
          },
        ])
      }
      case 'search_attached_content': {
        const a = schemas[name].parse(raw)
        const parts: Part[] = []
        let count = 0
        const max = a.max_hits ?? 10
        const targets = id ? [id] : new Set([...scope.requiredSourceIds, ...scope.allowedSourceIds])
        for (const sid of targets) {
          signal.throwIfAborted()
          if (count >= max) break
          if (scope.sources.find((s) => s.id === sid)?.availability === 'missing') {
            parts.push({ id: sid, text: '', mode: 'failed' })
            continue
          }
          try {
            const hits = (await host.searchText(sid, a.query, max - count, signal)).slice(0, max - count)
            if (!hits.length) parts.push({ id: sid, text: '', mode: 'partial' })
            for (const hit of hits)
              parts.push({ id: sid, text: hit.text, mode: 'partial', truncated: hit.truncated })
            count += hits.length
          } catch {
            parts.push({ id: sid, text: '', mode: 'failed' })
          }
        }
        if (parts.length && parts.every((p) => p.mode === 'failed'))
          return { ...failedTool(), trace, parts }
        return done(parts)
      }
      case 'inspect_workspace_state': {
        const a = schemas[name].parse(raw)
        const text = await host.inspectWorkspace(
          {
            includeTodayLoad: a.include_today_load ?? true,
            boundGoalId: scope.boundGoalId, boundTaskId: scope.boundTaskId,
            includeBoundDetail: a.include_bound_detail ?? false,
            includeActionCandidates: a.include_action_candidates ?? false,
          },
          signal,
        )
        return done([{ text }])
      }
      case 'search_past_memories': {
        const a = schemas[name].parse(raw)
        if (a.scope === 'goal' && !scope.boundGoalId) return failedTool('本轮没有关联目标')
        const rows = await host.searchMemories({ ...a, boundGoalId: scope.boundGoalId }, signal)
        return done(
          selectRelevantMemories(rows, { scope: a.scope, goalId: scope.boundGoalId, queryText: a.query })
            .map(({ topic, difficulty, effective_strategy }) => ({
              text: JSON.stringify({ topic, difficulty, effective_strategy }),
            })),
        )
      }
      case 'consult_cognitive_guide':
        return done([{ text: await host.consultGuide(canonicalGuideTopic(schemas[name].parse(raw).topic), signal) }])
    }
  } catch {
    return { ...failedTool(undefined, id), trace }
  }
}
