import { afterEach, expect, it, vi } from 'vitest'
import { exportData } from './dataPortability'
import type { HandoffProposal } from '../domain/widgets'
import type { Skeleton } from '../workflows'

const proposal: HandoffProposal = {
  target_mode: 'long_term_goal', title: '粤语', summary: '入职准备', carried_context: '香港上岗｜八周｜初学', reason: '持续练习',
}
const reply = {
  type: 'thought_reply', reply: '可以从站会开始。',
  widgets: [{ kind: 'chip_matrix', title: '场景', groups: [{ id: 'scene', label: '场景', options: ['站会', '交接'] }] }],
  handoff_proposal: proposal,
  memory_note: { scope: 'reflection', topic: '担心开口', difficulty: '怕说错', effective_strategy: '先录音' },
}
const coach = { type: 'coach_turn', reply: '想保住哪一点？' }
const skeleton: Skeleton = {
  type: 'skeleton_card', title: '粤语', background_summary: '上岗', recommended_stage_index: 0,
  stages: [{ title: '站会', rhythm: '每天练' }, { title: '交接' }],
}
const steps = [{ title: '打开录音', est_minutes: 2 }, { title: '读一遍', est_minutes: 5 }]
const action = { type: 'action_card', title: '试讲', steps }
const detail = { type: 'goal_detail_card', tasks: [{ title: '试讲', steps }, { title: '对练' }] }
const response = (frame: unknown) => Response.json({ choices: [{ message: { content: JSON.stringify(frame) } }] })

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function setup(consent = true) {
  vi.resetModules()
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  })
  const post = vi.fn()
  vi.stubGlobal('fetch', post)
  const { useWorkspace } = await import('./useFocusStore')
  const state = useWorkspace.getState
  const w = state()
  await w.init()
  await w.closeTour()
  await w.saveKey('test-only')
  await w.consent(consent)
  const respond = (frame: unknown) => post.mockResolvedValueOnce(response(frame))
  function defer() {
    let finish!: (value: Response) => void
    const result = new Promise<Response>((resolve) => { finish = resolve })
    let signal: AbortSignal
    post.mockImplementationOnce((_url, init) => {
      signal = init.signal
      return result
    })
    return {
      ready: () => vi.waitFor(() => expect(signal).toBeDefined()),
      aborted: () => signal.aborted,
      resolve: (frame: unknown) => finish(response(frame)),
    }
  }
  const context = () => JSON.parse(JSON.parse(post.mock.calls.at(-1)![1].body).messages[1].content)
  return { state, w, set: useWorkspace.setState, respond, post, defer, context }
}

it('手改骨架讨论取消、离线、迟到时都保留深拷贝，取舍后强制回图再细化，later 正确分目录', async () => {
  const { state, w, respond, post, defer, context } = await setup()
  w.openPlanner('tasks')
  expect(w.openNewPlanning('long_term_goal')).toBe(true)
  expect(state()).toMatchObject({ composeOpen: true, composeMode: 'long_term_goal', page: '今日焦点' })
  expect(w.openTour()).toBe(false)
  respond(coach)
  await w.begin('long_term_goal', '上岗', 'standard', 'v2')
  respond(skeleton)
  await w.submitWidgetResponse('够了', { horizon: '八周' }, true)
  expect(context().knownSlots).toEqual({ horizon: '八周' })
  const edited = structuredClone(skeleton)
  edited.stages[0].title = '我的修改'
  const slow = defer()
  const pending = w.discussSkeleton(edited, '延长')
  edited.stages[0].title = '不应同步'
  expect(state()).toMatchObject({ refining: true, loading: true, frame: { stages: [{ title: '我的修改' }, { title: '交接' }] } })
  expect(state().flow!.pendingSkeleton).toEqual(state().frame)
  w.navigate('设置中心')
  w.openPlanner('chat')
  expect(state().page).toBe('今日焦点')
  await slow.ready()
  w.cancelRefine()
  expect(slow.aborted()).toBe(true)
  slow.resolve({ ...skeleton, title: '迟到' })
  await pending
  expect(state().frame).toMatchObject({ stages: [{ title: '我的修改' }, { title: '交接' }] })
  expect(state().flow?.stage).toBe('diagnosing')
  expect(state().flow?.pendingSkeleton).toBeUndefined()
  expect(state().refining).toBe(false)
  post.mockRejectedValueOnce(Error('offline'))
  await w.discussSkeleton(edited, '换顺序')
  expect(state().error).toContain('offline')
  expect(state().frame).toEqual(edited)
  expect(state().flow?.stage).toBe('diagnosing')
  expect(state().flow?.pendingSkeleton).toBeUndefined()
  respond(coach)
  await w.discussSkeleton(edited, '减少时间')
  expect(state().flow?.stage).toBe('discussing_skeleton')
  expect(state().frame).toEqual(coach)
  post.mockRejectedValueOnce(Error('offline'))
  const retry = w.submitWidgetResponse('保日期')
  expect(state().frame).toEqual(coach)
  await retry
  expect(state().frame).toEqual(coach)
  expect(state().flow?.pendingSkeleton).toEqual(edited)
  const delayed = defer()
  const cancelled = w.submitWidgetResponse('保范围')
  await delayed.ready()
  w.cancelRefine()
  await cancelled
  expect(state().frame).toEqual(coach)
  expect(state().flow?.pendingSkeleton).toEqual(edited)
  respond({ ...skeleton, title: '更新后' })
  await w.submitWidgetResponse('保日期', { route: 'deadline' })
  expect(context().pendingSkeleton).toEqual(edited)
  expect(context().skeletonHistory).toEqual(['减少时间'])
  expect(state().frame).toMatchObject({ type: 'skeleton_card', title: '更新后' })
  expect(state().draft).toBeNull()
  respond(detail)
  await w.refine(edited)
  expect(state().flow?.stage).toBe('detailing')
  await w.confirm(state().draft!, 'later')
  expect(state()).toMatchObject({ plannerTab: 'goals', page: '目标清单', composeOpen: false })
  const { goals, stages, tasks } = state().data
  w.setPlannerTab('chat')
  respond(action)
  await w.expand(goals[0].id, stages[0].id, tasks[1].id)
  const expansion = state().draft
  await w.change({ kind: 'delete_parent', parent: 'task', id: tasks[0].id })
  expect(state().draft).toBe(expansion)
  await w.confirm(state().draft!, 'later')
  expect(state().plannerTab).toBe('goals')
  respond(action)
  await w.begin('single_task', '试讲', 'standard', 'v2')
  await w.confirm(state().draft!, 'later')
  expect(state().plannerTab).toBe('tasks')
})

it('讨论取舍时返回手改路线图，不清空诊断上下文，迟到请求不能覆盖', async () => {
  const { w, state, defer, respond } = await setup()
  respond(coach)
  await w.begin('long_term_goal', '上岗')
  respond(skeleton)
  await w.submitWidgetResponse('八周', { horizon: '八周' }, true)
  const edited = { ...skeleton, title: '手改路线图' }
  respond(coach)
  await w.discussSkeleton(edited, '能否压缩？')
  expect(state().frame?.type).toBe('coach_turn')
  w.returnToPendingSkeleton()
  expect(state()).toMatchObject({
    frame: edited, flow: { stage: 'diagnosing', knownSlots: { horizon: '八周' } },
    loading: false, refining: false, error: '',
  })
  expect(state().flow?.pendingSkeleton).toBeUndefined()
  const slow = defer()
  const pending = w.discussSkeleton(edited, '再商量')
  await slow.ready()
  w.returnToPendingSkeleton()
  expect(slow.aborted()).toBe(true)
  slow.resolve(skeleton)
  await pending
  expect(state().frame).toEqual(edited)
  respond(detail)
  await w.refine(edited)
  w.returnToPendingSkeleton()
  expect(state().draft?.skeleton).toEqual(edited)
})

it('诊断转聊天以可读摘要发送，旧 W1 不再占用；无内容时仅开空聊天室', async () => {
  const { w, state, respond, post, context } = await setup()
  respond(coach)
  await w.begin('long_term_goal', ' 准备入职 ')
  respond(coach)
  await w.submitWidgetResponse('每周九小时', { weekly_budget: 9 })
  respond(reply)
  await w.switchToThoughtChat(' 但我有点紧张 ')
  expect(state()).toMatchObject({
    page: '目标清单', plannerTab: 'chat', composeOpen: false, flow: null, frame: null, draft: null, thoughtError: '',
  })
  expect(context().messages).toEqual([{ role: 'user', content: '准备入职\n每周九小时\n但我有点紧张' }])
  expect(state().data.thought_threads).toHaveLength(1)
  await w.switchToThoughtChat('  ')
  expect(state()).toMatchObject({ activeThreadId: null, plannerTab: 'chat', thoughtSending: false })
  expect(state().data.thought_threads).toHaveLength(1)
  expect(post).toHaveBeenCalledTimes(3)
})

it('聊天在队列外请求，允许切页与切换线程，日志、记忆和回复归属原线程', async () => {
  const { state, w, respond, defer, context } = await setup()
  respond(reply)
  await w.startThoughtFromHome('我担心开口')
  const first = state().activeThreadId!
  expect(state()).toMatchObject({ composeOpen: false, page: '目标清单', plannerTab: 'chat', thoughtSending: false })
  expect(state().data.debug_logs[0]).toMatchObject({ workflow: 'CHAT', result: '通过' })
  expect(state().data.ai_memories[0]).toMatchObject(reply.memory_note)
  expect(state().data.thought_threads[0].messages[1]).toMatchObject({
    content: reply.reply, widgets: reply.widgets, handoff_proposal: proposal,
  })
  w.newThoughtThread()
  const slow = defer()
  const send = w.sendThoughtMessage('新话题', '选择了站会')
  await slow.ready()
  expect(w.openTour()).toBe(false)
  const second = state().activeThreadId!
  expect(second).not.toBe(first)
  w.selectThoughtThread(first)
  w.navigate('今日焦点')
  await w.savePreferences({ habits: ['先记录'] })
  expect(context().messages[0].content).toContain('选择了站会')
  slow.resolve({ type: 'thought_reply', reply: '仅第二个线程' })
  await send
  expect(state()).toMatchObject({ activeThreadId: first, page: '今日焦点', thoughtSending: false })
  const threads = state().data.thought_threads
  expect(threads.find((t) => t.id === second)?.messages[1].content).toBe('仅第二个线程')
  expect(threads.find((t) => t.id === first)?.messages).toHaveLength(2)
})

it.each(['delete', 'clear', 'restore'] as const)('%s 中止聊天，迟到响应不复活、不写记忆（导入含相同 ID）', async (op) => {
  const { state, w, defer } = await setup()
  const slow = defer()
  const send = w.startThoughtFromHome('担心上岗')
  await slow.ready()
  const id = state().activeThreadId!
  const backup = exportData(state().data)
  if (op === 'delete') await w.deleteThoughtThread(id)
  else if (op === 'clear') await w.clear()
  else await w.restore(backup)
  expect(slow.aborted()).toBe(true)
  expect(state()).toMatchObject({ thoughtSending: false, activeThreadId: null, thoughtError: '', composeOpen: false })
  slow.resolve(reply)
  await send
  expect(state().data.thought_threads).toHaveLength(op === 'restore' ? 1 : 0)
  if (op === 'restore') expect(state().data.thought_threads[0].messages).toHaveLength(1)
  expect(state().data.ai_memories).toEqual([])
})

it('主窗与聊天独立取消；旧发送迟到不能提前结束下一轮', async () => {
  const { state, w, defer } = await setup()
  const chat = defer()
  const sending = w.startThoughtFromHome('想说说')
  await chat.ready()
  const main = defer()
  const planning = w.begin('single_task', '写稿')
  await main.ready()
  w.cancelThoughtSend()
  expect(chat.aborted()).toBe(true)
  expect(main.aborted()).toBe(false)
  const next = defer()
  const second = w.sendThoughtMessage('再试试')
  await next.ready()
  chat.resolve(reply)
  await sending
  expect(state().thoughtSending).toBe(true)
  w.cancel()
  expect(next.aborted()).toBe(false)
  main.resolve(action)
  next.resolve({ type: 'thought_reply', reply: '第二次' })
  await Promise.all([planning, second])
  expect(state().draft).toBeNull()
  expect(state().data.thought_threads[0].messages.map((m) => m.content)).toEqual(['再试试', '第二次'])
})

it('首句还在队列里就取消，不留下无对应会话的 ID，下一次发送可正常新建', async () => {
  const { state, w, respond, post } = await setup()
  const pending = w.sendThoughtMessage('取消首句')
  w.cancelThoughtSend()
  await pending
  expect(state().activeThreadId).toBeNull()
  expect(post).not.toHaveBeenCalled()
  respond(reply)
  await w.sendThoughtMessage('真正的首句')
  expect(state().data.thought_threads[0]).toMatchObject({ id: state().activeThreadId, title: '真正的首句' })
})

it('助手落库期间删除目标会话，已排队的记忆仍须核验令牌', async () => {
  const { state, w, respond } = await setup()
  const { BrowserStorageAdapter } = await import('../adapters/storageAdapter')
  const write = BrowserStorageAdapter.prototype.write
  let deletion: Promise<void> | undefined
  vi.spyOn(BrowserStorageAdapter.prototype, 'write').mockImplementation(async function (this: InstanceType<typeof BrowserStorageAdapter>, ...args) {
    await write.apply(this, args)
    if (args[0] === 'upsert_thought_thread' && args[1].messages.at(-1)?.role === 'assistant')
      deletion = w.deleteThoughtThread(args[1].id)
  })
  respond(reply)
  await w.sendThoughtMessage('写入时删除')
  expect(deletion).toBeDefined()
  await deletion
  expect(state().data.thought_threads).toEqual([])
  expect(state().data.ai_memories).toEqual([])
})

it('存储中的线程消失，即使令牌没变也不补写助手或记忆', async () => {
  const { state, w, defer } = await setup()
  const { BrowserStorageAdapter } = await import('../adapters/storageAdapter')
  const slow = defer()
  const pending = w.sendThoughtMessage('旧会话')
  await slow.ready()
  await new BrowserStorageAdapter().write('delete_thought_thread', { id: state().activeThreadId! })
  slow.resolve(reply)
  await pending
  expect(state().data.thought_threads).toEqual([])
  expect(state().data.ai_memories).toEqual([])
})

it('聊天凭据不入库；未披露或修复前撤回均不偷跑', async () => {
  const { state, w, post } = await setup(false)
  await w.startThoughtFromHome('sk-sensitive')
  await w.sendThoughtMessage('试试', '密码：测试')
  expect(state().thoughtError).toContain('敏感凭据')
  expect(state().data.thought_threads).toHaveLength(0)
  await w.sendThoughtMessage('正常话题')
  expect(state().thoughtError).toContain('披露')
  expect(state().data.thought_threads).toHaveLength(0)
  expect(post).not.toHaveBeenCalled()
  await w.consent(true)
  post.mockImplementationOnce(async () => {
    await w.consent(false)
    return response({})
  })
  await w.sendThoughtMessage('继续')
  expect(post).toHaveBeenCalledOnce()
  expect(state().thoughtError).toContain('披露')
  expect(state().data.thought_threads).toEqual([])
  expect(state().thoughtDraft).toBe('继续')
})

it('占用与敏感交接不误标记，新建和交接默认进入 v2 并携带完整上下文', async () => {
  const { state, set, w, respond, context } = await setup()
  respond(reply)
  await w.startThoughtFromHome('想说说')
  const id = state().activeThreadId!
  const handed = () => state().data.thought_threads[0].handed_off_to
  respond(action)
  await w.begin('single_task', '草案')
  expect(state().flow?.protocol).toBe('v2')
  const draft = state().draft
  expect(w.openNewPlanning()).toBe(false)
  expect(await w.acceptHandoff(id, proposal)).toBe(false)
  expect(state().thoughtError).toContain('请先完成或取消当前规划草案')
  expect(state().draft).toBe(draft)
  expect(handed()).toBeFalsy()
  w.cancel()
  set({ waiting: true })
  expect(w.openNewPlanning('long_term_goal')).toBe(false)
  expect(await w.acceptHandoff(id, proposal)).toBe(false)
  set({ waiting: false })
  expect(await w.acceptHandoff(id, { ...proposal, carried_context: 'sk-secret' })).toBe(false)
  expect(handed()).toBeFalsy()
  respond(coach)
  expect(await w.acceptHandoff(id, proposal)).toBe(true)
  expect(handed()).toBe('long_term_goal')
  expect(state()).toMatchObject({
    composeOpen: true, composeMode: 'long_term_goal', page: '今日焦点',
    flow: { protocol: 'v2', stage: 'diagnosing', handoffSource: proposal.carried_context },
  })
  expect(context()).toMatchObject({ handoffSource: proposal.carried_context, history: [proposal.carried_context] })
})

it('空输入离页与开始计时自动关闭，规划中拒绝启动，W2 离线保留重拆来源', async () => {
  const { w, state, respond, post } = await setup()
  w.openNewPlanning()
  w.navigate('目标清单')
  expect(state().composeOpen).toBe(false)
  await w.quickStart('手工任务')
  const id = state().selected
  await w.pause()
  w.openNewPlanning()
  await w.start(id)
  expect(state().composeOpen).toBe(false)
  await w.pause()
  respond(action)
  await w.begin('single_task', '写稿')
  await w.start(id)
  expect(state().error).toContain('请先完成或取消当前规划，再开始计时')
  expect(state().data.active_timer_state).toBeNull()
  w.cancel()
  post.mockRejectedValueOnce(Error('offline'))
  await w.split(id)
  expect(state()).toMatchObject({ source: id, loading: false, draft: null, target: undefined })
})

it('细化追问可转聊天；展开等待拦截，离线释放规划通道，删除命中才取消', async () => {
  const { w, state, respond, post, set } = await setup()
  respond(coach)
  await w.begin('long_term_goal', '上岗')
  respond(skeleton)
  await w.answer('八周', true)
  respond(coach)
  await w.refine(skeleton)
  respond(reply)
  await w.switchToThoughtChat('想聊聊')
  expect(state()).toMatchObject({ plannerTab: 'chat', flow: null, thoughtError: '' })
  respond(coach)
  await w.begin('long_term_goal', '上岗')
  respond(skeleton)
  await w.answer('八周', true)
  respond(detail)
  await w.refine(skeleton)
  await w.confirm(state().draft!, 'later')
  const { goals, stages } = state().data
  const expand = () => w.expand(goals[0].id, stages[1].id)
  set({ waiting: true })
  post.mockClear()
  await expand()
  expect(post).not.toHaveBeenCalled()
  set({ waiting: false })
  post.mockRejectedValueOnce(Error('offline'))
  await expand()
  expect(state()).toMatchObject({ loading: false, target: undefined, draft: null })
  expect(w.openNewPlanning()).toBe(true)
  w.cancel()
  respond(detail)
  await expand()
  const draft = state().draft
  expect(draft).not.toBeNull()
  await w.change({ kind: 'delete_parent', parent: 'stage', id: stages[0].id })
  expect(state().draft).toBe(draft)
  await w.change({ kind: 'delete_parent', parent: 'stage', id: stages[1].id })
  expect(state().draft).toBeNull()
})

it('交接失败留在提案；连点不解锁首轮，撤销不误标记', async () => {
  const { w, state, respond, defer, post } = await setup()
  respond(reply)
  await w.startThoughtFromHome('聊聊')
  const id = state().activeThreadId!
  const handoff = () => w.acceptHandoff(id, proposal)
  await w.consent(false)
  expect(await handoff()).toBe(false)
  expect(state().thoughtError).toContain('披露')
  await w.consent(true)
  await w.saveKey('')
  expect(await handoff()).toBe(false)
  expect(state().thoughtError).toContain('API Key')
  w.newThoughtThread()
  await w.sendThoughtMessage('缺 Key')
  expect(state().data.thought_threads).toHaveLength(1)
  w.selectThoughtThread(id)
  await w.saveKey('test-only')
  post.mockRejectedValueOnce(Error('offline'))
  expect(await handoff()).toBe(false)
  expect(state().thoughtError).toContain('offline')
  const slow = defer()
  const pending = handoff()
  expect(await handoff()).toBe(false)
  await slow.ready()
  expect(state().loading).toBe(true)
  w.cancel()
  expect(await pending).toBe(false)
  expect(state()).toMatchObject({ page: '目标清单', plannerTab: 'chat', activeThreadId: id, loading: false })
  expect(state().data.thought_threads[0].handed_off_to).toBeFalsy()
  expect(state().data.thought_threads[0].messages.at(-1)?.handoff_proposal).toEqual(proposal)
})

it.each(['loading', 'writing'] as const)('交接在 %s 期间取消，落库标记与首帧一起撤销', async (phase) => {
  const { w, state, respond } = await setup()
  respond(reply)
  await w.startThoughtFromHome('聊聊')
  const id = state().activeThreadId!
  const { BrowserStorageAdapter } = await import('../adapters/storageAdapter')
  const db = new BrowserStorageAdapter()
  const { load, write } = BrowserStorageAdapter.prototype
  let reads = 0
  let marks = 0
  vi.spyOn(BrowserStorageAdapter.prototype, 'load').mockImplementation(async function (this: typeof db) {
    const data = await load.call(this)
    // The first post-log read refreshes the store; the next reads the handoff target.
    if (phase === 'loading' && data.debug_logs.length === 2 && ++reads === 2) w.cancel()
    return data
  })
  vi.spyOn(BrowserStorageAdapter.prototype, 'write').mockImplementation(async function (this: typeof db, ...args) {
    await write.apply(this, args)
    if (args[0] === 'upsert_thought_thread' && args[1].handed_off_to) {
      marks++
      if (phase === 'writing') w.cancel()
    }
  })
  respond(coach)
  expect(await w.acceptHandoff(id, proposal)).toBe(false)
  expect(marks).toBe(phase === 'writing' ? 1 : 0)
  expect(state()).toMatchObject({ frame: null, loading: false, plannerTab: 'chat', activeThreadId: id })
  expect((await db.load()).thought_threads[0].handed_off_to).toBeFalsy()
  expect(state().data.thought_threads[0].handed_off_to).toBeFalsy()
})

it('首页预检失败不切页，失败原文可重试，取消及离线回滚旧线程', async () => {
  const { w, state, respond, post, defer } = await setup(false)
  const text = '  想聊聊上岗  '
  for (const [input, error] of [['password是P@ssw0rd', '敏感凭据'], [text, '披露']]) {
    expect(await w.startThoughtFromHome(input)).toBe(false)
    expect(state().error).toContain(error)
    expect(state().page).toBe('今日焦点')
  }
  await w.consent(true)
  await w.saveKey('')
  expect(await w.startThoughtFromHome(text)).toBe(false)
  expect(state().error).toContain('API Key')
  expect(state().page).toBe('今日焦点')
  expect(post).not.toHaveBeenCalled()
  await w.saveKey('test-only')
  post.mockRejectedValueOnce(Error('offline'))
  expect(await w.startThoughtFromHome(text)).toBe(false)
  expect(state()).toMatchObject({
    page: '目标清单', plannerTab: 'chat', activeThreadId: null, thoughtDraft: text, thoughtSending: false,
  })
  expect(state().data.thought_threads).toEqual([])
  expect(state().thoughtError).toContain('offline')
  respond(reply)
  expect(await w.sendThoughtMessage(state().thoughtDraft)).toBe(true)
  expect(state().thoughtDraft).toBe('')
  const before = state().data.thought_threads
  expect(before[0].messages).toHaveLength(2)
  const slow = defer()
  const pending = w.sendThoughtMessage(' 下一句 ', '选择站会')
  await slow.ready()
  expect(state().data.thought_threads[0].messages).toHaveLength(3)
  w.cancelThoughtSend()
  expect(await pending).toBe(false)
  expect(state().thoughtDraft).toBe(' 下一句 ')
  expect(state().data.thought_threads).toEqual(before)
  post.mockRejectedValueOnce(Error('offline'))
  expect(await w.sendThoughtMessage('另一个问题')).toBe(false)
  expect(state().thoughtDraft).toBe('另一个问题')
  expect(state().data.thought_threads).toEqual(before)
})

it('聊天前置校验保留输入；首句取消删除空线程，新建、清空、导入清除草稿', async () => {
  const { w, state, defer } = await setup(false)
  w.setThoughtDraft('还没发出去')
  expect(await w.sendThoughtMessage(state().thoughtDraft)).toBe(false)
  await w.consent(true)
  await w.saveKey('')
  expect(await w.sendThoughtMessage(state().thoughtDraft)).toBe(false)
  expect(await w.sendThoughtMessage(state().thoughtDraft, 'token为P@ssw0rd')).toBe(false)
  expect(state().thoughtDraft).toBe('还没发出去')
  expect(state().data.thought_threads).toEqual([])
  await w.saveKey('test-only')
  const slow = defer()
  const pending = w.sendThoughtMessage(state().thoughtDraft)
  await slow.ready()
  w.cancelThoughtSend()
  expect(await pending).toBe(false)
  expect(state().thoughtDraft).toBe('还没发出去')
  expect(state().data.thought_threads).toEqual([])
  expect(state().activeThreadId).toBeNull()
  w.newThoughtThread()
  expect(state().thoughtDraft).toBe('')
  w.setThoughtDraft('清空')
  await w.clear()
  expect(state().thoughtDraft).toBe('')
  w.setThoughtDraft('导入')
  await w.restore(exportData(state().data))
  expect(state().thoughtDraft).toBe('')
})

it('助手消息写入期间取消，撤回本轮两条消息且不写入记忆', async () => {
  const { state, w, respond } = await setup()
  const { BrowserStorageAdapter } = await import('../adapters/storageAdapter')
  const db = new BrowserStorageAdapter()
  const write = BrowserStorageAdapter.prototype.write
  vi.spyOn(BrowserStorageAdapter.prototype, 'write').mockImplementation(async function (this: typeof db, ...args) {
    await write.apply(this, args)
    if (args[0] === 'upsert_thought_thread' && args[1].messages.at(-1)?.role === 'assistant')
      w.cancelThoughtSend()
  })
  respond(reply)
  expect(await w.startThoughtFromHome('原文')).toBe(false)
  expect((await db.load()).thought_threads).toEqual([])
  expect(state().data.ai_memories).toEqual([])
  expect(state()).toMatchObject({ activeThreadId: null, thoughtSending: false, thoughtDraft: '原文' })
})

it('D2 多方向请求与新期限都进聊天上下文，推荐不创建计划或计时', async () => {
  const { w, state, respond, context } = await setup()
  respond({ type: 'thought_reply', reply: '先给项目留四十分钟。' })
  await w.sendThoughtMessage('项目、编程和英语只有一小时，帮我排个顺序')
  expect(context().thread_stance).toBeUndefined()
  respond({ type: 'thought_reply', reply: '周五要面试，先练英语。' })
  await w.sendThoughtMessage('对了，周五有英语面试')
  expect(context().messages.map((m: { content: string }) => m.content)).toEqual([
    '项目、编程和英语只有一小时，帮我排个顺序', '先给项目留四十分钟。', '对了，周五有英语面试',
  ])
  expect(state().data).toMatchObject({ goals: [], tasks: [], active_timer_state: null })
})

it('自然表达由模型识别，后续未返回意愿时沿用已保存的倾听', async () => {
  const { w, respond, state, context } = await setup()
  respond({ type: 'thought_reply', reply: '好，我在听。', thread_stance: { mode: 'listen' } })
  await w.sendThoughtMessage('先别给建议，我还不知道该怎么办')
  expect(context().thread_stance).toBeUndefined()
  expect(state().data.thought_threads[0]).toMatchObject({ stance_revision: 0, stance: { mode: 'listen', source: 'model' } })
  respond({ type: 'thought_reply', reply: '嗯。' })
  await w.sendThoughtMessage('我也不知道该怎么做')
  expect(context().thread_stance).toEqual({ mode: 'listen' })
  expect(state().data.thought_threads[0].stance_revision).toBe(0)
})

it('C1 改口时请求仍带旧意愿，回复提交后更新模型意愿且不递增，切线程与删除隔离', async () => {
  const { w, respond, state, context } = await setup()
  const thread = () => state().data.thought_threads[0]
  const model = (mode: string) => ({ type: 'thought_reply', reply: '好', thread_stance: { mode } })
  respond(model('listen'))
  await w.sendThoughtMessage('先听我说，不要给建议')
  expect(context().thread_stance).toBeUndefined()
  expect(thread()).toMatchObject({ stance_revision: 0, stance: { source: 'model', mode: 'listen', revision: 0 } })
  respond(model('advise'))
  await w.sendThoughtMessage('现在我应该怎么做？')
  expect(context().thread_stance).toEqual({ mode: 'listen' })
  expect(thread()).toMatchObject({ stance_revision: 0, stance: { source: 'model', mode: 'advise', revision: 0 } })
  await w.setThoughtThreadStance(thread().id, { mode: 'listen' })
  respond(model('balanced'))
  await w.sendThoughtMessage('现在都可以')
  expect(thread()).toMatchObject({ stance_revision: 1, stance: { source: 'model', mode: 'balanced', revision: 1 } })
  const id = thread().id
  w.newThoughtThread()
  respond({ type: 'thought_reply', reply: '嗯' })
  await w.sendThoughtMessage('新话题')
  expect(context().thread_stance).toBeUndefined()
  w.selectThoughtThread(id)
  await w.deleteThoughtThread(id)
  await w.setThoughtThreadStance(id, { mode: 'listen' })
  expect(state().data.thought_threads.map((t) => t.id)).not.toContain(id)
})

it.each(['listen', 'advise', null] as const)('满窗在途独立操作 %s 取消后保留，恢复完整消息', async (mode) => {
  const { w, state, respond, defer } = await setup()
  respond({ type: 'thought_reply', reply: '好的', thread_stance: { mode: 'listen' } })
  await w.sendThoughtMessage('先听我说')
  const thread = state().data.thought_threads[0]
  const db = new (await import('../adapters/storageAdapter')).BrowserStorageAdapter()
  const messages = Array.from({ length: 40 }, (_, i) => ({ ...thread.messages[i % 2], id: String(i), content: `第${i}条` }))
  await db.write('upsert_thought_thread', { ...thread, messages })
  const slow = defer()
  const pending = w.sendThoughtMessage('现在请给我建议')
  await slow.ready()
  await w.setThoughtThreadStance(thread.id, mode ? { mode } : null)
  w.cancelThoughtSend()
  slow.resolve(reply)
  await pending
  const latest = state().data.thought_threads[0]
  expect(latest.messages).toEqual(messages)
  expect(latest.stance_revision).toBe(1)
  expect(latest.stance?.mode ?? null).toBe(mode)
})

it.each(['先听我说', '这次直接给建议', '本轮只要结论'])('在途切换与混合返回均阻止临时意愿旁路：%s', async (temporary) => {
  const { w, state, defer, respond } = await setup()
  respond({ type: 'thought_reply', reply: '好' })
  await w.sendThoughtMessage('聊聊')
  const id = state().activeThreadId!
  const slow = defer()
  const pending = w.sendThoughtMessage('然后呢')
  await slow.ready()
  await w.setThoughtThreadStance(id, { mode: 'advise' })
  slow.resolve({ ...reply, thread_stance: temporary === '先听我说' ? { mode: 'listen' } : undefined,
    memory_note: { ...reply.memory_note, effective_strategy: temporary },
    profile_suggestion: { reason: '对话反馈', patch: { current_focus_note: temporary } } })
  expect(await pending).toBe(true)
  expect(state().data.thought_threads[0]).toMatchObject({ stance_revision: 1, stance: { mode: 'advise', source: 'user' } })
  expect(state().data.ai_memories).toEqual([])
  expect(state().dialogueProfileHint).toBeNull()
})

it('助手携模型意愿写入时取消恢复满窗原意愿，失败及第21线程淘汰可撤回', async () => {
  const { state, w, respond, post, defer } = await setup()
  const { BrowserStorageAdapter } = await import('../adapters/storageAdapter')
  const db = new BrowserStorageAdapter()
  respond({ type: 'thought_reply', reply: '好', thread_stance: { mode: 'listen' } })
  await w.sendThoughtMessage('先听我说')
  const thread = state().data.thought_threads[0]
  const messages = Array.from({ length: 40 }, (_, i) => ({ ...thread.messages[i % 2], id: String(i) }))
  await db.write('upsert_thought_thread', { ...thread, messages })
  const original = (await db.load()).thought_threads[0]
  const write = BrowserStorageAdapter.prototype.write
  const spy = vi.spyOn(BrowserStorageAdapter.prototype, 'write').mockImplementation(async function (this: typeof db, ...args) {
    await write.apply(this, args)
    if (args[0] === 'upsert_thought_thread' && args[1].stance?.mode === 'advise') w.cancelThoughtSend()
  })
  respond({ ...reply, thread_stance: { mode: 'advise' } })
  expect(await w.sendThoughtMessage('嗯嗯')).toBe(false)
  spy.mockRestore()
  expect((await db.load()).thought_threads[0]).toEqual(original)
  post.mockRejectedValueOnce(Error('offline'))
  expect(await w.sendThoughtMessage('应该怎么做？')).toBe(false)
  expect((await db.load()).thought_threads[0]).toEqual(original)
  for (let i = 1; i < 20; i++) await db.write('upsert_thought_thread', { ...thread, id: 't' + i, updated_at: i })
  const before = (await db.load()).thought_threads
  w.newThoughtThread()
  const slow = defer()
  const pending = w.sendThoughtMessage('先听我说')
  await slow.ready()
  w.cancelThoughtSend()
  slow.resolve(reply)
  await pending
  expect((await db.load()).thought_threads).toEqual(before)
})

it('P1 展开前拒绝已删实体及跨目标、跨阶段任务，不发请求', async () => {
  const { w, state, post, set } = await setup()
  const goal = { id: 'g', title: '目标', created_at: 0, background_summary: '', status: 'active' as const }
  const stage = { id: 's', goal_id: 'g', title: '阶段', sort_order: 0, status: 'active' as const }
  const task = { id: 't', stage_id: 's', goal_id: 'g', title: '任务', status: 'pending_split' as const, background_summary: '', is_today_focus: false }
  for (const [g, s, t] of [[{ is_deleted: true }, {}, {}], [{}, { is_deleted: true }, {}], [{}, {}, { is_deleted: true }],
    [{}, { goal_id: 'other' }, {}], [{}, {}, { goal_id: 'other' }], [{}, {}, { stage_id: 'other' }]] as const) {
    set({ data: { ...state().data, goals: [{ ...goal, ...g }], stages: [{ ...stage, ...s }], tasks: [{ ...task, ...t }] } })
    await w.expand('g', 's', 't')
    expect(state().error).toContain('归属')
  }
  await w.expand('missing', 's')
  expect(post).not.toHaveBeenCalled()
})

it('规划转聊预检失败不丢原追问', async () => {
  const { w, state, respond } = await setup()
  respond(coach)
  await w.begin('long_term_goal', '上岗')
  await w.consent(false)
  expect(await w.switchToThoughtChat('说说')).toBe(false)
  expect(state()).toMatchObject({ page: '今日焦点', frame: coach, thoughtSending: false })
  expect(state().error).toContain('披露')
})

it('导入写入失败不误撤销原披露，重新保存 Key 后可发送', async () => {
  const { w, state, respond } = await setup()
  const { BrowserStorageAdapter } = await import('../adapters/storageAdapter')
  vi.spyOn(BrowserStorageAdapter.prototype, 'write').mockRejectedValueOnce(Error('import failed'))
  await w.restore(exportData(state().data))
  expect(state().error).toContain('import failed')
  await w.saveKey('test-only')
  respond(reply)
  await w.sendThoughtMessage('原披露仍然有效')
  expect(state().data.thought_threads[0].messages).toHaveLength(2)
})

it('锁定时清空、导入及无效备份不取消正在发送的聊天', async () => {
  const { w, state, defer } = await setup()
  const slow = defer()
  const pending = w.startThoughtFromHome('聊聊')
  await slow.ready()
  const id = state().activeThreadId
  const { DistractionGuardController } = await import('./distractionGuardController')
  const locked = vi.spyOn(DistractionGuardController.prototype, 'locked', 'get').mockReturnValue(true)
  await w.clear()
  await w.restore(exportData(state().data))
  await w.expand('blocked', 'blocked')
  expect(state().error).toContain('计时')
  locked.mockRestore()
  await w.restore('{')
  expect(slow.aborted()).toBe(false)
  expect(state()).toMatchObject({ thoughtSending: true, activeThreadId: id })
  slow.resolve(reply)
  await pending
  expect(state().data.thought_threads[0].messages).toHaveLength(2)
})
