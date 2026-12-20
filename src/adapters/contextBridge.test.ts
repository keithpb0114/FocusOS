import { expect, it, vi } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { BrowserContextBridge, imageSize } from './contextBridge'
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
  const head = new Uint8Array(24)
  head.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])
  const v = new DataView(head.buffer)
  v.setUint32(16, 5000)
  v.setUint32(20, 5000)
  expect(imageSize(head)).toEqual([5000, 5000])
  v.setUint32(20, 5001)
  expect(() => imageSize(head)).toThrow()
})
