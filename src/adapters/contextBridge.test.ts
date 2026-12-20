import { expect, it, vi } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { BrowserContextBridge, imageSize, syncBrowserLibrary } from './contextBridge'
import { BrowserStorageAdapter, emptyData } from './storageAdapter'
import { exportData, parseBackup } from '../orchestrator/dataPortability'
import { hasSensitiveCredential, redactContext, redactLocalPaths } from '../domain/memoryPrivacy'

const context = new BrowserContextBridge()
function zip(files: Record<string, string>, name = 'files.zip') {
  const bytes = zipSync(
    Object.fromEntries(Object.entries(files).map(([name, body]) => [name, strToU8(body)])),
  )
  return new File([Uint8Array.from(bytes)], name)
}
const pem = '-----BEGIN RSA PRIVATE KEY-----\ninner_private_chunk\n-----END RSA PRIVATE KEY-----'
it('凭据与多行私钥先整体脱敏，截断私钥不能泄漏，搜索与切片只看安全内容', async () => {
  expect(hasSensitiveCredential(pem)).toBe(true)
  expect(redactContext(pem.split('-----END')[0])).not.toContain('inner_private')
  const source = await context.registerPaste('a\n' + pem + '\npassword=abc123\n尾段')
  expect(source.preview_text).not.toMatch(/inner_private|abc123/)
  expect((await context.readExcerpt(source.id, undefined, 4)).text).toContain('尾段')
  expect(await context.searchText(source.id, 'private')).toEqual([])
  await context.revoke([source.id])
  await expect(context.readExcerpt(source.id)).rejects.toThrow()
})
it.each(['password=hidden', '/home/alice/file'])('脱敏占位符不能被偏移或长度切成证据：%s', async (value) => {
  const source = await context.registerPaste(value)
  expect(source.preview_text).toMatch(/^\[(已隐去|本机路径)\]$/)
  expect((await context.readExcerpt(source.id, undefined, 1)).text).toBe('')
  expect((await context.readExcerpt(source.id, undefined, 0, 3)).text).toBe('')
  const mixed = await context.registerPaste(value + '\n正文')
  expect((await context.readExcerpt(mixed.id, undefined, 1)).text.trim()).toBe('正文')
})
it('资料库独立白名单、旧档案兼容、导入清空路径和同 ID 内存授权', async () => {
  let value = ''
  const db = new BrowserStorageAdapter({
    getItem: () => value,
    setItem: (_, v) => {
      value = v
    },
  })
  const d = emptyData()
  const profile = { ...d.user_profile, role_stage: '学生', completed_at: 1 }
  await db.write('save_user_profile', profile)
  const [m] = await context.registerFiles([new File(['正文'], 'report.txt')])
  await db.write('upsert_library_material', { id: m.id, user_note: 'C:\\Users\\Alice\\file' })
  await db.write('upsert_library_material', { id: 'note', name: '备忘', note_text: '方向\n' + pem })
  const state = await db.load()
  expect(state.user_profile).toEqual(profile)
  expect(state.material_library[0].note_text).not.toContain('inner_private')
  expect((await context.readExcerpt(m.id)).text).toBe('正文')
  state.execution_preferences.resistance['D:/Alice/folder'] = 1
  state.thought_threads = [
    {
      id: 't',
      title: '\\\\server\\share\\folder',
      messages: [
        { id: 'm', role: 'user', content: 'data:image/jpeg;base64,binary\n/Users/Alice/f', created_at: 1 },
      ],
      created_at: 1,
      updated_at: 1,
    },
  ]
  Object.assign(state.material_library[1], {
    source_path: 'raw',
    managed_rel_path: 'raw',
    image_data_url: 'binary',
    image_data_urls: ['binary', 'binary'],
    preview_text: 'preview',
    summary: '/home/alice/key',
  })
  const data = exportData(state)
  expect(data).not.toMatch(
    /source_path|managed_rel_path|image_data_url|preview_text|binary|Alice|alice|server/,
  )
  expect(redactLocalPaths('D:/foo\n\\\\host\\share\\file\n/home/abc\n/Users/a')).toBe(
    Array(4).fill('[本机路径]').join('\n'),
  )
  const payload = JSON.parse(data)
  Object.assign(payload.material_library[1], {
    source_path: 'file',
    image_data_url: 'binary',
    availability: 'ready',
  })
  await db.write('import_data', parseBackup(JSON.stringify(payload)))
  const loaded = await db.load()
  expect(loaded.material_library.map((s) => s.availability)).toEqual(['ready', 'missing'])
  expect(loaded.user_profile).toEqual(profile)
  await expect(context.readExcerpt(m.id)).rejects.toThrow()
  expect((await context.readExcerpt('note')).text).toContain('方向')
  const [replacement] = await context.registerFiles([new File(['重新授权'], 'replacement.txt')])
  await db.write('upsert_library_material', { id: m.id, source_id: replacement.id })
  expect((await context.readExcerpt(m.id)).text).toBe('重新授权')
  await db.write('delete_library_material', { id: m.id })
  await expect(context.readExcerpt(m.id)).rejects.toThrow()
  delete payload.user_profile
  delete payload.material_library
  expect(parseBackup(JSON.stringify(payload)).user_profile).toEqual(d.user_profile)
})
it('ZIP 流式解压、目录过滤、超膨胀和代码大小边界', async () => {
  const [m] = await context.registerFiles([
    zip({
      'ok.md': pem + '\n文档',
      'nested.zip': 'zip',
      '../bad': 'bad',
      '.env.dev': 'bad',
      'a/token.ts': 'bad',
      'bomb.txt': 'A'.repeat(100000),
    }),
  ])
  expect(await context.listEntries(m.id)).toEqual({ entries: ['ok.md', 'bomb.txt'], truncated: false })
  expect((await context.readExcerpt(m.id, 'ok.md')).text).toContain('文档')
  expect(await context.searchText(m.id, 'inner_private')).toEqual([])
  await expect(context.readExcerpt(m.id, 'bomb.txt')).rejects.toThrow()
  await expect(context.readExcerpt(m.id, '../bad')).rejects.toThrow()
  const [code, pdf] = await context.registerFiles([
    new File(['x'.repeat(65536) + 'tail'], 'test.ts'),
    new File(['dummy'], 'test.pdf'),
  ])
  expect(code.truncated).toBe(true)
  expect(await context.searchText(code.id, 'tail')).toEqual([])
  expect(pdf.parse_warning).toContain('桌面版')
})
it('拒绝虚增压缩长度并追加填充的 DEFLATE 条目', async () => {
  for (const content of ['A'.repeat(60000), 'normal text']) {
    const raw = zipSync({ 'a.txt': strToU8(content) })
    const view = new DataView(raw.buffer, raw.byteOffset)
    const central = view.getUint32(raw.length - 6, true)
    const padded = new Uint8Array(raw.length + 1024)
    padded.set(raw.subarray(0, central))
    padded.set(raw.subarray(central), central + 1024)
    const result = new DataView(padded.buffer)
    const packed = view.getUint32(central + 20, true) + 1024
    result.setUint32(18, packed, true)
    result.setUint32(central + 1024 + 20, packed, true)
    result.setUint32(padded.length - 6, central + 1024, true)
    const [m] = await context.registerFiles([new File([padded], 'padded.zip')])
    await expect(context.readExcerpt(m.id, 'a.txt')).rejects.toThrow()
  }
})

it('ZIP 按前缀计入 400 项预算，深度过滤不能让第 401 项进入当前页', async () => {
  const [m] = await context.registerFiles([zip({
    'other/file.ts': 'outside',
    ...Object.fromEntries(Array.from({ length: 399 }, (_, i) => ['src/deep/' + i, 'x'])),
    'src/400.ts': 'ok',
    'src/401.ts': 'later',
  })])
  expect(await context.listEntries(m.id, 'src', 1)).toEqual({ entries: ['src/400.ts'], truncated: true })
  expect(await context.listEntries(m.id, 'other', 1)).toEqual({ entries: ['other/file.ts'], truncated: false })
})

it('pickFolder 与重新关联保留第 402 项之后的授权快照', async () => {
  const bridge = new BrowserContextBridge(async (_, edit) => syncBrowserLibrary([], false, edit))
  let version = 'initial'
  vi.stubGlobal('document', {
    createElement: () => ({
      files: [...Array.from({ length: 402 }, (_, i) => 'src/' + i), 'last/code.ts'].map((path) => {
        const f = new File([version], path.split('/').pop()!)
        Object.defineProperty(f, 'webkitRelativePath', { value: 'root/' + path })
        return f
      }),
      onchange: () => {},
      click() { this.onchange() },
    }),
  })
  try {
    const [m] = await bridge.pickFolder()
    expect(m.truncated).toBe(true)
    expect(await bridge.listEntries(m.id, 'last')).toEqual({ entries: ['last/code.ts'], truncated: false })
    expect((await bridge.readExcerpt(m.id, 'last/code.ts')).text).toBe(version)
    version = 'relinked'
    await bridge.relink(m.id)
    expect((await bridge.listEntries(m.id, 'last')).entries).toEqual(['last/code.ts'])
    expect((await bridge.readExcerpt(m.id, 'last/code.ts')).text).toBe(version)
  } finally {
    vi.unstubAllGlobals()
  }
})
it('600+ 项 ZIP 忽略依赖目录，按相对深度钻取并读取中高压缩比代码', async () => {
  const path = 'repo/src/components/ui/forms/widgets/Button.tsx'
  const snippet = 'function sum(a,b){ return a+b; }\n'.repeat(100)
  const [m] = await context.registerFiles([zip({
    ...Object.fromEntries(Array.from({ length: 610 }, (_, i) => ['src/' + i + '.ts', 'ok'])),
    'node_modules/a.js': 'ignore',
    [path]: snippet,
  })])
  expect(m.entry_count).toBe(611)
  const root = await context.listEntries(m.id)
  expect(root.entries).toHaveLength(120)
  expect(root.truncated).toBe(true)
  expect(await context.listEntries(m.id, 'repo/src', 4)).toEqual({ entries: [], truncated: true })
  expect(await context.listEntries(m.id, 'repo/src/components', 4)).toEqual({ entries: [path], truncated: false })
  expect((await context.readExcerpt(m.id, path)).text).toBe(snippet)
  await expect(context.readExcerpt(m.id, 'node_modules/a.js')).rejects.toThrow()
})

it('文件夹概览之外可按子目录懒浏览，搜索可到 12 层，越界路径不可读', async () => {
  const deep = 'a/b/c/d/e/f/g/code.ts'
  const files = [deep, 'a/node_modules/skip.ts', ...Array.from({ length: 405 }, (_, i) => 'src/' + i + '.ts'), 'last/deep.ts']
    .map((path) => {
      const f = new File([path], path.split('/').pop()!)
      Object.defineProperty(f, 'webkitRelativePath', { value: 'root/' + path })
      return f
    })
  const [m] = await context.registerFiles(files)
  expect(m.truncated).toBe(true)
  expect(await context.listEntries(m.id, 'a/b/c/d')).toEqual({ entries: [deep], truncated: false })
  expect((await context.listEntries(m.id, 'last')).entries).toEqual(['last/deep.ts'])
  expect((await context.readExcerpt(m.id, deep)).text).toBe(deep)
  expect(await context.searchText(m.id, 'code.ts')).toHaveLength(1)
  for (const path of ['../x', '/absolute', 'a/node_modules', 'a/b/c/d/e/f/g/h/i/j/k/l/m']) {
    await expect(context.listEntries(m.id, path)).rejects.toThrow()
    await expect(context.readExcerpt(m.id, path)).rejects.toThrow()
  }
})

it('格式、体积、二进制与加密提示区分原因', async () => {
  for (const ext of ['rar', '7z', 'tar', 'gz', 'bz2', 'xz'])
    await expect(context.registerFiles([new File([], 'bad.' + ext)])).rejects.toThrow('暂仅支持 .zip 压缩包')
  for (const [name, limit] of [['a.zip', 50], ['a.pdf', 10], ['a.png', 20], ['a.docx', 10]] as const) {
    const file = new File([], name)
    Object.defineProperty(file, 'size', { value: limit * 1024 * 1024 + 1 })
    await expect(context.registerFiles([file])).rejects.toThrow(limit + ' MB')
  }
  for (const byte of [0, 255])
    await expect(context.registerFiles([new File([Uint8Array.of(byte)], 'a.bin')])).rejects.toThrow('二进制文件')
  const bytes = zipSync({ 'a.txt': strToU8('test') })
  bytes[6] |= 1
  for (const file of [new File([Uint8Array.from(bytes)], 'a.zip'), new File(['%PDF-1.7\ntrailer << /Encrypt 9 0 R >>'], 'a.pdf')])
    await expect(context.registerFiles([file])).rejects.toThrow('这份文件已加密保护')
})

it('ZIP 会话预算为 1 MiB，已读缓存不重复计费', async () => {
  const files = Object.fromEntries(Array.from({ length: 17 }, (_, i) => [i + '.txt', new Uint8Array(65536).fill(65)]))
  const [m] = await context.registerFiles([new File([Uint8Array.from(zipSync(files, { level: 0 }))], 'budget.zip')])
  for (let i = 0; i < 16; i++) await context.readExcerpt(m.id, i + '.txt')
  expect((await context.readExcerpt(m.id, '0.txt')).text).toHaveLength(3500)
  await expect(context.readExcerpt(m.id, '16.txt')).rejects.toThrow('展开过大')
})
it('121 项目录和深度限制均显式返回截断标志', async () => {
  const [folder] = await context.registerFiles([
    zip(Object.fromEntries(Array.from({ length: 121 }, (_, i) => ['src/' + i + '.ts', 'ok']))),
  ])
  const listing = await context.listEntries(folder.id)
  expect(listing.entries).toHaveLength(120)
  expect(listing.truncated).toBe(true)
  expect(await context.listEntries(folder.id, '', 1)).toEqual({ entries: [], truncated: true })
})
it('浏览器文件夹跳过黑名单和深层目录，列表与搜索分开限额', async () => {
  const files = [
    '.env',
    '.git/config',
    'a/b/c/d/e.txt',
    'a/token.json',
    ...Array.from({ length: 125 }, (_, i) => 'src/' + i + '.ts'),
  ].map((path) => {
    const f = new File(['ok\npassword=hidden\n' + path], path.split('/').pop()!)
    Object.defineProperty(f, 'webkitRelativePath', { value: 'root/' + path })
    return f
  })
  const [folder] = await context.registerFiles(files)
  expect(folder.entry_count).toBe(125)
  const listing = await context.listEntries(folder.id)
  expect(listing.entries).toHaveLength(120)
  expect(listing.truncated).toBe(true)
  expect(await context.searchText(folder.id, 'hidden')).toEqual([])
  expect(await context.searchText(folder.id, '124.ts')).toHaveLength(1)
  await expect(context.readExcerpt(folder.id, '../outside')).rejects.toThrow()
})

it('图片只在本机保留，导入恶意同 ID 图片不能重新授权', async () => {
  let value = ''
  const db = new BrowserStorageAdapter({
    getItem: () => value,
    setItem: (_, v) => {
      value = v
    },
  })
  const data = emptyData()
  data.material_library = [
    {
      id: 'picture',
      name: '截图',
      kind: 'image',
      summary: '说明',
      persisted: true,
      image_data_url: 'data:image/jpeg;base64,bytes',
      preview_text: 'private',
    },
  ]
  const raw = JSON.parse(exportData(data))
  expect(raw.material_library[0]).toEqual({ id: 'picture', name: '截图', kind: 'image', summary: '说明' })
  Object.assign(raw.material_library[0], data.material_library[0], { managed_rel_path: 'materials/old.jpg' })
  await db.write('import_data', raw)
  const [m] = (await db.load()).material_library
  expect(m.availability).toBe('missing')
  expect(value).not.toMatch(/managed_rel_path|image_data_url|private|bytes/)
})

it('Office 流式回调读取、超限拒绝；图片头在解码前拦截', async () => {
  const parseFromString = vi.fn((xml: string) => ({
    querySelector: () => null,
    getElementsByTagName: () => [{ localName: 'p', textContent: xml }],
  }))
  vi.stubGlobal(
    'DOMParser',
    class {
      parseFromString = parseFromString
    },
  )
  try {
    const [m] = await context.registerFiles([zip({ 'word/document.xml': '文档正文' }, 'note.docx')])
    expect(m.preview_text).toBe('文档正文')
    await expect(
      context.registerFiles([zip({ 'word/document.xml': 'A'.repeat(100000) }, 'bomb.docx')]),
    ).rejects.toThrow()
    expect(parseFromString).toHaveBeenCalledTimes(1)
  } finally {
    vi.unstubAllGlobals()
  }
  expect(imageSize(pngHead(5000, 5000))).toEqual([5000, 5000])
  expect(() => imageSize(pngHead(5000, 5001))).toThrow()
})

it('GIF 小画布不能绕过首帧尺寸和偏移校验，解码前拒绝', async () => {
  const gif = new Uint8Array([
    ...strToU8('GIF89a'), 10, 0, 10, 0, 0x80, 0, 0,
    0, 0, 0, 255, 255, 255, 0x21, 0xfe, 2, 1, 2, 1, 3, 0,
    0x2c, 0, 0, 0, 0, 10, 0, 10, 0, 0,
  ])
  expect(imageSize(gif)).toEqual([10, 10])
  expect(() => imageSize(gif.slice(0, -1))).toThrow()
  const v = new DataView(gif.buffer)
  v.setUint16(32, 5000, true)
  v.setUint16(34, 5001, true)
  const decode = vi.fn()
  vi.stubGlobal('createImageBitmap', decode)
  try {
    await expect(context.registerImage(new File([gif], 'bad.gif'))).rejects.toThrow('图片尺寸过大')
    expect(decode).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
  }
  v.setUint16(34, 5000, true)
  gif[28] = 1
  expect(() => imageSize(gif)).toThrow('图片尺寸过大')
})

function pngHead(width: number, height: number) {
  const head = new Uint8Array(24)
  head.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])
  const v = new DataView(head.buffer)
  v.setUint32(16, width)
  v.setUint32(20, height)
  return head
}

it.each([
  [800, 600, 1], [450, 3800, 3], [3800, 450, 3], [450, 7000, 4],
])('浏览器保留清晰原图或按原短边切片 %i × %i', async (width, height, count) => {
  const head = pngHead(width, height)
  const draws: number[][] = []
  const canvas = {
    width: 0, height: 0,
    getContext: () => ({
      drawImage(_: unknown, x: number, y: number) {
        draws.push([canvas.width, canvas.height, Math.abs(x), Math.abs(y)])
      },
    }),
    toDataURL: (mime: string) => 'data:' + mime + ';base64,' + btoa(String(draws.length)),
  }
  vi.stubGlobal('createImageBitmap', async () => ({ width, height, close() {} }))
  vi.stubGlobal('document', { createElement: () => canvas })
  try {
    const m = await context.registerImage(new File([head], 'test.png'))
    if (count === 1) {
      expect(m.image_data_url).toBe('data:image/png;base64,' + btoa(String.fromCharCode(...head)))
      expect(draws).toEqual([])
      return
    }
    expect(m.image_data_urls).toHaveLength(count)
    expect(m.image_data_url).toBe(m.image_data_urls![0])
    expect((await context.readExcerpt(m.id)).image_data_urls).toEqual(m.image_data_urls)
    expect(m.truncated).toBe(height === 7000)
    expect(!!m.parse_warning).toBe(height === 7000)
    expect(draws).toEqual(Array.from({ length: count }, (_, i) => {
      const start = i * 1280, size = Math.min(1400, Math.max(width, height) - start)
      return width > height ? [size, 450, start, 0] : [450, size, 0, start]
    }))
  } finally {
    vi.unstubAllGlobals()
  }
})
