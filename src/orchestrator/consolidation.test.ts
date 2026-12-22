import { afterEach, expect, it, vi } from 'vitest'
import { BrowserStorageAdapter, emptyData } from '../adapters/storageAdapter'
import { consolidationSnapshot, weeklyConsolidationDue, requestConsolidation } from '../workflows'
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
  memory_ops: { remove_ids: ['写作', '阅读'], upsert: [note] },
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

it.each(['本轮请直接告诉我该怎么做', '别告诉我该怎么做', '这次只想倾诉'])('临时意愿不会经记忆或画像进入新聊天及每周整理：%s', async (text) => {
  const { w, state, post, db } = await setup()
  const thread_stance = text === '这次只想倾诉' ? { mode: 'listen', note: text } : undefined
  post.mockResolvedValueOnce(response({ type: 'thought_reply', reply: '明白。', thread_stance,
    memory_note: { ...note, topic: '交流方式', effective_strategy: text },
    profile_suggestion: { reason: '用户表达了需求', patch: { current_focus_note: text } },
  }))
  expect(await w.sendThoughtMessage(text)).toBe(true)
  if (thread_stance) expect(state().data.thought_threads[0].stance).toMatchObject(thread_stance)
  expect(state().dialogueProfileHint).toBeNull()
  expect((await db.load()).ai_memories).toHaveLength(2)
  w.newThoughtThread()
  post.mockResolvedValueOnce(response({ type: 'thought_reply', reply: '好。' }))
  expect(await w.sendThoughtMessage('聊聊新的事情')).toBe(true)
  post.mockResolvedValueOnce(response(unchanged))
  await w.consolidateProfileAndMemories('weekly_auto')
  expect(post).toHaveBeenCalledTimes(3)
  for (const [, init] of post.mock.calls.slice(1)) expect(init.body).not.toContain(text)
})

it('W2 没有可复用记忆时不保存自由原因，新聊天和每周整理均不携带临时疲惫', async () => {
  const { w, state, post, db } = await setup()
  const before = (await db.load()).ai_memories
  await w.quickStart('撰写报告')
  const id = state().data.active_timer_state!.micro_step_id
  const reason = '这一步本身还是太大 今天太累了，昨晚只睡了三小时'
  post.mockResolvedValueOnce(response({ type: 'split_card', steps: [
    { title: '打开空白文档', est_minutes: 2 }, { title: '写一行标题', est_minutes: 3 },
  ] }))
  await w.split(id, reason)
  expect(post.mock.calls[0][1].body).toContain(reason)
  await w.confirm(state().draft!)
  expect(state().data.micro_steps.some(s => s.split_group_id === id)).toBe(true)
  expect((await db.load()).ai_memories).toEqual(before)
  await w.pause()
  w.newThoughtThread()
  post.mockResolvedValueOnce(response({ type: 'thought_reply', reply: '好。' }))
  expect(await w.sendThoughtMessage('另一个话题')).toBe(true)
  post.mockResolvedValueOnce(response(unchanged))
  await w.consolidateProfileAndMemories('weekly_auto')
  expect(post).toHaveBeenCalledTimes(3)
  for (const [, init] of post.mock.calls.slice(1)) expect(init.body).not.toMatch(/今天太累了|昨晚只睡了三小时/)
})

it.each(['delete', 'edit', 'clear'])('首包未注入的记忆在等待模型期间 %s，后续工具只外发最新内容', async (op) => {
  const { w, post } = await setup()
  const hidden = { ...memory('旧经验', 1), effective_strategy: '旧版紫色便签' }
  await w.upsertMemory(hidden)
  for (const id of ['高频甲', '高频乙']) await w.upsertMemory({ ...memory(id, 1), use_count: 300 })
  let resolve!: (value: Response) => void
  post.mockReturnValueOnce(new Promise<Response>((done) => { resolve = done }))
  const pending = w.sendThoughtMessage('想聊聊近况')
  await vi.waitFor(() => expect(post).toHaveBeenCalledOnce())
  expect(post.mock.calls[0][1].body).not.toContain('旧版紫色便签')
  if (op === 'delete') await w.deleteMemory(hidden.id)
  else if (op === 'clear') await w.clearMemories()
  else await w.upsertMemory({ ...hidden, effective_strategy: '新版蓝色便签' })
  post.mockResolvedValueOnce(response({ type: 'thought_reply', reply: '我在。' }))
  resolve(Response.json({ choices: [{ message: { content: null, reasoning_content: '查阅', tool_calls: [{
    id: 'lookup', type: 'function', function: { name: 'search_past_memories', arguments: JSON.stringify({ query: '旧经验' }) },
  }] } }] }))
  expect(await pending).toBe(true)
  const tool = JSON.parse(post.mock.calls[1][1].body).messages.at(-1)
  expect(tool.role).toBe('tool')
  expect(tool.content).not.toContain('旧版紫色便签')
  if (op === 'edit') expect(tool.content).toContain('新版蓝色便签')
  else expect(tool.content).not.toContain('旧经验')
  if (op === 'clear') expect(tool.content).not.toContain('高频甲')
})

async function goalSetup() {
  const env = await setup()
  const data = await env.db.load()
  data.goals = ['g', 'h'].map(id => ({ id, title: id, status: 'active', created_at: 1, background_summary: '' }))
  for (const [id, goal_id] of [['a', 'g'], ['b', 'g'], ['c', 'h']]) {
    data.ai_memories.push({ ...memory(id, 1), scope: 'goal', goal_id, effective_strategy: '私有经验' + id })
  }
  await env.w.restore(exportData(data))
  await env.w.saveKey('test-only')
  return env
}

it('仅有两个目标私有来源时，空 remove_ids 不得在生成或确认阶段升格为全局经验', async () => {
  const { w, state, post } = await goalSetup()
  await w.clearMemories('coping')
  await w.deleteMemory('b')
  const data = state().data
  expect(data.ai_memories.map(m => m.goal_id).sort()).toEqual(['g', 'h'])
  const memory_ops = { remove_ids: [], upsert: [{ ...note, effective_strategy: '私有经验a和私有经验c' }] }
  post.mockResolvedValueOnce(response({ ...change, profile_patch: undefined, memory_ops }))
  await w.consolidateProfileAndMemories('manual')
  expect(state().consolidationNotice).toContain('重新整理')
  expect(state().data.user_profile.pending_consolidation).toBeNull()
  await w.saveUserProfile({ pending_consolidation: {
    id: 'unsafe', source: 'manual', summary: '待审', created_at: Date.now(), memory_ops,
    source_memory_fingerprints: await consolidationSnapshot(data),
  } })
  await w.applyConsolidation({ applyMemories: true, applyProfile: false })
  expect(state().consolidationNotice).toContain('忽略旧提案')
  expect(state().data.ai_memories).toEqual(data.ai_memories)
  post.mockResolvedValueOnce(response({ type: 'thought_reply', reply: '好。' }))
  expect(await w.sendThoughtMessage('聊聊写作')).toBe(true)
  expect(post.mock.calls.at(-1)![1].body).not.toContain('私有经验')
})

const privateNote = { ...note, scope: 'goal' as const, effective_strategy: '目标合并结果' }
it.each([
  { label: '单目标升格', remove_ids: ['a'], upsert: [note] },
  { label: '跨目标升格', remove_ids: ['a', 'c'], upsert: [note] },
  { label: '跨目标合并', remove_ids: ['a', 'c'], upsert: [privateNote] },
  { label: '混合输出', remove_ids: ['a', 'b'], upsert: [note, privateNote] },
  { label: '混合来源', remove_ids: ['a', '写作'], upsert: [privateNote] },
  { label: '指定异目标', remove_ids: ['a'], upsert: [{ ...privateNote, goal_id: 'h' }] },
  { label: '无目标来源', remove_ids: ['写作'], upsert: [privateNote] },
])('整理生成阶段拒绝整组不安全操作：$label', async ({ remove_ids, upsert }) => {
  const { w, state, post } = await goalSetup()
  const before = state().data.ai_memories
  post.mockResolvedValueOnce(response({ ...change, memory_ops: { remove_ids, upsert } }))
  await w.consolidateProfileAndMemories('manual')
  const proposal = state().data.user_profile.pending_consolidation
  expect(proposal?.profile_patch).toEqual(change.profile_patch)
  expect(proposal?.memory_ops).toBeUndefined()
  await w.applyConsolidation({ applyMemories: true, applyProfile: false })
  expect(state().data.ai_memories).toEqual(before)
})

it('同目标合并只回写原目标；确认时再次拒绝被篡改的待审操作', async () => {
  const { w, state, post } = await goalSetup()
  const memory_ops = { remove_ids: ['a', 'b'], upsert: [privateNote] }
  post.mockResolvedValueOnce(response({ ...change, memory_ops }))
  await w.consolidateProfileAndMemories('manual')
  const proposal = state().data.user_profile.pending_consolidation!
  expect(proposal.memory_ops).toEqual(memory_ops)
  const before = state().data.ai_memories
  for (const unsafe of [{ remove_ids: ['a', 'c'], upsert: [privateNote] }, { remove_ids: ['a'], upsert: [note] }]) {
    await w.saveUserProfile({ pending_consolidation: { ...proposal, memory_ops: unsafe } })
    await w.applyConsolidation({ applyMemories: true, applyProfile: false })
    expect(state().consolidationNotice).toContain('重新整理')
    expect(state().data.ai_memories).toEqual(before)
  }
  await w.saveUserProfile({ pending_consolidation: proposal })
  await w.applyConsolidation({ applyMemories: true, applyProfile: false })
  const rows = state().data.ai_memories
  expect(rows.find(m => m.effective_strategy === '目标合并结果')).toMatchObject({ scope: 'goal', goal_id: 'g' })
  expect(rows.filter(m => ['a', 'b'].includes(m.id))).toHaveLength(0)
  expect(rows.find(m => m.id === 'c')?.goal_id).toBe('h')
  post.mockResolvedValueOnce(response({ type: 'thought_reply', reply: '嗯。' }))
  await w.sendThoughtMessage('聊聊写作')
  expect(post.mock.calls.at(-1)![1].body).not.toMatch(/目标合并结果|私有经验/)
})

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

it.each(['missing', 'edit', 'delete'] as const)('整理生成前拒绝失效整组来源：%s', async (kind) => {
  const { w, state, post } = await setup()
  let resolve!: (value: Response) => void
  post.mockReturnValueOnce(new Promise<Response>((done) => { resolve = done }))
  const pending = w.consolidateProfileAndMemories('manual')
  await vi.waitFor(() => expect(post).toHaveBeenCalledOnce())
  if (kind === 'edit') {
    const original = state().data.ai_memories[0]
    vi.spyOn(Date, 'now').mockReturnValue(original.updated_at)
    await w.upsertMemory({ ...original, effective_strategy: '同毫秒手改' })
  }
  if (kind === 'delete') await w.deleteMemory('阅读')
  resolve(response({ ...change, profile_patch: undefined, memory_ops: { ...change.memory_ops,
    remove_ids: kind === 'missing' ? ['写作', '不存在'] : ['写作', '阅读'] } }))
  await pending
  expect(state().data.user_profile.pending_consolidation).toBeNull()
  expect(state().consolidationNotice).toContain('重新整理')
})

it('待审部分删除时整组记忆不应用，独立画像仍可接受', async () => {
  const { w, state, post } = await setup()
  post.mockResolvedValueOnce(response(change))
  await w.consolidateProfileAndMemories('manual')
  expect(Object.keys(state().data.user_profile.pending_consolidation!.source_memory_fingerprints!)).toHaveLength(2)
  await w.deleteMemory('阅读')
  await w.applyConsolidation({ applyProfile: true, applyMemories: true })
  expect(state().consolidationNotice).toContain('重新整理')
  expect(state().data.ai_memories.map((m) => m.id)).toEqual(['写作'])
  await w.applyConsolidation({ applyProfile: true, applyMemories: false })
  expect(state().data.user_profile.role_stage).toBe('学生')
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
