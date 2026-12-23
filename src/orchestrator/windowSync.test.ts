import { afterEach, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { useWorkspace } from './useFocusStore'
import { bridge, sendCard, sendPill, simulate } from './windowSync'
import { exportData } from './dataPortability'

afterEach(() => vi.unstubAllGlobals())

it('三窗模拟：主窗持有计时，走神 → 小窗 W2 → 编辑确认 → 续跑；旧意图失效，导入重置凭据', async () => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  })
  const post = vi.fn(async () =>
    Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              type: 'split_card',
              steps: [
                { title: '打开文档', est_minutes: 2 },
                { title: '写下标题', est_minutes: 3 },
              ],
            }),
          },
        },
      ],
    }),
  )
  vi.stubGlobal('fetch', post)
  const state = useWorkspace.getState,
    w = state()
  await w.init()
  await w.closeTour()
  await w.configure({ guard_enabled_default: true })
  await w.quickStart('写论文')
  const initialSteps = state().data.micro_steps.length
  const id = state().data.micro_steps[0].id
  expect(w.openTour()).toBe(false)
  const send = vi.spyOn(bridge, 'send')
  expect(state().pill).toMatchObject({ id, theme: 'light' })
  await w.configure({ theme: 'dark' })
  expect(send).toHaveBeenCalledWith('pill:state', expect.objectContaining({ id, theme: 'dark' }))
  await w.saveKey('test-key')
  await w.consent(true)
  await simulate('distraction')
  await w.tick()
  expect(state().pill).toBeNull()
  expect(w.openTour()).toBe(false)
  const choice = state().card!
  expect(choice).toMatchObject({ mode: 'choice', theme: 'dark' })
  const setCard = vi.spyOn(bridge, 'setCard')
  const notify = vi.spyOn(bridge, 'notify')
  await w.configure({ theme: 'light' })
  expect(state().card).toEqual({ ...choice, theme: 'light' })
  expect(setCard).not.toHaveBeenCalled()
  expect(notify).not.toHaveBeenCalled()
  await sendCard({ token: choice.token, action: 'stuck' })
  await w.tick()
  expect(post).not.toHaveBeenCalled()
  await sendCard({ token: state().card!.token, action: 'ask', reason: '' })
  await vi.waitFor(() => expect(state().card?.draft).toBeDefined())
  const { token, draft } = state().card!
  setCard.mockClear()
  await w.configure({ theme: 'dark' })
  expect(state().card?.draft).toBe(draft)
  expect(send).toHaveBeenCalledWith('card:state', expect.objectContaining({ token, draft, mode: 'split', theme: 'dark' }))
  expect(setCard).not.toHaveBeenCalled()
  expect(notify).not.toHaveBeenCalled()
  expect(post).toHaveBeenCalledOnce()
  expect(state().data.micro_steps[0].id).toBe(id)
  const card = structuredClone(draft!.card)
  card.steps[0].title = '打开论文摘要'
  const show = vi.spyOn(bridge, 'openMain')
  await sendCard({ token, action: 'confirm', card })
  await sendCard({ token, action: 'confirm', card })
  await sendPill({ id, action: 'complete' })
  await w.tick()
  expect(show).toHaveBeenCalledOnce()
  expect(state().card).toBeNull()
  const first = state().pill!
  expect(first.title).toBe('打开论文摘要')
  expect(first.id).not.toBe(id)
  expect(state().data.micro_steps).toHaveLength(initialSteps - 1 + card.steps.length)
  await sendPill({ id: first.id, action: 'stuck' })
  await w.tick()
  expect(state().card?.stuck_count).toBe(1)
  expect(state().data.execution_preferences.resistance).toEqual({})
  expect(post).toHaveBeenCalledOnce()
  await sendCard({ token: state().card!.token, action: 'reason', reason: '缺前置资料或工具' })
  await w.tick()
  expect(state().data.execution_preferences.resistance).toEqual({})
  await sendCard({ token: state().card!.token, action: 'cancel' })
  await w.tick()
  expect(state().pill?.id).toBe(first.id)
  const text = exportData(state().data)
  const task = state().data.tasks[0]
  await w.change({ kind: 'task_title', id: task.id, title: '导出后修改' })
  const before = storage.get('focusos.m1')
  const remove = vi.spyOn(localStorage, 'removeItem')
  for (const theme of [null, 'blue']) {
    const bad = JSON.parse(text)
    bad.settings.theme = theme
    await w.restore(JSON.stringify(bad))
    expect(state().error).toContain('备份格式')
    expect(remove).not.toHaveBeenCalled()
    expect(storage.get('focusos.deepseek.apiKey')).toBe('test-key')
    expect(storage.get('focusos.m1')).toBe(before)
  }
  remove.mockImplementationOnce(() => {
    throw new Error('无法删除凭据')
  })
  await w.restore(text)
  expect(state().error).toContain('无法清除旧 API Key')
  expect(storage.get('focusos.m1')).toBe(before)
  expect(state().data.tasks[0].title).toBe('导出后修改')
  expect(state().hasKey).toBe(true)
  expect(state().data.settings.disclosure_accepted).toBe(true)
  await w.restore(text)
  expect(state().data.tasks[0].title).toBe(task.title)
  expect(state().data.settings.theme).toBe('dark')
  const old = JSON.parse(text)
  delete old.settings.theme
  await w.restore(JSON.stringify(old))
  expect(state().data.settings.theme).toBe('light')
  expect(state().data.settings.disclosure_accepted).toBe(false)
  expect(state().hasKey).toBe(false)
  expect(storage.has('focusos.deepseek.apiKey')).toBe(false)
  expect(state().guardState).toBe('off')
  expect(state().pill).toBeNull()
})

it('M2 单向依赖：薄视图不访问桥接、存储或网络，下层不依赖上层', () => {
  for (const [layer, forbidden] of Object.entries({
    ui: /@tauri-apps|\.\.\/(adapters|workflows)\/|\b(localStorage|sessionStorage|fetch|invoke)\b/,
    workflows: /@tauri-apps|\b(?:react|zustand)\b|\.\.\/(?:ui|orchestrator)\//,
    orchestrator: /\.\.\/ui\//,
    adapters: /\.\.\/(ui|orchestrator|workflows)\//,
    domain: /\.\.\/(ui|orchestrator|workflows|adapters)\//,
  })) {
    const root = join('src', layer)
    for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
      if (!/\.tsx?$/.test(file) || file.includes('.test.')) continue
      expect(readFileSync(join(root, file), 'utf8'), file).not.toMatch(forbidden)
    }
  }
})
