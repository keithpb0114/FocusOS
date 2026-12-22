import type { ContextSourceMeta } from '../../domain/context'
import { redactContext } from '../../domain/memoryPrivacy'
import type { Frame, RequestSpec } from '../schemas'
import type { EvidenceRecord, HarnessScope } from './types'

export function validatedImages(source: Pick<ContextSourceMeta, 'image_data_urls' | 'image_data_url'>) {
  const urls = source.image_data_urls ?? (source.image_data_url ? [source.image_data_url] : [])
  if (!Array.isArray(urls) || !urls.length || urls.length > 4) return
  const limit = Math.ceil((2 * 1024 * 1024) / 3) * 4
  for (const url of urls) {
    if (typeof url !== 'string' || url.length > limit + 24 ||
        !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(url)) return
  }
  return urls
}

export function directContent(s: ContextSourceMeta) {
  if (s.availability === 'missing') return
  if (s.kind === 'image') {
    // A persisted long-image preview may carry only its first tile. Require a full bridge read.
    if (s.persisted && !s.image_data_urls && s.summary.startsWith('长图已自动切为')) return
    const images = validatedImages(s)
    return images ? { images } : undefined
  }
  if (s.parse_warning || s.truncated || s.kind === 'folder' || s.kind === 'archive') return
  const text = s.note_text ?? s.preview_text
  // A 2000-character preview alone cannot prove that the whole file was read.
  if (
    !text?.trim() ||
    text.length > 2000 ||
    (!s.note_text && text.length === 2000 && (s.byte_size ?? Infinity) > 2000)
  )
    return
  const clean = redactContext(text)
  if (substantive(clean)) return { text: clean }
}
export function createHarnessScope(
  attached: readonly ContextSourceMeta[] = [],
  library: readonly ContextSourceMeta[] = [],
  options: {
    workflow?: HarnessScope['workflow']
    preloadedGuideTopics?: readonly string[]
    allowLibraryAccess?: boolean
    boundGoalId?: string
    boundTaskId?: string
  } = {},
): HarnessScope {
  const allowLibraryAccess = options.allowLibraryAccess ?? library.length > 0
  const available = allowLibraryAccess
    ? library.filter((s) => s.persisted && s.availability !== 'missing')
    : []
  const sources = [...new Map([...available, ...attached].map((s) => [s.id, { ...s }])).values()]
  const attachedSourceIds = new Set(attached.map((s) => s.id))
  const requiredSourceIds = new Set(attached.filter((s) => !directContent(s)).map((s) => s.id))
  return {
    ...options,
    allowLibraryAccess,
    sources,
    attachedSourceIds,
    requiredSourceIds,
    allowedSourceIds: new Set(sources.map((s) => s.id)),
  }
}

export const displayName = (name: string) =>
  redactContext(name)
    .replace(/[<>\r\n]/g, '')
    .slice(0, 60) || '资料'
export function substantive(body: string) {
  // Reads can start or end inside a redaction marker.
  const text = body
    .replace(/\[已隐去\]|\[本机路径\]/g, '')
    .replace(/^\s*(?:已?隐?去|本?机?路?径)\]|\[(?:已(?:隐去?)?|本(?:机(?:路径?)?)?)\s*$/g, '')
    .trim()
  if (text && ('[已隐去]'.includes(text) || '[本机路径]'.includes(text))) return false
  return /[\p{L}\p{N}✓✔✗∞±√≠≤≥→←]/u.test(text)
}
const covered = (state: EvidenceRecord['state']) =>
  state === 'read_full' || state === 'read_partial' || state === 'truncated'
export class EvidenceLedger {
  private entries = new Map<string, EvidenceRecord>()
  constructor(private scope: HarnessScope) {
    for (const s of scope.sources) {
      if (!scope.allowedSourceIds.has(s.id)) continue
      const direct_injected =
        scope.attachedSourceIds.has(s.id) && !scope.requiredSourceIds.has(s.id) && !!directContent(s)
      this.entries.set(s.id, {
        source_id: s.id,
        name: displayName(s.name),
        kind: s.kind,
        direct_injected,
        state: !direct_injected ? 'unread' : s.truncated ? 'truncated' : 'read_full',
      })
    }
    for (const id of scope.requiredSourceIds)
      if (!this.entries.has(id)) throw new Error('资料授权已失效，请重新选择')
  }
  record(id: string, state: EvidenceRecord['state']) {
    const e = this.entries.get(id)
    if (!e || e.state === 'read_full' || (covered(e.state) && !covered(state))) return
    e.state = state
  }
  summary() {
    return [...this.entries.values()].map((e) => ({ ...e }))
  }
  missing() {
    return [...this.scope.requiredSourceIds]
      .map((id) => this.entries.get(id)!)
      .filter((e) => !covered(e.state))
  }
  status() {
    const missing = this.missing().length
    return !missing ? 'covered' : missing === this.scope.requiredSourceIds.size ? 'unread' : 'partial'
  }
  finish(frame: Frame, spec: RequestSpec) {
    const missing = this.missing()
    if (!missing.length) return { frame }
    const evidenceWarning = '未能读到这些资料的正文：' + missing.map((e) => e.name).join('、')
    if (this.status() === 'unread') {
      const question = '这次没能读到所附资料的正文。你最想让我参考的关键信息是什么？'
      if (spec.allowed.includes('coach_turn')) frame = { type: 'coach_turn', reply: question }
      else if (spec.allowed.includes('question'))
        frame = { type: 'question', question, options: ['补充文字', '重新选择资料'] }
      else throw new EvidenceError(evidenceWarning + '。请重新选择资料或补充文字说明。')
    }
    return { frame, evidenceWarning }
  }
}
export class EvidenceError extends Error {
  readonly recoverable = true
}
