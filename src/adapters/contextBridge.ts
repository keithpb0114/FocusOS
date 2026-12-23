import { invoke } from '@tauri-apps/api/core'
import { Inflate } from 'fflate'
import { linkedTaskIds, type ContextSourceMeta, type ContextTarget, type ContextExcerpt, type LibraryEdit } from '../domain/context'
import { redactContext } from '../domain/memoryPrivacy'

const KiB = 1024,
  MiB = KiB * KiB
const warning = '文件格式损坏或无法安全读取，请检查文件后重试'
const encrypted = '这份文件已加密保护，无法直接读取，请解密或复制/截图重点内容'
const binary = '暂不支持直接读取这类二进制文件，可复制文字或截图添加'
const bomb = '压缩文件展开过大，已停止读取，请解压后添加文件夹'
const pdfHint = '桌面版支持直接解析 PDF，浏览器预览态可截图或复制关键页粘贴'
const xmlEntry =
  /^(word\/(document|header\d+|footer\d+)|ppt\/slides\/slide\d+|xl\/(sharedStrings|worksheets\/sheet\d+)|content)\.xml$/i
const blocked =
  /^(?:\.git|\.svn|\.hg|node_modules|target|dist|build|\.venv|venv|\.ssh|\.aws|\.idea|\.next|__pycache__|\.npmrc|\.netrc|id_rsa|id_ed25519)$|^\.env|secret|credential|token|\.(?:pem|key|pfx|p12)$/i
const archive = /\.(zip|rar|7z|tar|gz|bz2|xz|docx|xlsx|pptx|odt)$/i
function ensure(ok: unknown, msg = warning): asserts ok {
  if (!ok) throw new Error(msg)
}
function safe(path: string) {
  const parts = path.split('/')
  return (
    path.length <= 512 && parts.length <= 12 &&
    parts.every(
      (p) => p && !/[ .]$/.test(p) && !/[\\:\0]/.test(p) && !blocked.test(p) && redactContext(p) === p,
    )
  )
}
function text(bytes: Uint8Array) {
  ensure(!bytes.includes(0), binary)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: bytes.length === 64 * KiB })
  } catch { throw new Error(binary) }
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
  if (/^GIF8[79]a/.test(magic)) {
    ensure(bytes.length >= 13)
    const screen = boundedImage(u(6), u(8))
    const packed = bytes[10]
    let i = 13 + (packed & 0x80 ? 3 * (2 << (packed & 7)) : 0)
    while (bytes[i] === 0x21) {
      i += 2 // extension introducer and label
      while (bytes[i]) i += 1 + bytes[i]
      ensure(bytes[i++] === 0)
    }
    ensure(bytes[i] === 0x2c && i + 10 <= bytes.length)
    const [w, h] = boundedImage(u(i + 5), u(i + 7))
    boundedImage(u(i + 1) + w, u(i + 3) + h)
    return screen
  }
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
function encodeImage(canvas: HTMLCanvasElement, limit: number) {
  for (const quality of [undefined, 0.9, 0.85, 0.75, 0.6, 0.4, 0.25, 0.1]) {
    const mime = quality == null ? 'image/png' : 'image/jpeg'
    const url = canvas.toDataURL(mime, quality)
    const prefix = 'data:' + mime + ';base64,'
    const padding = url.endsWith('==') ? 2 : url.endsWith('=') ? 1 : 0
    if (url.startsWith(prefix) && (url.length - prefix.length) * 0.75 - padding <= limit) return url
  }
  throw new Error(warning)
}

async function image(file: File) {
  ensure(file.size <= 20 * MiB, '图片超过 20 MB，请缩小后再添加')
  const head = new Uint8Array(await file.slice(0, 64 * KiB).arrayBuffer())
  // GIF extensions before the first frame can exceed the usual header window.
  imageSize(head[0] === 0x47 && file.size > head.length ? new Uint8Array(await file.arrayBuffer()) : head)
  const mime = ({ 137: 'image/png', 255: 'image/jpeg', 82: 'image/webp' } as Record<number, string>)[head[0]]
  const bitmap = await createImageBitmap(file)
  try {
    const { width: w, height: h } = bitmap
    boundedImage(w, h)
    const short = Math.min(w, h), long = Math.max(w, h)
    const slice = long > 1600 && long * 5 >= short * 11
    if (!slice && mime && long <= 2048 && file.size <= 2 * MiB) {
      const bytes = new Uint8Array(await file.arrayBuffer())
      let raw = ''
      for (let i = 0; i < bytes.length; i += 32768)
        raw += String.fromCharCode(...bytes.subarray(i, i + 32768))
      return { mime, summary: '图片', image_data_url: 'data:' + mime + ';base64,' + btoa(raw) }
    }
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    ensure(ctx)
    const scale = Math.min(1, slice ? 1400 / short : 2048 / long)
    const width = Math.max(1, Math.round(w * scale)), height = Math.max(1, Math.round(h * scale))
    const length = Math.max(width, height)
    const urls: string[] = []
    let end = 0
    for (const start of [0, 1280, 2560, 3840]) {
      end = slice ? Math.min(start + 1400, length) : length
      canvas.width = w > h ? end - start : width
      canvas.height = h >= w ? end - start : height
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(bitmap, w > h ? -start : 0, h >= w ? -start : 0, width, height)
      urls.push(encodeImage(canvas, slice ? 1536 * KiB : 2 * MiB))
      if (end === length) break
    }
    const first = urls[0]
    return {
      mime: mime ?? first.slice(5, first.indexOf(';')),
      summary: slice ? `长图已自动切为 ${urls.length} 段高清发送` : '图片',
      image_data_url: first,
      image_data_urls: slice ? urls : undefined,
      truncated: end < length,
      parse_warning: end < length ? '这张长图较长，已自动截取前 4 段高清发送，后面部分如重要可补充截图或文字' : undefined,
    }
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
  while (end >= 0 && end >= bytes.length - 65557) {
    if (n(end) === 0x06054b50 && end + 22 + u(end + 20) === bytes.length) break
    end--
  }
  ensure(end >= 0 && end >= bytes.length - 65557)
  let count = u(end + 10), start = n(end + 16)
  if (end >= 20 && n(end - 20) === 0x07064b50) {
    const record = n(end - 12)
    ensure(record + 56 <= end - 20 && n(record) === 0x06064b50)
    count = n(record + 32)
    start = n(record + 48)
  }
  ensure(start <= end && (!office || count <= 500))
  const entries = new Map<string, Entry>()
  let truncated = count > 50_000
  const decoder = new TextDecoder()
  let i = start
  for (let k = 0; k < Math.min(count, 50_000); k++) {
    ensure(i + 46 <= end && n(i) === 0x02014b50)
    const next = i + 46 + u(i + 28) + u(i + 30) + u(i + 32)
    ensure(next <= end)
    ensure(!(u(i + 8) & 1), encrypted)
    const name = decoder.decode(bytes.subarray(i + 46, i + 46 + u(i + 28)))
    if (name.length > 512 || name.replace(/\/$/, '').split('/').length > 12) truncated = true
    else if (safe(name) && (office ? xmlEntry.test(name) : !archive.test(name)) && (n(i + 38) >>> 28) !== 10) {
      if (entries.size === 5000) {
        truncated = true
        break
      }
      const local = n(i + 42), packed = n(i + 20), size = n(i + 24), method = u(i + 10)
      ensure(local + 30 <= start && n(local) === 0x04034b50)
      ensure(!(u(local + 6) & 1), encrypted)
      const offset = local + 30 + u(local + 26) + u(local + 28)
      ensure(offset + packed <= start && !entries.has(name))
      entries.set(name, { offset, packed, size, method })
    }
    i = next
  }
  return { entries, truncated }
}
function unpack(bytes: Uint8Array, e: Entry, limit: number, charge: (n: number) => void, partial = false) {
  const { offset, packed, size, method } = e
  const cap = packed * (partial ? 100 : 30)
  ensure(method === 0 || method === 8)
  ensure(size <= cap && (partial || size <= limit), bomb)
  const out = new Uint8Array(Math.min(size, limit))
  let used = 0, produced = 0
  function consume(chunk: Uint8Array) {
    const take = partial ? Math.min(chunk.length, limit - used) : chunk.length
    // Account for the full callback, including bytes beyond the requested prefix.
    charge(chunk.length)
    produced += chunk.length
    ensure(produced <= size && produced <= cap && used + take <= out.length, bomb)
    out.set(chunk.subarray(0, take), used)
    used += take
  }
  if (!method) {
    ensure(size === packed)
    consume(bytes.subarray(offset, offset + out.length))
  } else {
    const stream = new Inflate(consume)
    // fflate 0.8 keeps unread bytes in p and a bit cursor in s.p after push.
    // The callback's final flag only reflects the caller's input, not DEFLATE EOF.
    const state = stream as unknown as { p: Uint8Array; s: { p: number; f: number; l?: Uint16Array } }
    ensure(packed > 0)
    for (let i = 0; i < packed; i += 64) {
      try {
        stream.push(bytes.subarray(offset + i, offset + Math.min(i + 64, packed)), i + 64 >= packed)
      } catch (err) {
        throw new Error(err instanceof Error && err.message === bomb ? bomb : warning)
      }
      const fed = Math.min(i + 64, packed)
      const consumed = fed - state.p.length + (state.s.p ? 1 : 0)
      const ended = !!state.s.f && !state.s.l
      if (ended || fed === packed || (partial && size > limit && used === limit)) {
        ensure(produced <= consumed * (partial ? 100 : 30), bomb)
        if (ended) ensure(consumed === packed && produced === size)
        else ensure(fed < packed && partial && size > limit && used === limit)
        break
      }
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
  folder?: Folder
  zip?: { file: File; entries: Map<string, Entry>; truncated: boolean; used: number; cache: Map<string, string> }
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
      meta: { ...m, kind: 'image', ...(await image(file)) },
    })
  }
  if (/\.(rar|7z|tar|gz|bz2|xz)$/i.test(file.name))
    throw new Error('暂仅支持 .zip 压缩包，其他压缩格式请先解压后直接「添加文件夹」')
  if (/\.pdf$/i.test(file.name)) {
    ensure(file.size <= 10 * MiB, 'PDF 超过 10 MB，请拆分后再添加')
    const pdf = new TextDecoder('latin1').decode(await file.arrayBuffer())
    ensure(!/\/Encrypt\b/.test(pdf), encrypted)
    return register({ meta: { ...m, parse_warning: pdfHint, summary: pdfHint } })
  }
  if (/\.(docx|xlsx|pptx|odt|zip)$/i.test(file.name)) {
    const zip = /\.zip$/i.test(file.name)
    ensure(file.size <= (zip ? 50 : 10) * MiB,
      zip ? 'ZIP 超过 50 MB，请解压后直接「添加文件夹」' : 'Office 文件超过 10 MB，请拆分后再添加')
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (!zip) return register({ meta: m }, officeText(bytes))
    const { entries, truncated } = directory(bytes, false)
    return register({
      meta: { ...m, kind: 'archive', truncated, summary: entries.size + ' 项资料', entry_count: entries.size },
      zip: { file, entries, truncated, used: 0, cache: new Map() },
    })
  }
  m.truncated = file.size > 64 * KiB
  return register({ meta: m }, text(new Uint8Array(await file.slice(0, 64 * KiB).arrayBuffer())), 64 * KiB)
}
type Folder = { root: FileSystemDirectoryEntry } | { prefix: string; files: File[] }

async function folderPage(folder: Folder, sub: string, depth: number) {
  ensure(!sub || safe(sub))
  const prefix = sub ? sub + '/' : ''
  const entries = new Map<string, File>()
  let visited = 0, truncated = false
  if ('files' in folder) {
    // webkitdirectory supplies a flat snapshot, not a directory handle.
    const start = folder.prefix + prefix
    for (const file of folder.files) {
      if (!file.webkitRelativePath.startsWith(start)) continue
      if (++visited > 400) {
        truncated = true
        break
      }
      const path = file.webkitRelativePath.slice(folder.prefix.length)
      if (path.slice(prefix.length).split('/').length > depth || path.split('/').length > 12)
        truncated = true
      else if (safe(path) && !archive.test(path)) entries.set(path, file)
    }
  } else {
    async function walk(dir: FileSystemDirectoryEntry, base: string, remaining: number) {
      const reader = dir.createReader()
      while (visited <= 400) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
          reader.readEntries(resolve, () => reject(new Error(warning))),
        )
        if (!batch.length) break
        for (const child of batch) {
          if (++visited > 400) {
            truncated = true
            return
          }
          const path = base + child.name
          if (remaining < 1 || path.split('/').length > 12) {
            truncated = true
            continue
          }
          if (!safe(path)) continue
          if (child.isDirectory) {
            if (remaining <= 1 || path.split('/').length === 12) truncated = true
            else await walk(child as FileSystemDirectoryEntry, path + '/', remaining - 1)
          } else if (child.isFile && !archive.test(path)) {
            entries.set(path, await entryFile(child as FileSystemFileEntry))
          }
        }
      }
    }
    const dir = sub ? await new Promise<FileSystemDirectoryEntry>((resolve, reject) =>
      folder.root.getDirectory(sub, {}, (e) => resolve(e as FileSystemDirectoryEntry), () => reject(new Error(warning))),
    ) : folder.root
    await walk(dir, prefix, depth)
  }
  return { entries, truncated }
}
function entryFile(entry: FileSystemFileEntry) {
  return new Promise<File>((resolve, reject) => entry.file(resolve, () => reject(new Error(warning))))
}
async function folderFile(folder: Folder, path: string) {
  ensure(safe(path) && !archive.test(path))
  if ('files' in folder) {
    const file = folder.files.find((f) => f.webkitRelativePath === folder.prefix + path)
    ensure(file)
    return file
  }
  return entryFile(await new Promise<FileSystemFileEntry>((resolve, reject) =>
    folder.root.getFile(path, {}, (e) => resolve(e as FileSystemFileEntry), () => reject(new Error(warning))),
  ))
}
async function registerFolder(root: string, folder: Folder) {
  ensure(root && safe(root))
  const { entries, truncated } = await folderPage(folder, '', 4)
  return register({
    meta: { ...meta(root, 'folder'), entry_count: entries.size, summary: entries.size + ' 项资料', truncated },
    folder,
  })
}
async function body(s: Source, path?: string, file?: File) {
  if (!path) return s.body ?? ''
  ensure(safe(path))
  if (s.zip) {
    const z = s.zip
    const entry = z.entries.get(path)
    ensure(entry)
    if (!z.cache.has(path)) {
      ensure(z.used < MiB, bomb)
      const packed = await z.file.slice(entry.offset, entry.offset + entry.packed).arrayBuffer()
      if (z.cache.has(path)) return z.cache.get(path)!
      ensure(z.used + Math.min(entry.size, 64 * KiB) <= MiB, bomb)
      const bytes = unpack(
        new Uint8Array(packed),
        { ...entry, offset: 0 },
        64 * KiB,
        (n) => {
          z.used += n
          ensure(z.used <= MiB, bomb)
        },
        true,
      )
      z.cache.set(path, redactContext(text(bytes)))
    }
    return z.cache.get(path)!
  }
  file ??= s.folder && await folderFile(s.folder, path)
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
  m.linked_task_ids = linkedTaskIds(edit.linked_task_ids ?? old?.linked_task_ids)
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
    input.onchange = () => {
      const files = Array.from(input.files ?? [])
      resolve(folder ? files : files.slice(0, 8))
    }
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
        if (entry?.isDirectory) added.push(await registerFolder(entry.name, { root: entry as FileSystemDirectoryEntry }))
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
    if (files[0]?.webkitRelativePath) {
      const root = files[0].webkitRelativePath.split('/')[0]
      const prefix = root + '/'
      const snapshot = files.filter((file) => {
        const path = file.webkitRelativePath.slice(prefix.length)
        return file.webkitRelativePath.startsWith(prefix) && safe(path) && !archive.test(path)
      })
      return [await registerFolder(root, { prefix, files: snapshot })]
    }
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
    ensure(!subpath || safe(subpath))
    const depth = Math.min(maxDepth, 4)
    if (s.folder) {
      const page = await folderPage(s.folder, subpath, depth)
      return { entries: [...page.entries.keys()].slice(0, 120), truncated: page.truncated || page.entries.size > 120 }
    }
    const prefix = subpath ? subpath + '/' : ''
    const entries: string[] = []
    let visited = 0, truncated = !!s.zip?.truncated
    for (const path of s.zip?.entries.keys() ?? []) {
      if (!path.startsWith(prefix)) continue
      if (path.slice(prefix.length).split('/').length > depth || entries.length >= 120) truncated = true
      else entries.push(path)
      if (++visited === 400) {
        truncated = true
        break
      }
    }
    return { entries, truncated }
  }
  async readExcerpt(id: string, subpath?: string, startOffset = 0, maxChars = 3500): Promise<ContextExcerpt> {
    const s = get(id)
    const file = subpath && s.folder ? await folderFile(s.folder, subpath) : undefined
    const content = await body(s, subpath, file)
    const start = Math.max(0, startOffset),
      end = start + Math.max(0, Math.min(3500, maxChars))
    const size = subpath ? (file?.size ?? s.zip?.entries.get(subpath)?.size) : undefined
    return {
      text: excerpt(content, start, end),
      subpath,
      truncated: content.length > end || (size != null ? size > 64 * KiB : !!s.meta.truncated),
      parse_warning: s.meta.parse_warning,
      image_data_url: s.meta.image_data_url,
      image_data_urls: s.meta.image_data_urls,
    }
  }
  async searchText(id: string, query: string, maxHits = 10) {
    const s = get(id),
      hits: ContextExcerpt[] = []
    let used = 0
    const files = s.folder ? (await folderPage(s.folder, '', 12)).entries : undefined
    const paths = [...(files?.keys() ?? s.zip?.entries.keys() ?? [])]
    for (const path of s.body !== undefined ? [undefined] : paths.slice(0, 300)) {
      if (!query.trim() || hits.length >= Math.min(20, maxHits)) break
      if (path) used += Math.min(files?.get(path)?.size ?? s.zip?.entries.get(path)?.size ?? 0, 64 * KiB)
      if (used > MiB) break
      try {
        const clean = await body(s, path, path ? files?.get(path) : undefined)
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
    ensure(file.size <= 20 * MiB, '图片超过 20 MB，请缩小后再添加')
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
