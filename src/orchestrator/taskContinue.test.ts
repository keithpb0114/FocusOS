import { afterEach, expect, it, vi } from 'vitest'
import { exportData } from './dataPortability'
import { selectHomeCandidates, taskContinuationSnapshot } from '../domain/taskContinuity'
import { splitSessionAcrossMidnight } from '../domain/time'

const steps = [
  { title: '打开工程', est_minutes: 4 },
  { title: '运行一个客户端', est_minutes: 8 },
]
const action = {
  type: 'action_card',
  title: '一周学 IM',
  goal_note: '跑通消息',
  outline: [{ title: '群聊' }, { title: '部署' }],
  steps,
}
const note = { scope: 'coping', topic: '验证', difficulty: '无法复现', effective_strategy: '先运行示例' }
const answer = (proposal: unknown = null) => ({
  type: 'task_continue_reply',
  reply: '先验证一个客户端',
  suggestions: ['下一段呢？'],
  proposal,
  memory_note: note,
})
const adjust = { kind: 'adjust_remaining', summary: '只做十五分钟', steps }
const append = { kind: 'append_segment', summary: '展开下一段', steps }
const recommendation = { recommended_candidate_id: 'c2', reason: '还有一个可以直接做的小步骤' }
const response = (frame: unknown) =>
  Response.json({ choices: [{ message: { content: JSON.stringify(frame) } }] })
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { resolve, promise }
}
const dispose: Array<() => void> = []
afterEach(() => {
  dispose.splice(0).forEach((f) => f())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
async function setup(storage = new Map<string, string>()) {
  vi.resetModules()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  })
  const post = vi.fn()
  vi.stubGlobal('fetch', post)
  const { useWorkspace, contextBridge } = await import('./useFocusStore')
  const { BrowserStorageAdapter } = await import('../adapters/storageAdapter')
  const { sendPill, sendCard, bridge } = await import('./windowSync')
  vi.spyOn(bridge, 'getMonotonicMs').mockResolvedValue(100)
  const state = useWorkspace.getState,
    w = state()
  await w.init()
  await w.closeTour()
  await w.saveKey('test-only')
  dispose.push(w.dispose)
  const db = new BrowserStorageAdapter()
  const respond = (frame: unknown) => post.mockResolvedValueOnce(response(frame))
  const body = () => JSON.parse(post.mock.calls.at(-1)![1].body)
  const create = async (id = 't', multi = false) => {
    await db.write('commit_w1_single_task', {
      id,
      title: '项目' + id,
      background_summary: '私有背景',
      is_today_focus: false,
      steps: steps.map((s, i) => ({ ...s, id: id + i })),
      outline: multi ? action.outline : [],
    })
    await w.configure({})
  }
  const task = (id = 't') => state().data.tasks.find((t) => t.id === id)!
  return {
    w,
    state,
    storage,
    post,
    respond,
    body,
    create,
    task,
    db,
    BrowserStorageAdapter,
    bridge,
    sendPill,
    sendCard,
    contextBridge,
  }
}

it('手动轮廓与待确认草案共享快照锁，外部进展明确提示；确认时重新校验节奏', async () => {
  const { w, create, task, state, respond, db, post } = await setup()
  await create('t', true)
  const base = taskContinuationSnapshot(state().data, task())
  const outline = structuredClone(task().outline!)
  outline[0].status = 'done'
  respond(answer({ kind: 'update_outline', summary: '依据刚补充的进展', outline }))
  expect(await w.sendTaskMessage('t', '群聊在外部已经完成了')).toBe(true)
  const draft = state().taskContinueDraft!
  expect(draft.externalDoneIds).toEqual([outline[0].id])
  expect(task().outline![0].status).toBe('planned')
  await w.updateTaskOutline('t', [...task().outline!, { title: '检查部署' }], base)
  expect(task().outline![2].id).toBeTruthy()
  expect(await w.confirmTaskContinueProposal(draft)).toBe(false)
  respond(answer(adjust))
  await w.sendTaskMessage('t', '调整')
  await w.savePreferences({ step_preset: 'custom', step_min_min: 15, step_max_min: 30 })
  expect(await w.confirmTaskContinueProposal(state().taskContinueDraft!)).toBe(false)
  expect(state().taskContinueError).toContain('分钟')
  expect(task().task_messages ?? []).toEqual([])
  w.cancelTaskContinue()
  await db.write('commit_w1_single_task', {
    id: 'later',
    title: '待展开',
    background_summary: '',
    steps: [],
    is_today_focus: false,
  })
  expect(await w.sendTaskMessage('later', '开始')).toBe(false)
  expect(post).toHaveBeenCalledTimes(2)
})

it('主窗 W2 不盲发，失败可一键重试，重复提交与确认只记一次，第二次卡住仍可直接拆', async () => {
  const { w, create, post, respond, task, state } = await setup()
  await create()
  expect(w.openSplit('t0')).toBe(true)
  w.chooseReason('不知道怎么写')
  expect(post).not.toHaveBeenCalled()
  post.mockRejectedValueOnce(new Error('offline'))
  await w.split('t0', '不知道怎么写')
  expect(task().split_event_count).toBe(0)
  const split = { type: 'split_card', steps: steps.map((s) => ({ ...s, est_minutes: 3 })) }
  respond(split)
  await Promise.all([w.split('t0'), w.split('t0')])
  const draft = state().draft!
  await Promise.all([w.confirm(draft), w.confirm(draft)])
  expect(post).toHaveBeenCalledTimes(2)
  expect(task().split_event_count).toBe(1)
  const first = state().data.micro_steps.find((s) => s.split_group_id === 't0')!
  expect(w.openSplit(first.id)).toBe(true)
  respond(split)
  await w.split(first.id)
  w.cancel()
  expect(post).toHaveBeenCalledTimes(3)
  expect(task().split_event_count).toBe(1)
  expect(state().data.execution_preferences.resistance).toEqual({})
})

it('首次只绑定持久附件，同一任务微条完成、跨日重启、跳过群聊、续拆、纠偏和提前结束', async () => {
  const a = await setup()
  await a.w.addLibraryNote('代码', '已有客户端')
  const material = a.state().data.material_library[0]
  expect(a.w.attachLibraryMaterial(material.id)).toBe(true)
  await a.w.addContextPaste('这是临时材料')
  a.respond(action)
  await a.w.begin('single_task', '一周学 IM')
  expect(a.state().data.tasks).toEqual([])
  await a.w.confirm(a.state().draft!, 'today')
  const id = a.state().data.tasks[0].id
  expect(a.task(id)).toMatchObject({
    goal_note: '跑通消息',
    outline: [{ status: 'planned' }, { status: 'planned' }],
  })
  expect(a.state().data.material_library).toMatchObject([{ linked_task_ids: [id] }])
  const [first, last] = a.state().data.micro_steps
  await a.w.complete(first.id)
  await a.w.start(last.id)
  await a.sendPill({ action: 'complete', id: last.id })
  await a.w.tick()
  expect(a.state().pill?.mode).toBe('segment_done')
  expect(a.state().justFinishedTaskId).toBe(id)
  await a.sendPill({ action: 'dismiss_next', id: last.id })
  await a.w.tick()
  expect(a.task(id).progress_state).toBe('segment_done')
  await a.w.snoozeTaskForToday(id)
  expect(a.state()).toMatchObject({ selectedTaskId: null, justFinishedTaskId: null })
  expect(selectHomeCandidates(a.state().data, a.state().today, Date.now()).snoozedToday[0].task.id).toBe(id)
  a.w.dispose()
  const at = Date.now() + 7 * 86400000
  vi.spyOn(Date, 'now').mockReturnValue(at)
  const b = await setup(a.storage)
  expect(selectHomeCandidates(b.state().data, b.state().today, at).activeCandidates[0]).toMatchObject({
    kind: 'needs_continuation',
    longInterrupted: true,
  })
  const outline = structuredClone(b.task(id).outline!)
  outline[0].status = 'skipped'
  b.respond(answer({ kind: 'update_outline', summary: '先跳过群聊', outline }))
  expect(await b.w.sendTaskMessage(id, '先跳过群聊')).toBe(true)
  expect(b.state().data.ai_memories).toHaveLength(0)
  expect(await b.w.confirmTaskContinueProposal(b.state().taskContinueDraft!)).toBe(true)
  b.respond(answer(append))
  await b.w.sendTaskMessage(id, '拆下一段')
  const draft = b.state().taskContinueDraft!
  expect(
    await Promise.all([b.w.confirmTaskContinueProposal(draft), b.w.confirmTaskContinueProposal(draft)]),
  ).toEqual([true, false])
  expect(b.task(id).outline?.map((o) => o.status)).toEqual(['skipped', 'in_progress'])
  expect(b.state().data.micro_steps).toHaveLength(4)
  expect(b.state().data.active_timer_state).toBeNull()
  b.respond(answer(adjust))
  await b.w.sendTaskMessage(id, '只有15分钟')
  await b.w.confirmTaskContinueProposal(b.state().taskContinueDraft!)
  expect(b.state().data.micro_steps.filter((s) => s.is_deleted)).toHaveLength(2)
  b.respond(answer({ kind: 'finish_task', summary: '提前结束' }))
  await b.w.sendTaskMessage(id, '到此为止')
  await b.w.confirmTaskContinueProposal(b.state().taskContinueDraft!)
  expect(b.task(id)).toMatchObject({
    status: 'completed',
    outline: [{ status: 'skipped' }, { status: 'skipped' }],
  })
  expect(b.state()).toMatchObject({ selectedTaskId: null, justFinishedTaskId: id })
  expect(b.task(id).task_messages).toHaveLength(8)
  expect(b.state().data.step_sessions).toEqual(a.state().data.step_sessions)
  b.respond(answer(append))
  await b.w.sendTaskMessage(id, '还有后续')
  await b.w.confirmTaskContinueProposal(b.state().taskContinueDraft!, undefined, 'start')
  expect(b.state().data.active_timer_state).not.toBeNull()
  expect(b.task(id).status).toBe('active')
})

it('小事无轮廓，末步进入收尾不被另一件挤走；手动找回、取消草案、发新消息丢弃旧草案', async () => {
  const { w, respond, state, create, task, post } = await setup()
  respond({ type: 'action_card', title: '整理桌面', steps })
  await w.begin('single_task', '整理桌面')
  await w.confirm(state().draft!, 'today')
  const id = state().data.tasks[0].id
  expect(task(id).outline).toEqual([])
  await create()
  for (const s of state().data.micro_steps.filter((s) => s.task_id === id)) await w.complete(s.id)
  expect(state().justFinishedTaskId).toBe(id)
  expect(w.selectHomeTask('t')).toBe(true)
  expect(state().justFinishedTaskId).toBeNull()
  await w.snoozeTaskForToday('t')
  expect(w.selectHomeTask('t')).toBe(true)
  expect(state().selectedTaskId).toBe('t')
  respond(answer(adjust))
  await w.sendTaskMessage('t', '调整')
  w.cancelTaskContinue()
  expect(task().task_messages ?? []).toEqual([])
  respond(answer(adjust))
  await w.sendTaskMessage('t', '调整一次')
  const old = state().taskContinueDraft!
  respond(answer())
  await w.sendTaskMessage('t', '解释概念')
  expect(await w.confirmTaskContinueProposal(old)).toBe(false)
  expect(task().task_messages?.map((m) => m.content)).toEqual(['解释概念', '先验证一个客户端'])
  expect(state().data.ai_memories).toHaveLength(1)
  const count = post.mock.calls.length
  expect(await w.sendTaskMessage('t', '密钥=hidden')).toBe(false)
  expect(post).toHaveBeenCalledTimes(count)
})

it('普通零文件、临时仅本轮、显式核对才读最新关联，旧库缺失仅提示，绝不带入全库', async () => {
  const { w, state, create, db, contextBridge, respond, body } = await setup()
  await create()
  await w.addLibraryNote('未授权', '绝对不可见')
  const { BrowserContextBridge } = await import('../adapters/contextBridge')
  const [m] = await (contextBridge as InstanceType<typeof BrowserContextBridge>).registerFiles([
    new File(['最新代码'], 'source.txt'),
  ])
  await w.saveLibraryMaterial({ id: m.id, linked_task_ids: ['t'] })
  const read = vi.spyOn(contextBridge, 'readExcerpt')
  respond(answer())
  await w.sendTaskMessage('t', '这个概念？')
  expect(JSON.stringify(body())).not.toMatch(/最新代码|绝对不可见|source.txt/)
  expect(read).not.toHaveBeenCalled()
  w.setTaskAttachmentTarget('t')
  await w.addContextPaste('只看临时资料')
  respond(answer())
  await w.sendTaskMessage('t', '仅附件')
  expect(JSON.stringify(body())).toContain('只看临时资料')
  expect(JSON.stringify(body())).not.toMatch(/最新代码|绝对不可见|source.txt/)
  expect(read).not.toHaveBeenCalled()
  expect(state().taskSources).toEqual([])
  respond(answer())
  await w.sendTaskMessage('t', '', { checkLinkedMaterials: true })
  expect(JSON.stringify(body())).toContain('最新代码')
  expect(JSON.stringify(body())).not.toMatch(
    /绝对不可见|只看临时资料|search_past_memories|inspect_workspace_state/,
  )
  expect(read).toHaveBeenCalledOnce()
  await w.restore(exportData(await db.load()))
  await w.saveKey('test-only')
  respond(answer())
  await w.sendTaskMessage('t', '核对', { checkLinkedMaterials: true })
  expect(state().taskContinueWarning).toContain('重新关联')
  expect(read).toHaveBeenCalledOnce()
})

it('重复发送、网络失败、回包前变动和确认前零秒暂停/全额扣时均不落草案或记忆', async () => {
  const { w, state, create, task, db, respond, post } = await setup()
  await create()
  post.mockRejectedValueOnce(new Error('offline'))
  expect(await w.sendTaskMessage('t', '断网')).toBe(false)
  const wait = deferred<Response>()
  post.mockReturnValueOnce(wait.promise)
  const first = w.sendTaskMessage('t', '调整')
  expect(await w.sendTaskMessage('t', '再调整')).toBe(false)
  await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(2))
  await w.change({ kind: 'task_title', id: 't', title: '改名' })
  wait.resolve(response(answer(adjust)))
  expect(await first).toBe(false)
  expect(state().taskContinueDraft).toBeNull()
  for (const seconds of [0, 60]) {
    respond(answer(adjust))
    await w.sendTaskMessage('t', '调整')
    const draft = state().taskContinueDraft!
    await db.write('upsert_active_timer', {
      id: 'current',
      micro_step_id: 't0',
      started_at_mono: 1,
      started_at_wall: 1,
      last_checkpoint_wall: 1,
      accumulated_sec: seconds,
      guard_enabled: false,
    })
    const sessions = splitSessionAcrossMidnight('t0', 1, seconds)
    sessions[0].deducted_for_distraction = !!seconds
    await db.write('settle_timer_sessions', { micro_step_id: 't0', sessions })
    expect(await w.confirmTaskContinueProposal(draft)).toBe(false)
    expect(state().taskContinueError).toContain('重新核对')
  }
  expect(task().task_messages ?? []).toEqual([])
  expect(state().data.ai_memories).toHaveLength(0)
  const pending = deferred<Response>()
  post.mockReturnValueOnce(pending.promise)
  const sending = w.sendTaskMessage('t', '别复活')
  await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(5))
  await w.change({ kind: 'delete_parent', parent: 'task', id: 't' })
  pending.resolve(response(answer()))
  expect(await sending).toBe(false)
  expect(task().is_deleted).toBe(true)
  expect(state().data.ai_memories).toHaveLength(0)
})

it.each(['cancel', 'revoke', 'delete', 'restore', 'clear'])(
  '纯答疑写入期 %s 线性化回滚，不残留消息与记忆',
  async (mode) => {
    const { w, state, create, db, respond, BrowserStorageAdapter } = await setup()
    await create()
    const backup = exportData(await db.load())
    const wait = deferred<void>(),
      entered = deferred<void>()
    const write = BrowserStorageAdapter.prototype.write
    const spy = vi.spyOn(BrowserStorageAdapter.prototype, 'write').mockImplementation(async function (
      this: InstanceType<typeof BrowserStorageAdapter>,
      ...args
    ) {
      await write.apply(this, args)
      if (args[0] === 'save_task_messages' && !args[1].restore) {
        entered.resolve()
        await wait.promise
      }
    })
    respond(answer())
    const run = w.sendTaskMessage('t', '解释')
    await entered.promise
    const stop =
      mode === 'cancel'
        ? w.cancelTaskContinue()
        : mode === 'revoke'
          ? Promise.all([w.consent(false), w.consent(true)])
          : mode === 'delete'
            ? w.change({ kind: 'delete_parent', parent: 'task', id: 't' })
            : mode === 'restore'
              ? w.restore(backup)
              : w.clear()
    wait.resolve()
    await stop
    expect(await run).toBe(false)
    expect(spy.mock.calls.some((args) => args[0] === 'save_task_messages' && args[1].restore)).toBe(true)
    expect((await db.load()).tasks[0]?.task_messages ?? []).toEqual([])
    expect(state().data.ai_memories).toEqual([])
  },
)

it('真实首页可见才轻梳理、切页中止冷却、指纹变化、撤权重开、点击只切卡', async () => {
  const { w, state, create, post, respond } = await setup()
  await create('a')
  await create('b')
  await create('c')
  expect(post).not.toHaveBeenCalled()
  const wait = deferred<Response>()
  post.mockReturnValueOnce(wait.promise)
  w.setHomeVisible(true)
  await vi.waitFor(() => expect(post).toHaveBeenCalledOnce())
  w.navigate('目标清单')
  w.navigate('今日焦点')
  expect(post.mock.calls[0][1].signal.aborted).toBe(true)
  wait.resolve(response(recommendation))
  await w.tick()
  expect(post).toHaveBeenCalledOnce()
  expect(state().homeSuggestion).toBeNull()
  respond(recommendation)
  await w.change({ kind: 'task_title', id: 'c', title: '改名' })
  await vi.waitFor(() => expect(state().homeSuggestion?.taskId).toBe('b'))
  const stale = state().homeSuggestion!
  w.setSettingsOpen(true)
  w.setSettingsOpen(false)
  expect(w.acceptHomeSuggestion(stale)).toBe(false)
  expect(post).toHaveBeenCalledTimes(2)
  const late = deferred<Response>()
  post.mockReturnValueOnce(late.promise)
  await w.change({ kind: 'focus', id: 'b', value: true })
  await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(3))
  await Promise.all([w.consent(false), w.consent(true)])
  late.resolve(response(recommendation))
  await w.tick()
  expect(state().homeSuggestion).toBeNull()
  respond(recommendation)
  await w.change({ kind: 'step_title', id: 'a0', title: '检查' })
  await vi.waitFor(() => expect(state().homeSuggestion).toBeTruthy())
  const suggestion = state().homeSuggestion!
  expect(w.acceptHomeSuggestion(suggestion)).toBe(true)
  expect(state().selectedTaskId).toBe(suggestion.taskId)
  expect(state().data.active_timer_state).toBeNull()
  w.setHomeVisible(false)
  w.setHomeVisible(true)
  expect(post).toHaveBeenCalledTimes(4)
})

it('轻梳理失败五分钟冷却；关闭提示后同一指纹不重复消费，旧点击不抢占新主卡', async () => {
  const { w, post, state, create, respond } = await setup()
  await create('a')
  await create('b')
  const start = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start)
  post.mockRejectedValueOnce(new Error('offline'))
  w.setHomeVisible(true)
  await vi.waitFor(() => expect(post).toHaveBeenCalledOnce())
  clock.mockReturnValue(start + 299999)
  w.setHomeVisible(false)
  w.setHomeVisible(true)
  await w.tick()
  expect(post).toHaveBeenCalledOnce()
  clock.mockReturnValue(start + 300001)
  respond(recommendation)
  w.setHomeVisible(true)
  await vi.waitFor(() => expect(state().homeSuggestion).toBeTruthy())
  const old = state().homeSuggestion!
  w.dismissHomeSuggestion(old)
  w.setHomeVisible(false)
  w.setHomeVisible(true)
  await w.tick()
  expect(post).toHaveBeenCalledTimes(2)
  respond(recommendation)
  await w.change({ kind: 'focus', id: 'b', value: true })
  await vi.waitFor(() => expect(state().homeSuggestion?.taskId).toBe('a'))
  expect(w.acceptHomeSuggestion(old)).toBe(false)
  expect(state().selectedTaskId).toBeNull()
  const current = state().homeSuggestion!
  await w.start('a0')
  expect(w.acceptHomeSuggestion(current)).toBe(false)
  expect(state().data.active_timer_state?.micro_step_id).toBe('a0')
})

it('核对进展合并附件，最多8份/4图，强制正文门禁；撤销关联立即中止', async () => {
  const { w, db, state, create, respond, body, contextBridge, post } = await setup()
  await create()
  const { BrowserContextBridge } = await import('../adapters/contextBridge')
  const source = contextBridge as InstanceType<typeof BrowserContextBridge>
  const [large] = await source.registerFiles([new File(['资料'.repeat(2000)], '材料.txt')])
  await w.saveLibraryMaterial({ id: large.id, linked_task_ids: ['t'] })
  respond(answer())
  respond(answer())
  expect(await w.sendTaskMessage('t', '核对', { checkLinkedMaterials: true })).toBe(false)
  expect(state().taskContinueError).toContain('正文')
  expect(state().data.ai_memories).toEqual([])
  const wait = deferred<Response>()
  post.mockReturnValueOnce(wait.promise)
  const run = w.sendTaskMessage('t', '再核对', { checkLinkedMaterials: true })
  await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(3))
  await w.deleteLibraryMaterial(large.id)
  expect(post.mock.calls[2][1].signal.aborted).toBe(true)
  wait.resolve(response(answer()))
  expect(await run).toBe(false)
  const data = await db.load()
  data.material_library = Array.from({ length: 10 }, (_, i) => ({
    id: `item${i}`,
    name: `授权${i}`,
    summary: '受控',
    persisted: true,
    linked_task_ids: ['t'],
    ...(i < 5
      ? { kind: 'image' as const, image_data_url: 'data:image/png;base64,QQ==' }
      : { kind: 'note' as const, note_text: '正文' + i }),
  }))
  localStorage.setItem('focusos.m1', JSON.stringify(data))
  await w.configure({})
  w.setTaskAttachmentTarget('t')
  await w.addContextPaste('临时优先')
  respond(answer())
  expect(await w.sendTaskMessage('t', '核对', { checkLinkedMaterials: true })).toBe(true)
  const blocks = body().messages[1].content as { type: string; text?: string }[]
  expect(blocks.filter((b) => b.type === 'image_url')).toHaveLength(4)
  expect(blocks.filter((b) => b.text?.includes('source_id'))).toHaveLength(8)
  expect(JSON.stringify(blocks)).toContain('临时优先')
  expect(state().taskContinueWarning).toContain('超出')
})

it('B1 非重点主卡原生拖放仅属于 A，手动或自动切换后迟到附件失效，B 拆细不夹带正文', async () => {
  const { w, state, create, bridge, contextBridge, respond, body } = await setup()
  await create('A')
  await create('B')
  w.setAllowLibraryAccess(false)
  const capturedTarget = state().activeContextTarget
  expect(capturedTarget).toMatchObject({ scope: 'task_continue', threadId: 'A' })
  const source = await contextBridge.registerPaste('A 私有正文')
  await bridge.send('context:dropped', { capturedTarget, sources: [source] })
  expect(state().taskSources).toEqual([source])
  expect(state().taskAttachmentTaskId).toBe('A')
  expect(state().planningSources).toEqual([])
  expect(w.selectHomeTask('B')).toBe(true)
  expect(state().activeContextTarget).toMatchObject({ scope: 'task_continue', threadId: 'B' })
  expect(state().activeContextTarget.generation).toBeGreaterThan(capturedTarget.generation)
  expect(state().taskSources).toEqual([])
  await expect(contextBridge.readExcerpt(source.id)).rejects.toThrow()
  const late = await contextBridge.registerPaste('迟到的附件')
  await bridge.send('context:dropped', { capturedTarget, sources: [late] })
  await expect(contextBridge.readExcerpt(late.id)).rejects.toThrow()
  respond({ type: 'split_card', steps: steps.map((s) => ({ ...s, est_minutes: 3 })) })
  await w.split('B0')
  expect(state().draft?.source).toBe('B0')
  expect(JSON.stringify(body())).not.toMatch(/私有正文|迟到的附件/)
  w.cancel()
  w.selectHomeTask(null)
  await w.addContextPaste('切换前')
  const [before] = state().taskSources
  await w.change({ kind: 'focus', id: 'B', value: true })
  expect(state().activeContextTarget.threadId).toBe('B')
  await expect(contextBridge.readExcerpt(before.id)).rejects.toThrow()
})

it('B3 跳过最后一个轮廓项转收尾，失效的续推草案不会锁死首页', async () => {
  const { w, state, task, create, respond, db } = await setup()
  await create('t', true)
  await create('b')
  await w.complete('t0')
  await w.complete('t1')
  expect(w.selectHomeTask('t')).toBe(true)
  respond(
    answer({
      kind: 'update_outline',
      summary: '跳过后续',
      outline: task().outline!.map((o) => ({ ...o, status: 'skipped' })),
    }),
  )
  await w.sendTaskMessage('t', '跳过后续')
  expect(await w.confirmTaskContinueProposal(state().taskContinueDraft!)).toBe(true)
  expect(task().progress_state).toBe('completed')
  expect(state()).toMatchObject({ selectedTaskId: null, justFinishedTaskId: 't' })
  respond(answer(append))
  await w.sendTaskMessage('t', '再加一段')
  expect(state().taskContinueDraft).toBeTruthy()
  await db.write('change', { kind: 'delete_parent', parent: 'task', id: 't' })
  await w.configure({})
  expect(state()).toMatchObject({
    taskContinueTaskId: null,
    taskContinueDraft: null,
    justFinishedTaskId: null,
  })
  expect(w.selectHomeTask('b')).toBe(true)
})

it('F3 后台可见但未聚焦不请求，迟到回包和点击均复核聚焦状态', async () => {
  const { w, state, create, post, respond } = await setup()
  await create('a')
  await create('b')
  let focused = false
  vi.stubGlobal('document', { hidden: false, visibilityState: 'visible', hasFocus: () => focused })
  w.setHomeVisible(true)
  await w.tick()
  expect(post).not.toHaveBeenCalled()
  const wait = deferred<Response>()
  post.mockReturnValueOnce(wait.promise)
  focused = true
  w.setHomeVisible(true)
  await vi.waitFor(() => expect(post).toHaveBeenCalledOnce())
  focused = false
  wait.resolve(response(recommendation))
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(state().homeSuggestion).toBeNull()
  focused = true
  respond(recommendation)
  await w.change({ kind: 'task_title', id: 'a', title: '新主卡' })
  await vi.waitFor(() => expect(state().homeSuggestion).toBeTruthy())
  focused = false
  expect(w.acceptHomeSuggestion(state().homeSuggestion!)).toBe(false)
  expect(state().selectedTaskId).toBeNull()
  focused = true
  post.mockReturnValueOnce(new Promise(() => {}))
  await w.change({ kind: 'task_title', id: 'b', title: '新候选' })
  await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(3))
  w.setHomeVisible(false)
  expect(post.mock.calls[2][1].signal.aborted).toBe(true)
})

it.each(['today', 'start', 'later'] as const)(
  'F4 W1 确认 %s 时按新步骤归属锁定任务，放入规划箱不抢占',
  async (exit) => {
    const { w, state, create, respond } = await setup()
    await create('a')
    await w.change({ kind: 'focus', id: 'a', value: true })
    await w.complete('a0')
    w.openNewPlanning('single_task')
    respond(action)
    await w.begin('single_task', '一周学 IM')
    await w.confirm(state().draft!, exit)
    const added = state().data.tasks[1]
    expect(selectHomeCandidates(state().data, state().today, Date.now()).activeCandidates[0].task.id).toBe(
      'a',
    )
    expect(state().justFinishedTaskId).toBeNull()
    expect(state().selectedTaskId).toBe(exit === 'later' ? null : added.id)
    if (exit !== 'later') expect(state().activeContextTarget.threadId).toBe(added.id)
  },
)

it('三件待续重启有计时检查点，不轻梳理或切走；W2 面板不盲发，失败保留原步骤', async () => {
  const a = await setup()
  for (const id of ['a', 'b', 'c']) await a.create(id)
  await a.w.start('a0')
  a.w.dispose()
  const { w, state, post, respond, sendPill, sendCard } = await setup(a.storage)
  w.setHomeVisible(true)
  expect(state().waiting).toBe(true)
  expect(w.selectHomeTask('b')).toBe(false)
  expect(post).not.toHaveBeenCalled()
  w.setHomeVisible(false)
  await w.pause()
  await w.start('a0')
  expect(w.openSplit('a0')).toBe(true)
  w.chooseReason('自由说明')
  w.cancel()
  expect(post).not.toHaveBeenCalled()
  await sendPill({ id: 'a0', action: 'stuck' })
  await w.tick()
  const token = state().card!.token
  expect(post).not.toHaveBeenCalled()
  post.mockRejectedValueOnce(new Error('offline'))
  await sendCard({ token, action: 'ask', reason: '完全没有头绪' })
  await vi.waitFor(() => expect(state().card?.error).toBeTruthy())
  expect(state().data.micro_steps).toHaveLength(6)
  respond({ type: 'split_card', steps: steps.map((s) => ({ ...s, est_minutes: 3 })) })
  await sendCard({ token, action: 'ask' })
  await sendCard({ token, action: 'ask' })
  await vi.waitFor(() => expect(state().card?.draft).toBeTruthy())
  expect(post).toHaveBeenCalledTimes(2)
  await sendCard({ token, action: 'cancel' })
  await w.tick()
  expect(state().data.execution_preferences.resistance).toEqual({})
  expect(state().data.tasks[0].split_event_count).toBe(0)
})
