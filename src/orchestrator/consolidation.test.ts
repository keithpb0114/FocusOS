import { afterEach, expect, it, vi } from 'vitest'
import { BrowserStorageAdapter, emptyData } from '../adapters/storageAdapter'
import { weeklyConsolidationDue, requestConsolidation } from '../workflows'
import { exportData, parseBackup } from './dataPortability'

const day = 86400_000
const note = { scope: 'coping' as const, topic: '写作', difficulty: '卡住', effective_strategy: '先记录' }
const memory = (id: string, created_at: number) => ({
  ...note, id, topic: id, goal_id: null, source_split_group_id: null, cognitive_tag: null,
  created_at, updated_at: created_at, use_count: 1,
})
const change = {
  type: 'consolidation_card', summary: '整理 D:\\private\\notes', has_changes: true,
  profile_patch: { role_stage: '学生' },
  memory_ops: { remove_ids: ['写作', '阅读', 'missing'], upsert: [note] },
}
const unchanged = { type: 'consolidation_card', summary: '无需变动', has_changes: false }
const response = (frame: unknown) => Response.json({ choices: [{ message: { content: JSON.stringify(frame) } }] })

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function setup() {
  vi.resetModules()
  const storage = new Map<string, string>()
  const setItem = vi.fn((k: string, v: string) => { storage.set(k, v) })
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null, setItem, removeItem: (k: string) => storage.delete(k),
  })
  const post = vi.fn()
  vi.stubGlobal('fetch', post)
  const { useWorkspace } = await import('./useFocusStore')
  const state = useWorkspace.getState
  const w = state()
  const db = new BrowserStorageAdapter()
  const old = Date.now() - 8 * day
  for (const id of ['写作', '阅读']) await db.write('upsert_ai_memory', memory(id, old))
  await w.init()
  await w.closeTour()
  await w.saveKey('test-only')
  return { state, w, db, post, setItem, set: useWorkspace.setState }
}

it('旧 Browser 档案回填，节奏与六个卡点往返，备份不带待审建议，导入关闭联网', async () => {
  const { state, w, db } = await setup()
  expect(state().data.settings.disclosure_accepted).toBe(true)
  await w.savePreferences({ step_preset: 'custom', step_min_min: 8, step_max_min: 12 })
  expect((await db.load()).execution_preferences.step_mode).toBe('ultra_light')
  await w.savePreferences({ step_preset: 'deep' })
  await w.saveUserProfile({ common_blockers: ['1','2','3','4','5','自定义'], auto_consolidate_weekly: false,
    last_consolidated_at: 41, last_consolidate_attempt_at: 42 })
  const raw = exportData(await db.load())
  expect(raw).not.toContain('pending_consolidation')
  await w.restore(raw)
  expect(state().hasKey).toBe(false)
  expect(state().data.settings.disclosure_accepted).toBe(false)
  expect(state().data.execution_preferences).toMatchObject({ step_mode: 'standard', step_preset: 'deep', step_min_min: 8, step_max_min: 12 })
  expect(state().data.user_profile).toMatchObject({ auto_consolidate_weekly: false, last_consolidated_at: 41, last_consolidate_attempt_at: 42 })
  expect(state().data.user_profile.common_blockers).toHaveLength(6)
  const legacy = JSON.parse(raw)
  delete legacy.user_profile.auto_consolidate_weekly
  delete legacy.user_profile.last_consolidated_at
  localStorage.setItem('focusos.m1', JSON.stringify(legacy))
  for (const data of [await db.load(), parseBackup(JSON.stringify(legacy))])
    expect(data.user_profile).toMatchObject({ auto_consolidate_weekly: true, last_consolidated_at: null, pending_consolidation: null })
})

it('聊天和规划顺手提议，不额外联网，只有确认后改画像', async () => {
  const { state, w, post } = await setup()
  const profile_suggestion = { reason: '转行了', patch: { role_stage: '设计师' } }
  post.mockResolvedValueOnce(response({ type: 'thought_reply', reply: '好的', profile_suggestion }))
  await w.sendThoughtMessage('我现在做设计')
  expect(state().dialogueProfileHint).toEqual({
    ...profile_suggestion, origin: { kind: 'thought', threadId: state().activeThreadId },
  })
  expect(state().data.user_profile.role_stage).toBe('')
  w.dismissProfileSuggestion()
  expect(state().dialogueProfileHint).toBeNull()
  post.mockResolvedValueOnce(response({ type: 'coach_turn', reply: '想先做什么？', profile_suggestion }))
  await w.begin('long_term_goal', '我现在做设计')
  expect(state().dialogueProfileHint?.origin).toEqual({ kind: 'planning' })
  await w.applyProfileSuggestion()
  expect(state().data.user_profile.role_stage).toBe('设计师')
  expect(state().dialogueProfileHint).toBeNull()
  expect(post).toHaveBeenCalledTimes(2)
})

it('新建、切换和删除会话清除旧提议，迟到回复不能给其他会话挂提示', async () => {
  const { state, w, post } = await setup()
  const reply = { type: 'thought_reply', reply: '好的', profile_suggestion: { reason: '转行', patch: { role_stage: '设计师' } } }
  const send = async () => {
    post.mockResolvedValueOnce(response(reply))
    await w.sendThoughtMessage('换工作')
    expect(state().dialogueProfileHint?.origin).toEqual({ kind: 'thought', threadId: state().activeThreadId })
    return state().activeThreadId!
  }
  const first = await send()
  w.newThoughtThread()
  expect(state().dialogueProfileHint).toBeNull()
  await w.applyProfileSuggestion()
  const second = await send()
  w.selectThoughtThread(first)
  expect(state().dialogueProfileHint).toBeNull()
  let finish!: (v: Response) => void
  post.mockReturnValueOnce(new Promise<Response>((done) => { finish = done }))
  const run = w.sendThoughtMessage('再聊聊')
  await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(3))
  w.selectThoughtThread(second)
  finish(response(reply))
  await run
  expect(state().dialogueProfileHint).toBeNull()
  await send()
  await w.deleteThoughtThread(second)
  expect(state().dialogueProfileHint).toBeNull()
  await w.applyProfileSuggestion()
  expect(state().data.user_profile.role_stage).toBe('')
})

it('回退和取消规划均清除规划提议', async () => {
  const { state, w, post } = await setup()
  const coach = { type: 'coach_turn', reply: '想做什么？', profile_suggestion: { reason: '转行', patch: { role_stage: '设计师' } } }
  post.mockResolvedValueOnce(response(coach))
  await w.begin('long_term_goal', '我现在做设计')
  expect(state().dialogueProfileHint?.origin.kind).toBe('planning')
  w.stepBackPlanning()
  expect(state().dialogueProfileHint).toBeNull()
  w.cancel()
  post.mockResolvedValueOnce(response(coach))
  await w.begin('long_term_goal', '我现在做设计')
  expect(state().dialogueProfileHint?.origin.kind).toBe('planning')
  w.cancel()
  expect(state().dialogueProfileHint).toBeNull()
})

it('清除节奏和卡点保留旧习惯，仍可显式删除', async () => {
  const { state, w } = await setup()
  await w.savePreferences({ habits: ['早起'], step_preset: 'light', resistance: { 卡点: 3 } })
  await w.clearPreferences()
  expect(state().data.execution_preferences).toEqual({ step_mode: 'standard', habits: ['早起'], resistance: {} })
  await w.savePreferences({ habits: [] })
  expect(state().data.execution_preferences.habits).toEqual([])
})

it('自动整理首轮等待时启动计时，非法帧不触发修复请求或写入冷却', async () => {
  const { state, w, post } = await setup()
  let finish!: (v: Response) => void
  post.mockReturnValueOnce(new Promise<Response>((done) => { finish = done }))
  const run = w.consolidateProfileAndMemories('weekly_auto')
  await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(1))
  await w.quickStart('开工')
  expect(state().data.active_timer_state).toBeTruthy()
  finish(response({ type: 'invalid' }))
  await run
  expect(post).toHaveBeenCalledTimes(1)
  expect(state().data.user_profile).toMatchObject({
    last_consolidate_attempt_at: null, pending_consolidation: null, last_consolidated_at: null,
  })
  expect(state().consolidating).toBe(false)
})

it('凭据提案不得入库；撤回联网后迟到响应也不得写提案或发出修复请求', async () => {
  const { state, w, post, db } = await setup()
  post.mockResolvedValueOnce(response({ ...change, summary: 'password: test' }))
  await w.consolidateProfileAndMemories('manual')
  expect((await db.load()).user_profile.pending_consolidation).toBeNull()
  expect(state().data.user_profile.last_consolidate_attempt_at).toBeTruthy()
  let finish!: (v: Response) => void
  post.mockReturnValueOnce(new Promise<Response>((done) => { finish = done }))
  const run = w.consolidateProfileAndMemories('manual')
  await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(2))
  await w.consent(false)
  finish(response(change))
  await run
  expect(state().data.user_profile.pending_consolidation).toBeNull()
  expect(post).toHaveBeenCalledTimes(2)
})

it('七天锚点、实质素材与失败冷却均按包含边界判断；直注仅含脱敏索引', () => {
  const now = 30 * day
  const data = emptyData()
  data.ai_memories = [memory('m', now - 8 * day)]
  const due = () => weeklyConsolidationDue(data, now)
  expect(due()).toBe(false)
  data.material_library.push({ id: 'x', name: 'D:\\private\\note', user_note: 'password: abc', persisted: true,
    kind: 'note', note_text: '不得发出', summary: '不得发出', created_at: now })
  expect(due()).toBe(true)
  const spec = requestConsolidation(data)
  expect(spec.context).not.toMatch(/private|abc|不得发出/)
  expect(JSON.parse(spec.context).ai_memories[0].id).toBe('m')
  const p = data.user_profile
  p.completed_at = now - 7 * day + 1
  expect(due()).toBe(false)
  p.completed_at--
  expect(due()).toBe(true)
  p.last_consolidate_attempt_at = now - day + 1
  expect(due()).toBe(false)
  p.last_consolidate_attempt_at--
  expect(due()).toBe(true)
  p.last_consolidated_at = now
  expect(due()).toBe(false)
})

it('init 延时整理不阻塞偏好写入；有变更仅存脱敏提案，按勾选单次原子写入并保留同主题旧记忆', async () => {
  vi.useFakeTimers()
  const { state, w, db, post, setItem } = await setup()
  let resolve!: (v: Response) => void
  post.mockReturnValueOnce(new Promise<Response>((done) => { resolve = done }))
  expect(post).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(5000)
  expect(state().consolidating).toBe(true)
  expect(JSON.parse(post.mock.calls[0][1].body).tools).toBeUndefined()
  await w.saveUserProfile({ current_focus_note: '保留在途编辑' })
  resolve(response(change))
  await vi.waitFor(() => expect(state().consolidating).toBe(false))
  const before = await db.load()
  expect(before.user_profile.pending_consolidation?.source).toBe('weekly_auto')
  expect(before.user_profile.pending_consolidation?.summary).not.toContain('private')
  expect(exportData(before)).not.toContain('pending_consolidation')
  expect(before.user_profile.role_stage).toBe('')
  expect(before.ai_memories).toHaveLength(2)
  await w.consolidateProfileAndMemories('weekly_auto')
  expect(post).toHaveBeenCalledTimes(1)
  setItem.mockClear()
  await w.applyConsolidation({ applyProfile: true, applyMemories: true, editedPatch: { role_stage: '研究生' }, keepMemoryIds: ['写作'] })
  expect(setItem).toHaveBeenCalledTimes(1)
  expect(state().data.user_profile).toMatchObject({ role_stage: '研究生', current_focus_note: '保留在途编辑', pending_consolidation: null, last_consolidated_at: Date.now() })
  expect(state().data.ai_memories).toHaveLength(2)
  expect(state().data.ai_memories.map((m) => m.id)).toContain('写作')
  expect(state().data.ai_memories.map((m) => m.id)).not.toContain('阅读')
})

it('停用、计时、规划、撤回联网不外发；自动错误静默冷却，手动无需调整和忽略均更新时间', async () => {
  const { state, w, post, set } = await setup()
  const auto = () => w.consolidateProfileAndMemories('weekly_auto')
  await w.saveUserProfile({ auto_consolidate_weekly: false })
  await auto()
  await w.saveUserProfile({ auto_consolidate_weekly: true })
  set({ loading: true })
  await auto()
  set({ loading: false })
  await w.quickStart('写作')
  expect(state().data.active_timer_state).toBeTruthy()
  await auto()
  await w.pause()
  await w.consent(false)
  await auto()
  await w.consolidateProfileAndMemories('manual')
  expect(post).not.toHaveBeenCalled()
  await w.saveKey('test-again')
  await w.saveUserProfile({ last_consolidate_attempt_at: null })
  post.mockRejectedValueOnce(new Error('offline'))
  await auto()
  expect(state().data.user_profile.last_consolidate_attempt_at).toBeTruthy()
  expect(state().error).toBe('')
  expect(state().consolidationNotice).toBe('')
  await auto()
  expect(post).toHaveBeenCalledTimes(1)
  post.mockResolvedValueOnce(response(unchanged))
  await w.consolidateProfileAndMemories('manual')
  expect(state().consolidationNotice).toContain('无需调整')
  expect(state().data.user_profile.last_consolidated_at).toBeTruthy()
  post.mockResolvedValueOnce(response(change))
  await w.consolidateProfileAndMemories('manual')
  expect(state().data.user_profile.pending_consolidation?.source).toBe('manual')
  await w.dismissConsolidation()
  expect(state().data.user_profile.pending_consolidation).toBeNull()
  expect(state().data.user_profile.role_stage).toBe('')
  expect(state().data.ai_memories).toHaveLength(2)
})
