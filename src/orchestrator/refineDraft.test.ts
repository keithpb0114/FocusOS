import { expect, it, vi } from 'vitest'
import { useWorkspace } from './useFocusStore'
import { sendCard, sendPill } from './windowSync'
import { exportData, parseBackup } from './dataPortability'

const steps = [
  { title: '试跑样例', est_minutes: 2 },
  { title: '改一行', est_minutes: 5 },
]
const note = { scope: 'coping' as const, topic: '空白页', difficulty: '怕写坏', effective_strategy: '先占位' }
const action = {
  type: 'action_card' as const,
  title: '原版',
  background_summary: '',
  steps,
  memory_note: note,
}
const response = (frame: unknown) =>
  Response.json({ choices: [{ message: { content: JSON.stringify(frame) } }] })
const state = useWorkspace.getState

function stubStorage() {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => values.set(k, v),
    removeItem: (k: string) => values.delete(k),
  })
}

it('A → B 后再次微调失败或取消仍能撤回 A 的手改内容和预算', async () => {
  vi.resetModules()
  stubStorage()
  const fetch = vi.fn().mockImplementation(async () => response(action))
  vi.stubGlobal('fetch', fetch)
  try {
    const { useWorkspace } = await import('./useFocusStore')
    const read = useWorkspace.getState
    const w = read()
    await w.init()
    await w.saveKey('test-only')
    await w.consent(true)
    await w.begin('single_task', '用20分钟试跑样例')
    const a = { ...action, title: '手改 A' }
    const flowA = structuredClone(read().flow)
    await w.refineDraft(a, '总预算改成10分钟')
    const b = read().draft!
    expect(read().flow?.explicitBudgetMin).toBe(10)
    const editedB = { ...action, title: '手改 B' }
    fetch.mockRejectedValueOnce(new Error('offline'))
    await w.refineDraft(editedB, '再换一次')
    expect(read().error).toContain('offline')
    expect(read().previousDraft?.card).toEqual(a)
    expect(read().previousFlow).toEqual(flowA)
    const pending = w.refineDraft(editedB, '这次取消')
    expect(read().draft).toMatchObject({ id: b.id, card: editedB })
    expect(read().previousDraft?.card).toEqual(a)
    w.cancelRefine()
    await pending
    w.undoRefine()
    expect(read().draft?.card).toEqual(a)
    expect(read().flow).toEqual(flowA)
  } finally {
    vi.unstubAllGlobals()
  }
})

it('微调失败/取消/迟到/撤回不丢手改，确认中止请求；采纳、完成和备份隔离', async () => {
  stubStorage()
  const fetch = vi.fn().mockImplementation(async () => response(action))
  vi.stubGlobal('fetch', fetch)
  function pending() {
    let resolve!: (r: Response) => void
    const result = new Promise<Response>((r) => {
      resolve = r
    })
    let signal!: AbortSignal
    fetch.mockImplementationOnce((_url, init) => {
      signal = init.signal
      return result
    })
    return { signal: () => signal, late: () => resolve(response({ ...action, title: '迟到' })) }
  }
  try {
    const w = state()
    await w.init()
    await w.saveKey('test-only')
    await w.consent(true)
    fetch.mockResolvedValueOnce(response({ type: 'brain_dump_pick', items: ['试跑20分钟'], memory_note: note }))
    await w.begin('brain_dump', '太乱了')
    expect(state().data.ai_memories).toHaveLength(0)
    await w.pick('试跑20分钟', 'single_task')
    expect(state().data.ai_memories).toMatchObject([{ scope: 'reflection' }])
    await w.refineDraft(action, '保留样例')
    expect(state().flow).toMatchObject({ explicitBudgetMin: 20, timeBudgetMin: 20, refineHistory: ['保留样例'] })
    const original = state().draft!
    const edited = { ...action, title: '手改' }
    fetch.mockRejectedValueOnce(new Error('offline'))
    await w.refineDraft(edited, '换个拆法')
    expect(state().error).toContain('offline')
    expect(state().draft).toMatchObject({ id: original.id, card: edited })
    expect(state().draft?.card).not.toBe(edited)
    const priorFlow = structuredClone(state().flow)
    const slow = pending()
    const changed = { ...edited, title: '切页前手改' }
    const stale = w.refineDraft(changed, '旧请求')
    expect(state().draft).toMatchObject({ id: original.id, card: changed })
    expect(state().previousDraft?.card).toEqual(action)
    changed.title = '组件卸载后'
    expect(state().draft?.card).toMatchObject({ title: '切页前手改' })
    await vi.waitFor(() => expect(slow.signal()).toBeTruthy())
    w.cancelRefine()
    expect(slow.signal().aborted).toBe(true)
    expect(state().draft).toMatchObject({ id: original.id, card: { title: '切页前手改' } })
    const later = pending()
    const next = w.refineDraft(edited, '总预算改成7分钟')
    await vi.waitFor(() => expect(later.signal()).toBeTruthy())
    slow.late()
    await stale
    expect(state().refining).toBe(true)
    expect(state().error).toBe('')
    later.late()
    await next
    expect(state().previousDraft?.card).toEqual(edited)
    expect(state().draft?.id).not.toBe(original.id)
    expect(state().flow).toMatchObject({
      refineHistory: ['保留样例', '总预算改成7分钟'], explicitBudgetMin: 7, timeBudgetMin: 7,
    })
    expect(state().previousFlow).toEqual(priorFlow)
    w.undoRefine()
    expect(state().draft?.card).toEqual(edited)
    expect(state().draft?.id).not.toBe(original.id)
    expect(state().previousDraft).toBeNull()
    expect(state().previousFlow).toBeNull()
    expect(state().flow).toEqual(priorFlow)
    const last = pending()
    const request = w.refineDraft(edited, '迟到')
    await vi.waitFor(() => expect(last.signal()).toBeTruthy())
    await w.confirm(state().draft!, 'start', { ...edited, title: '最终' })
    expect(last.signal().aborted).toBe(true)
    last.late()
    await request
    expect(state().draft).toBeNull()
    expect(state().previousFlow).toBeNull()
    expect(state().data.tasks[0].title).toBe('最终')
    expect(state().data.ai_memories).toHaveLength(2)
    const id = state().data.active_timer_state!.micro_step_id

    // Main and pullback requests overlap. Closing the card must not abort the main window.
    const main = pending(),
      card = pending()
    const asking = w.begin('single_task', '另一个任务')
    await vi.waitFor(() => expect(main.signal()).toBeTruthy())
    await sendPill({ action: 'stuck', id })
    await w.tick()
    await sendCard({ action: 'ask', token: state().card!.token })
    await vi.waitFor(() => expect(card.signal()).toBeTruthy())
    await sendCard({ token: state().card!.token, action: 'cancel' })
    await vi.waitFor(() => expect(card.signal().aborted).toBe(true))
    expect(main.signal().aborted).toBe(false)
    card.late()
    w.cancel()
    main.late()
    await asking
    expect(state().draft).toBeNull()
    expect(state().error).toBe('')

    fetch.mockResolvedValueOnce(response({ type: 'split_card', steps, memory_note: {
      scope: 'coping', topic: '写作起步', difficulty: '难起步', effective_strategy: '从一行标题开始',
    } }))
    await w.split(id, '这一步本身还是太大 今天太累了，昨晚只睡了三小时')
    await w.confirm(state().draft!)
    const split = () => state().data.ai_memories.find((m) => m.source_split_group_id === id)!
    expect(split()).toMatchObject({ difficulty: '难起步', use_count: 1 })
    await w.complete(state().data.active_timer_state!.micro_step_id)
    expect(split().use_count).toBe(2)
    await w.upsertMemory({ ...split(), effective_strategy: '手改经验' })
    expect(split().effective_strategy).toBe('手改经验')
    await expect(w.upsertMemory({ ...split(), effective_strategy: '密码：不可入库' })).rejects.toThrow(/敏感凭据/)
    expect(state().error).toContain('敏感凭据')
    expect(split().effective_strategy).toBe('手改经验')
    const backup = JSON.parse(exportData(state().data))
    backup.ai_memories.push({ ...split(), id: 'orphan', scope: 'goal', goal_id: 'missing' })
    expect(parseBackup(JSON.stringify(backup)).ai_memories).toHaveLength(3)
    await w.deleteMemory(split().id)
    await w.clearMemories('reflection')
    expect(state().data.ai_memories).toHaveLength(1)
    await w.restore(JSON.stringify(backup))
    expect(state().data.ai_memories).toHaveLength(3)
    delete backup.ai_memories
    await w.restore(JSON.stringify(backup))
    expect(state().data.ai_memories).toEqual([])
    expect(state().hasKey).toBe(false)
    expect(state().data.settings.disclosure_accepted).toBe(false)
  } finally {
    vi.unstubAllGlobals()
  }
})
