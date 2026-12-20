import { invoke } from '@tauri-apps/api/core'
import { Inflate } from 'fflate'
import type { ContextSourceMeta, ContextTarget, ContextExcerpt, LibraryEdit } from '../domain/context'
import { redactContext } from '../domain/memoryPrivacy'

const KiB = 1024,
  MiB = KiB * KiB
const warning = '资料较大或格式无法安全读取，请改为粘贴重点内容'
const pdfHint = '桌面版支持直接解析 PDF，浏览器预览态可截图或复制关键页粘贴'
const xmlEntry =
  /^(word\/(document|header\d+|footer\d+)|ppt\/slides\/slide\d+|xl\/(sharedStrings|worksheets\/sheet\d+)|content)\.xml$/i
const blocked =
  /^(?:\.git|\.svn|\.hg|node_modules|target|dist|build|\.venv|venv|\.ssh|\.aws|\.idea|\.next|__pycache__|\.npmrc|\.netrc|id_rsa|id_ed25519)$|^\.env|secret|credential|token|\.(?:pem|key|pfx|p12)$/i
const archive = /\.(zip|rar|7z|tar|gz|docx|xlsx|pptx|odt)$/i
function ensure(ok: unknown, msg = warning): asserts ok {
  if (!ok) throw new Error(msg)
}
function safe(path: string) {
  const parts = path.split('/')
  return (
    parts.length <= 4 &&
    parts.every(
      (p) => p && p !== '.' && p !== '..' && !/[\\:\0]/.test(p) && !blocked.test(p) && redactContext(p) === p,
    )
  )
}
function text(bytes: Uint8Array) {
  ensure(!bytes.includes(0))
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: bytes.length === 64 * KiB })
}
function boundedImage(w: number, h: number) {
  ensure(w > 0 && h > 0 && w * h <= 25_000_000, '图片尺寸过大或无法识别')
  return [w, h]
}
export function imageSize(bytes: Uint8Array) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u = (i: number) => v.getUint16(i, true)
  const magic = String.fromCharCode(...bytes.subarray(0, 16))
  if (magic.startsWith('\x89PNG\r\n\x1a\n') && magic.endsWith('IHDR'))
    return boundedImage(v.getUint32(16), v.getUint32(20))
  if (/^GIF8[79]a/.test(magic)) return boundedImage(u(6), u(8))
  if (magic.startsWith('BM'))
    return v.getUint32(14, true) === 12
      ? boundedImage(u(18), u(20))
      : boundedImage(v.getInt32(18, true), Math.abs(v.getInt32(22, true)))
  if (magic.startsWith('RIFF') && magic.slice(8, 12) === 'WEBP') {
    if (magic.endsWith('VP8X'))
      return boundedImage(1 + (v.getUint32(24, true) & 0xffffff), 1 + (v.getUint32(27, true) & 0xffffff))
    if (magic.endsWith('VP8L') && bytes[20] === 47)
      return boundedImage(1 + (u(21) & 16383), 1 + ((v.getUint32(21, true) >>> 14) & 16383))
    if (magic.endsWith('VP8 ')) return boundedImage(u(26) & 16383, u(28) & 16383)
  }
  if (v.getUint16(0) === 0xffd8) {
    let i = 2
    while (i + 8 < bytes.length && bytes[i] === 255) {
      while (bytes[i] === 255) i++
      const marker = bytes[i++],
        len = v.getUint16(i)
      ensure(len >= 2)
      if (marker >= 192 && marker <= 207 && ![196, 200, 204].includes(marker))
        return boundedImage(v.getUint16(i + 5), v.getUint16(i + 3))
      i += len
    }
  }
  throw new Error(warning)
}
async function image(file: File) {
  ensure(file.size <= 20 * MiB)
  imageSize(new Uint8Array(await file.slice(0, 64 * KiB).arrayBuffer()))
  const bitmap = await createImageBitmap(file)
  try {
    boundedImage(bitmap.width, bitmap.height)
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    ensure(ctx)
    for (let edge = 1536; edge >= 384; edge /= 2) {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height))
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const url = canvas.toDataURL('image/jpeg', 0.82)
      if (url.startsWith('data:image/jpeg;base64,') && url.split(',')[1].length <= 2 * MiB) return url
    }
    throw new Error(warning)
  } finally {
    bitmap.close()
  }
}

interface Entry {
  offset: number
  packed: number
  size: number
  method: number
}
// The central directory gives compressed lengths even with data descriptors.
// Never allocate from its declared sizes; enforce every limit again on output.
function directory(bytes: Uint8Array, office: boolean) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u = (i: number) => v.getUint16(i, true),
    n = (i: number) => v.getUint32(i, true)
  let end = bytes.length - 22
  while (end >= 0 && end >= bytes.length - 65557 && n(end) !== 0x06054b50) end--
  ensure(end >= 0 && n(end) === 0x06054b50 && u(end + 10) <= 500)
  const entries = new Map<string, Entry>()
  let truncated = u(end + 10) > 400
  let i = n(end + 16)
  for (let k = 0; k < u(end + 10); k++) {
    ensure(n(i) === 0x02014b50)
    const name = new TextDecoder().decode(bytes.subarray(i + 46, i + 46 + u(i + 28)))
    if (name.split('/').length > 4) truncated = true
    const local = n(i + 42),
      packed = n(i + 20),
      size = n(i + 24),
      method = u(i + 10)
    ensure(n(local) === 0x04034b50)
    const offset = local + 30 + u(local + 26) + u(local + 28)
    ensure(offset + packed <= end)
    if (
      !(u(i + 8) & 1) &&
      safe(name) &&
      (office ? xmlEntry.test(name) : !archive.test(name)) &&
      (office || k < 400)
    ) {
      ensure(!entries.has(name))
      entries.set(name, { offset, packed, size, method })
    }
    i += 46 + u(i + 28) + u(i + 30) + u(i + 32)
  }
  return { entries, truncated }
}
function unpack(bytes: Uint8Array, e: Entry, limit: number, charge: (n: number) => void, partial = false) {
  const { offset, packed, size, method } = e
  ensure((method === 0 || method === 8) && size <= packed * 30 && (partial || size <= limit))
  const out = new Uint8Array(Math.min(size, limit))
  let used = 0
  function consume(chunk: Uint8Array) {
    const take = partial ? Math.min(chunk.length, limit - used) : chunk.length
    // Account for the full callback, including bytes beyond the requested prefix.
    charge(chunk.length)
    ensure(used + chunk.length <= size && used + chunk.length <= packed * 30 && used + take <= out.length)
    out.set(chunk.subarray(0, take), used)
    used += take
  }
  if (!method) {
    ensure(size === packed)
    consume(bytes.subarray(offset, offset + out.length))
  } else {
    const stream = new Inflate(consume)
    for (let i = 0; i < packed; i += 1024) {
      stream.push(bytes.subarray(offset + i, offset + Math.min(i + 1024, packed)), i + 1024 >= packed)
      if (partial && used === limit) break
    }
  }
  ensure(used === out.length)
  return out
}
function officeText(bytes: Uint8Array) {
  let total = 0
  const chunks: string[] = []
  for (const [path, e] of directory(bytes, true).entries) {
    const xml = text(
      unpack(bytes, e, 2 * MiB, (n) => {
        total += n
        ensure(total <= 8 * MiB)
      }),
    )
    ensure(!/<!DOCTYPE/i.test(xml))
    const doc = new DOMParser().parseFromString(xml, 'application/xml')
    ensure(!doc.querySelector('parsererror'))
    const tags = path.startsWith('xl/') ? ['si', 'c'] : ['p', 'h']
    for (const el of doc.getElementsByTagName('*'))
      if (tags.includes(el.localName)) chunks.push(el.textContent ?? '')
  }
  ensure(chunks.length)
  return chunks.join('\n')
}

interface Source {
  meta: ContextSourceMeta
  body?: string
  files?: Map<string, File>
  zip?: { bytes: Uint8Array; entries: Map<string, Entry>; used: number; cache: Map<string, string> }
}
const sources = new Map<string, Source>()
function get(id: string) {
  const s = sources.get(id)
  ensure(s, '资料已失效，请重新关联')
  return s
}
// Only emit whole redaction markers, including at offset and budget boundaries.
function excerpt(text: string, start: number, end: number) {
  for (const match of text.matchAll(/\[已隐去\]|\[本机路径\]/g)) {
    const left = match.index, right = left + match[0].length
    if (left >= end) break
    if (left < start && start < right) start = right
    if (left < end && end < right) end = left
  }
  return text.slice(start, end)
}
function register(s: Source, body?: string, limit = 60000) {
  if (body !== undefined) {
    const clean = redactContext(body)
    s.body = excerpt(clean, 0, limit)
    s.meta.redacted = body !== clean
    s.meta.truncated = !!s.meta.truncated || clean.length > limit
    s.meta.preview_text = s.body.slice(0, 2000)
    s.meta.summary = s.body.slice(0, 120)
  }
  sources.set(s.meta.id, s)
  return { ...s.meta }
}
function meta(name: string, kind: ContextSourceMeta['kind']): ContextSourceMeta {
  return {
    id: crypto.randomUUID(),
    name: redactContext(name).slice(0, 60),
    kind,
    persisted: false,
    summary: '',
    created_at: Date.now(),
  }
}
async function registerFile(file: File) {
  ensure(safe(file.name), '这份资料可能包含敏感信息，请换一份')
  const m = { ...meta(file.name, 'file'), byte_size: file.size }
  if (/\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name) || file.type.startsWith('image/')) {
    return register({
      meta: { ...m, kind: 'image', mime: 'image/jpeg', summary: '图片', image_data_url: await image(file) },
    })
  }
  if (/\.pdf$/i.test(file.name)) return register({ meta: { ...m, parse_warning: pdfHint, summary: pdfHint } })
  if (/\.(docx|xlsx|pptx|odt|zip)$/i.test(file.name)) {
    const zip = /\.zip$/i.test(file.name)
    ensure(file.size <= (zip ? 15 : 10) * MiB)
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (!zip) return register({ meta: m }, officeText(bytes))
    const { entries, truncated } = directory(bytes, false)
    return register({
      meta: { ...m, kind: 'archive', truncated, summary: entries.size + ' 项资料', entry_count: entries.size },
      zip: { bytes, entries, used: 0, cache: new Map() },
    })
  }
  m.truncated = file.size > 64 * KiB
  return register({ meta: m }, text(new Uint8Array(await file.slice(0, 64 * KiB).arrayBuffer())), 64 * KiB)
}
function registerFolder(files: File[]) {
  const root = files[0]?.webkitRelativePath.split('/')[0]
  ensure(root && safe(root))
  const map = new Map<string, File>()
  let truncated = files.length > 400
  for (const f of files.slice(0, 400)) {
    const path = f.webkitRelativePath.slice(root.length + 1)
    if (path.split('/').length > 4) truncated = true
    if (f.webkitRelativePath.startsWith(root + '/') && safe(path) && !archive.test(path)) map.set(path, f)
  }
  return folderSource(root, map, truncated)
}
function folderSource(root: string, files: Map<string, File>, truncated: boolean) {
  return register({
    meta: { ...meta(root, 'folder'), entry_count: files.size, summary: files.size + ' 项资料', truncated },
    files,
  })
}
async function droppedFolder(root: FileSystemDirectoryEntry) {
  ensure(safe(root.name))
  const files = new Map<string, File>()
  let visited = 0, depthLimited = false
  async function walk(dir: FileSystemDirectoryEntry, prefix: string, depth: number) {
    const reader = dir.createReader()
    while (visited < 400) {
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
        reader.readEntries(resolve, reject),
      )
      if (!batch.length) break
      for (const child of batch) {
        if (visited++ >= 400) return
        const path = prefix + child.name
        if (!safe(path)) continue
        if (child.isDirectory && depth >= 4) depthLimited = true
        if (child.isDirectory && depth < 4)
          await walk(child as FileSystemDirectoryEntry, path + '/', depth + 1)
        if (child.isFile && !archive.test(path)) {
          const file = await new Promise<File>((resolve, reject) =>
            (child as FileSystemFileEntry).file(resolve, reject),
          )
          files.set(path, file)
        }
      }
    }
  }
  await walk(root, '', 1)
  return folderSource(root.name, files, depthLimited || visited >= 400)
}
function paths(s: Source) {
  return [...(s.files?.keys() ?? s.zip?.entries.keys() ?? [])]
}
async function body(s: Source, path?: string) {
  if (!path) return s.body ?? ''
  ensure(safe(path))
  if (s.zip) {
    const z = s.zip
    const entry = z.entries.get(path)
    ensure(entry)
    if (!z.cache.has(path)) {
      ensure(z.used < 256 * KiB)
      const bytes = unpack(
        z.bytes,
        entry,
        64 * KiB,
        (n) => {
          z.used += n
          ensure(z.used <= 256 * KiB)
        },
        true,
      )
      z.cache.set(path, redactContext(text(bytes)))
    }
    return z.cache.get(path)!
  }
  const file = s.files?.get(path)
  ensure(file)
  return redactContext(text(new Uint8Array(await file.slice(0, 64 * KiB).arrayBuffer())))
}

export function browserMaterial(edit: LibraryEdit, old?: ContextSourceMeta): ContextSourceMeta {
  const source = sources.get(edit.source_id ?? edit.id)
  const base = edit.source_id ? source?.meta : (old ?? source?.meta)
  ensure(edit.source_id ? source && old && edit.source_id !== edit.id : base || edit.note_text != null)
  const m = { ...(base ?? meta('文字备忘', 'note')), id: edit.id, persisted: true, updated_at: Date.now() }
  if (old && edit.source_id) ensure(old.kind === m.kind)
  m.name = redactContext(edit.name ?? m.name).slice(0, 60)
  ensure(m.name.trim())
  m.user_note = redactContext(edit.user_note ?? old?.user_note ?? '').slice(0, 120)
  m.linked_goal_id = edit.linked_goal_id === undefined ? old?.linked_goal_id : edit.linked_goal_id
  m.created_at = old?.created_at ?? m.created_at
  if (m.kind === 'paste' || m.kind === 'note') {
    m.kind = 'note'
    m.note_text = redactContext(edit.note_text ?? m.note_text ?? source?.body ?? '')
    ensure(m.note_text.length <= 20000)
    m.summary = m.note_text.slice(0, 120)
  }
  delete m.preview_text
  m.availability = source || m.kind === 'note' || m.image_data_url ? 'ready' : 'missing'
  return m
}
export function syncBrowserLibrary(rows: ContextSourceMeta[], reset = false, edit?: LibraryEdit) {
  libraryKinds.clear()
  for (const row of rows) libraryKinds.set(row.id, row.kind)
  if (reset) sources.clear()
  if (edit?.source_id) {
    const source = get(edit.source_id)
    sources.set(edit.id, { ...source, meta: { ...source.meta, id: edit.id } })
    sources.delete(edit.source_id)
  }
  for (const [id, s] of sources) if (s.meta.persisted && !rows.some((m) => m.id === id)) sources.delete(id)
  for (const m of rows) {
    let s = sources.get(m.id)
    if (m.kind === 'note' || m.image_data_url) s = { meta: m, body: m.note_text }
    m.availability = s ? 'ready' : 'missing'
    if (s) {
      if (s.body) m.preview_text = s.body.slice(0, 2000)
      sources.set(m.id, { ...s, meta: { ...m } })
    }
  }
}

export interface ContextBridge {
  setDropTarget(target: ContextTarget): Promise<void>
  pickFiles(): Promise<ContextSourceMeta[]>
  pickFolder(): Promise<ContextSourceMeta[]>
  registerPaste(text: string, name?: string): Promise<ContextSourceMeta>
  registerImage(file: File): Promise<ContextSourceMeta>
  listEntries(id: string, subpath?: string, maxDepth?: number): Promise<{ entries: string[]; truncated: boolean }>
  readExcerpt(id: string, subpath?: string, startOffset?: number, maxChars?: number): Promise<ContextExcerpt>
  searchText(id: string, query: string, maxHits?: number): Promise<ContextExcerpt[]>
  revoke(ids: string[]): Promise<void>
  relink(id: string): Promise<void>
}
function pick(folder: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.webkitdirectory = folder
    input.onchange = () => resolve(Array.from(input.files ?? []).slice(0, folder ? 401 : 8))
    input.oncancel = () => resolve([])
    input.click()
  })
}
export class BrowserContextBridge implements ContextBridge {
  constructor(private write?: (command: 'upsert_library_material', edit: LibraryEdit) => Promise<void>) {}
  async setDropTarget(_target: ContextTarget) {}
  async registerDrop(data: DataTransfer) {
    // Capture handles synchronously: the browser clears the data store after drop.
    const items = Array.from(data.items)
      .slice(0, 8)
      .map((item) => ({ entry: item.webkitGetAsEntry?.(), file: item.getAsFile() }))
    const added: ContextSourceMeta[] = []
    try {
      for (const { entry, file } of items) {
        if (entry?.isDirectory) added.push(await droppedFolder(entry as FileSystemDirectoryEntry))
        else if (file) added.push(await registerFile(file))
      }
      ensure(added.filter((m) => m.kind === 'image').length <= 4, '一次最多添加 4 张图片')
      return added
    } catch (err) {
      await this.revoke(added.map((s) => s.id))
      throw err
    }
  }
  async registerFiles(files: File[]) {
    if (files[0]?.webkitRelativePath) return [registerFolder(files)]
    const added: ContextSourceMeta[] = []
    try {
      for (const file of files.slice(0, 8)) added.push(await registerFile(file))
      ensure(added.filter((m) => m.kind === 'image').length <= 4, '一次最多添加 4 张图片')
      return added
    } catch (err) {
      await this.revoke(added.map((s) => s.id))
      throw err
    }
  }
  async pickFiles() {
    return this.registerFiles(await pick(false))
  }
  async pickFolder() {
    return this.registerFiles(await pick(true))
  }
  async registerPaste(value: string, name = '粘贴文字') {
    ensure(value.length <= 20000)
    return register({ meta: meta(name, 'paste') }, value)
  }
  async registerImage(file: File) {
    return registerFile(file)
  }
  async listEntries(id: string, subpath = '', maxDepth = 4) {
    const s = get(id)
    const matching = paths(s).filter((p) => !subpath || p.startsWith(subpath + '/'))
    const entries = matching.filter((p) => p.split('/').length <= Math.min(maxDepth, 4)).slice(0, 120)
    return { entries, truncated: !!s.meta.truncated || entries.length < matching.length }
  }
  async readExcerpt(id: string, subpath?: string, startOffset = 0, maxChars = 3500) {
    const s = get(id)
    const content = await body(s, subpath)
    const start = Math.max(0, startOffset),
      end = start + Math.max(0, Math.min(3500, maxChars))
    const size = subpath ? (s.files?.get(subpath)?.size ?? s.zip?.entries.get(subpath)?.size) : undefined
    return {
      text: excerpt(content, start, end),
      subpath,
      truncated: content.length > end || (size != null ? size > 64 * KiB : !!s.meta.truncated),
      parse_warning: s.meta.parse_warning,
      image_data_url: s.meta.image_data_url,
    }
  }
  async searchText(id: string, query: string, maxHits = 10) {
    const s = get(id),
      hits: ContextExcerpt[] = []
    let used = 0
    for (const path of s.body !== undefined ? [undefined] : paths(s).slice(0, 300)) {
      if (!query.trim() || hits.length >= Math.min(20, maxHits)) break
      if (path) used += Math.min(s.files?.get(path)?.size ?? s.zip?.entries.get(path)?.size ?? 0, 64 * KiB)
      if (used > MiB) break
      try {
        const clean = await body(s, path)
        const index = clean.indexOf(query)
        if (index >= 0)
          hits.push({
            text: excerpt(clean, Math.max(0, index - 80), index + 160),
            subpath: path,
            truncated: true,
          })
      } catch {
        continue
      }
    }
    return hits
  }
  async revoke(ids: string[]) {
    for (const id of ids) if (!sources.get(id)?.meta.persisted) sources.delete(id)
  }
  async relink(id: string) {
    ensure(this.write, '请通过资料库重新关联')
    const files = await pick(sources.get(id)?.meta.kind === 'folder' || libraryKinds.get(id) === 'folder')
    if (!files.length) return
    const [m] = await this.registerFiles(files[0].webkitRelativePath ? files : files.slice(0, 1))
    try {
      await this.write('upsert_library_material', { id, source_id: m.id })
    } finally {
      await this.revoke([m.id])
    }
  }
}
const libraryKinds = new Map<string, string>()
export class TauriContextBridge implements ContextBridge {
  setDropTarget(target: ContextTarget) {
    return invoke<void>('set_context_drop_target', { target })
  }
  pickFiles() {
    return invoke<ContextSourceMeta[]>('pick_context_files')
  }
  pickFolder() {
    return invoke<ContextSourceMeta[]>('pick_context_folder')
  }
  registerPaste(text: string, name = '粘贴文字') {
    return invoke<ContextSourceMeta>('register_context_paste', { text, name })
  }
  async registerImage(file: File) {
    ensure(file.size <= 20 * MiB)
    return invoke<ContextSourceMeta>('register_context_image_bytes', {
      name: file.name,
      bytes: Array.from(new Uint8Array(await file.arrayBuffer())),
    })
  }
  listEntries(id: string, subpath = '', maxDepth = 4) {
    return invoke<{ entries: string[]; truncated: boolean }>('list_context_entries', { id, subpath, maxDepth })
  }
  readExcerpt(id: string, subpath?: string, startOffset = 0, maxChars = 3500) {
    return invoke<ContextExcerpt>('read_context_excerpt', { id, subpath, startOffset, maxChars })
  }
  searchText(id: string, query: string, maxHits = 10) {
    return invoke<ContextExcerpt[]>('search_context_text', { id, query, maxHits })
  }
  revoke(ids: string[]) {
    return invoke<void>('revoke_context_sources', { ids })
  }
  relink(id: string) {
    return invoke<void>('relink_library_material', { id })
  }
}
