import { afterEach, expect, it, vi } from 'vitest'
import type { HandoffProposal } from '../domain/widgets'
import { exportData } from './dataPortability'
import type { Skeleton } from '../workflows'

const step = (title: string) => ({ title, est_minutes: 3 })
const steps = [step('打开文档'), step('写下标题')]
const action = { type: 'action_card', title: '写报告', steps }
const coach = { type: 'coach_turn', reply: '这周有多久？' }
const react_step = { observation: '计时记录', thought: '降低阻力', action_label: '先试一句' }
const proposal: HandoffProposal = {
  target_mode: 'single_task',
  title: '报告',
  summary: '摘要',
  reason: '写作',
  carried_context: '准备报告',
}
const reply = { type: 'thought_reply', reply: '看看题目', react_step, handoff_proposal: proposal }
const skeleton: Skeleton = {
  type: 'skeleton_card',
  title: '报告',
  background_summary: '研究',
  recommended_stage_index: 0,
  weekly_budget_min: 100,
  stages: [{ title: '起步' }, { title: '后续' }],
}
const detail = { type: 'goal_detail_card', tasks: [{ title: '第一项', steps }, { title: '第二项' }] }
const revise = { type: 'replan_task_card', steps: [step('列举例子'), step('查阅目录')] }
const route = { type: 'replan_skeleton_card', weekly_budget_min: 90, stages: [{ title: '新阶段' }] }
const response = (frame: unknown) =>
  Response.json({ choices: [{ message: { content: JSON.stringify(frame) } }] })
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
async function setup() {
  vi.resetModules()
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  })
  const post = vi.fn()
  vi.stubGlobal('fetch', post)
  const { useWorkspace, contextBridge } = await import('./useFocusStore')
  const { bridge, sendPill, resizePill } = await import('./windowSync')
  let mono = 0
  vi.spyOn(bridge, 'getMonotonicMs').mockImplementation(async () => mono)
  const state = useWorkspace.getState,
    w = state()
  await w.init()
  await w.closeTour()
  await w.saveKey('test-only')
  await w.consent(true)
  const respond = (frame: unknown) => post.mockResolvedValueOnce(response(frame))
  const body = (i = -1) => JSON.parse(post.mock.calls.at(i)![1].body)
  const context = () => JSON.parse(body().messages[1].content)
  function slow() {
    let signal: AbortSignal
    post.mockImplementationOnce((_, init) => {
      signal = init.signal
      return new Promise(() => {})
    })
    return { ready: () => vi.waitFor(() => expect(signal).toBeDefined()), aborted: () => signal.aborted }
  }
  async function goal(exit: 'today' | 'later' = 'today') {
    respond(coach)
    await w.begin('long_term_goal', '写报告')
    respond(skeleton)
    await w.answer('时间明确', true)
    respond(detail)
    await w.refine(skeleton)
    await w.confirm(state().draft!, exit)
    const data = state().data
    return {
      taskId: data.tasks[0].id,
      goalId: data.goals[0].id,
      first: data.micro_steps[0].id,
      second: data.micro_steps[1].id,
    }
  }
  return {
    w,
    state,
    post,
    respond,
    context,
    body,
    contextBridge,
    bridge,
    sendPill,
    resizePill,
    goal,
    slow,
    advance: (n: number) => {
      mono += n * 1000
    },
  }
}
it('W1 直注档案、短文，必查长文经受控工具取得，活动与脚印分离，撤销释放临时引用', async () => {
  const { w, state, post, contextBridge, body, respond } = await setup()
  await w.saveUserProfile({ role_stage: '学生', completed_at: 1 })
  w.openNewPlanning()
  await w.addContextPaste('明天交稿', '提醒')
  await w.addContextPaste('重要正文' + '行'.repeat(3000), '长文')
  const [short, long] = state().planningSources
  post.mockResolvedValueOnce(
    Response.json({
      choices: [
        {
          message: {
            reasoning_content: '仅同轮',
            content: null,
            tool_calls: [
              {
                id: 'r',
                type: 'function',
                function: {
                  name: 'read_attached_excerpt',
                  arguments: JSON.stringify({ source_id: long.id }),
                },
              },
            ],
          },
        },
      ],
    }),
  )
  respond({ ...action, react_step })
  await w.begin('single_task', '报告')
  expect(post).toHaveBeenCalledTimes(2)
  const initial = JSON.stringify(body(0).messages)
  expect(initial).toContain('学生')
  expect(initial).toContain('明天交稿')
  expect(initial).not.toContain('重要正文')
  expect(body().messages.at(-1).content).toContain('重要正文')
  expect(state().traceSteps).toMatchObject([{ kind: 'reading_file', status: 'ok' }])
  expect(state().activity).toBeNull()
  expect(state().frame).toMatchObject({ react_step })
  expect(JSON.stringify(state().flow)).not.toMatch(/重要正文|仅同轮/)
  w.cancel()
  await expect(contextBridge.readExcerpt(short.id)).rejects.toThrow()
})
it('必查材料全文脱敏后从偏移 1 读取，成品仍被拦截并提示缺失正文', async () => {
  const { w, state, post, respond } = await setup()
  await w.addContextPaste('password=hidden', '脱敏材料')
  const [source] = state().planningSources
  const tool = {
    id: 'offset',
    type: 'function',
    function: {
      name: 'read_attached_excerpt',
      arguments: JSON.stringify({ source_id: source.id, start_offset: 1 }),
    },
  }
  post.mockResolvedValueOnce(Response.json({
    choices: [{ message: { content: null, reasoning_content: '查阅', tool_calls: [tool] } }],
  }))
  respond(action)
  respond(action)
  await w.begin('single_task', '写报告')
  expect(state().draft).toBeNull()
  expect(state().traceSteps).toMatchObject([{ status: 'empty' }])
  expect(state().evidenceWarning).toContain('脱敏材料')
})
it.each(['navigate', 'openPlanner', 'expand'] as const)('首页未提交材料不随 %s 进入无关阶段', async (via) => {
  const { w, state, goal, contextBridge, respond, body } = await setup()
  const { goalId } = await goal('later')
  const stage = state().data.stages.find((s) => s.status === 'unexpanded')!
  w.navigate('今日焦点')
  w.setAllowLibraryAccess(false)
  expect(state().composeOpen).toBe(false)
  await w.addContextPaste('仅供首页的私有材料')
  const [source] = state().taskSources
  expect(state().planningSources).toEqual([])
  if (via === 'navigate') w.navigate('目标清单')
  if (via === 'openPlanner') w.openPlanner('goals')
  if (via !== 'expand') expect(state().planningSources).toEqual([])
  respond(detail)
  await w.expand(goalId, stage.id)
  expect(state().draft?.target?.goal_id).toBe(goalId)
  expect(JSON.stringify(body())).not.toContain('仅供首页的私有材料')
  expect(state().planningSources).toEqual([])
  await expect(contextBridge.readExcerpt(source.id)).rejects.toThrow()
})
it('新重评不继承首页材料，进入重评后显式挂载的材料跨导航保留', async () => {
  const { w, state, goal, contextBridge } = await setup()
  const { goalId, taskId } = await goal('later')
  for (const open of [() => w.openReplanGoal(goalId), () => w.openReplanTask(taskId)]) {
    w.navigate('今日焦点')
    await w.addContextPaste('旧材料')
    const [old] = state().taskSources
    expect(open()).toBe(true)
    expect(state().taskSources).toEqual([])
    expect(state().planningSources).toEqual([])
    await expect(contextBridge.readExcerpt(old.id)).rejects.toThrow()
    await w.addContextPaste('重评材料')
    w.openPlanner('goals')
    expect(state().planningSources).toHaveLength(1)
    w.cancel()
  }
})
it('原生拖放校验代际，资料库开关关闭仍可显式挂载；删除先中止在途请求', async () => {
  const { w, state, bridge, contextBridge, slow, respond, body } = await setup()
  w.openNewPlanning()
  const target = state().activeContextTarget
  const stale = await contextBridge.registerPaste('过期资料')
  w.cancel()
  w.openNewPlanning()
  expect(state().activeContextTarget.generation).toBeGreaterThan(target.generation)
  await bridge.send('context:dropped', { capturedTarget: target, sources: [stale] })
  await expect(contextBridge.readExcerpt(stale.id)).rejects.toThrow()
  await bridge.send('context:drag_hover', true)
  expect(state().dragHover).toBe(true)
  const valid = await contextBridge.registerPaste('可用资料')
  await bridge.send('context:dropped', { capturedTarget: state().activeContextTarget, sources: [valid] })
  expect(state().planningSources).toHaveLength(1)
  await w.saveToLibrary(valid.id, '主题')
  expect(state().data.material_library[0]).toMatchObject({ kind: 'note', user_note: '主题' })
  w.cancel()
  w.openPlanner('library')
  await w.addLibraryNote('别的资料', '无关')
  w.setAllowLibraryAccess(false)
  w.openNewPlanning()
  expect(w.attachLibraryMaterial(valid.id)).toBe(true)
  respond(action)
  await w.begin('single_task', '写作')
  expect(JSON.stringify(body())).toContain('可用资料')
  expect(JSON.stringify(body().messages[1])).not.toContain('无关')
  const pending = slow()
  const running = w.refineDraft(state().draft!.card, '修改')
  await pending.ready()
  await w.deleteLibraryMaterial(valid.id)
  expect(pending.aborted()).toBe(true)
  await running
  expect(state().planningSources).toEqual([])
  expect(state().data.material_library.map((m) => m.name)).toEqual(['别的资料'])
})
it('空聊天室首发原子迁移，失败归还；多线程隔离，交接失败/取消释放借用，成功共享到最后一处', async () => {
  const { w, state, contextBridge, post, respond, slow, body } = await setup()
  w.openPlanner('chat')
  await w.addContextPaste('第一份')
  const item = state().draftThoughtSources[0]
  post.mockRejectedValueOnce(new Error('offline'))
  expect(await w.sendThoughtMessage('首句')).toBe(false)
  expect(state().draftThoughtSources).toEqual([item])
  respond(reply)
  await w.sendThoughtMessage('重试')
  const id = state().activeThreadId!
  expect(state().draftThoughtSources).toEqual([])
  expect(state().thoughtSourcesByThread[id]).toEqual([item])
  expect(state().data.thought_threads[0].messages.at(-1)?.react_step).toEqual(react_step)
  w.newThoughtThread()
  await w.addContextPaste('第二份')
  respond(reply)
  await w.sendThoughtMessage('新话题')
  expect(JSON.stringify(body())).not.toContain('第一份')
  w.selectThoughtThread(id)
  post.mockRejectedValueOnce(new Error('offline'))
  expect(await w.acceptHandoff(id, proposal)).toBe(false)
  expect(state().planningSources).toEqual([])
  const p = slow()
  const handoff = w.acceptHandoff(id, proposal)
  await p.ready()
  expect(JSON.stringify(body())).toContain('第一份')
  expect(JSON.stringify(body())).not.toContain('第二份')
  w.cancel()
  expect(p.aborted()).toBe(true)
  expect(state().planningSources).toEqual([])
  expect(await handoff).toBe(false)
  expect(await contextBridge.readExcerpt(item.id)).toMatchObject({ text: '第一份' })
  respond(action)
  expect(await w.acceptHandoff(id, proposal)).toBe(true)
  expect(state().planningSources).toEqual([item])
  await w.deleteThoughtThread(id)
  expect((await contextBridge.readExcerpt(item.id)).text).toBe('第一份')
  w.cancel()
  await expect(contextBridge.readExcerpt(item.id)).rejects.toThrow()
})
it('纠偏回退、慢请求取消和连续微调上限，提交时禁止回退', async () => {
  const { w, state, slow, respond } = await setup()
  w.openNewPlanning()
  await w.addContextPaste('保留材料')
  const belief = { key: 'horizon', label: '日期', value: '八周' }
  respond({ ...coach, beliefs: [belief] })
  await w.begin('single_task', '写稿')
  respond({ ...action, beliefs: [belief] })
  await w.answer('行')
  w.removeBelief('horizon')
  w.stepBackPlanning()
  expect(state().flow?.knownSlots.horizon).toBeUndefined()
  expect(state().flow?.beliefs).toEqual([])
  expect(state().planningSources).toHaveLength(1)
  const pending = slow()
  const loading = w.answer('继续')
  await pending.ready()
  expect(state().activity?.kind).toBe('thinking')
  const count = state().flow!.checkpoints.length
  w.stepBackPlanning()
  await loading
  expect(pending.aborted()).toBe(true)
  expect(state().flow!.checkpoints).toHaveLength(count)
  respond(action)
  await w.answer('继续')
  for (let i = 0; i < 12; i++) {
    respond({ ...action, title: '新' + i })
    await w.refineDraft(state().draft!.card, '改' + i)
  }
  const stack = state().flow!.checkpoints
  expect(stack).toHaveLength(10)
  expect(stack.every((p) => !p.flow || !('checkpoints' in p.flow))).toBe(true)
  w.stepBackPlanning()
  expect(state().draft?.card).toMatchObject({ title: '新10' })
  expect(state().previousDraft).toBeNull()
  expect(state().previousFlow).toBeNull()
  const draft = state().draft!
  const saving = w.confirm(draft, 'later')
  w.stepBackPlanning()
  expect(state().draft).toBe(draft)
  await saving
  expect(state().data.tasks[0].title).toBe('新10')
})
it('AC-09 重评互斥与同源 W2 原子切换，旧快照不覆盖进展，调整与保持不动历史', async () => {
  const { w, state, goal, respond, post, context, slow, advance } = await setup()
  const { taskId, first, second } = await goal()
  await w.start(first)
  expect(w.openReplanTask(taskId)).toBe(false)
  advance(70)
  await w.complete(first)
  const ledger = state().data.step_sessions
  const pending = slow()
  const split = w.split(second, '缺材料')
  await pending.ready()
  expect(context()).toMatchObject({ step: '写下标题', reason: '缺材料' })
  expect(w.openReplanTask(taskId)).toBe(true)
  expect(pending.aborted()).toBe(true)
  await split
  expect(state().data.goals[0].split_event_count).toBe(0) // F1-B 取消 W2 不计数
  expect(state().source).toBe('')
  const calls = post.mock.calls.length
  await w.split(second)
  expect(post).toHaveBeenCalledTimes(calls)
  respond(revise)
  await w.submitReplan('已写摘要')
  expect(context()).toMatchObject({
    task: '第一项',
    effective_total_sec: 70,
    health: { deltaSplits: 0 },
    completed_steps: [{ title: '打开文档' }],
    remaining_steps: [{ title: '写下标题' }],
    update: '已写摘要',
  })
  const draft = state().replanTaskDraft!
  await w.change({ kind: 'step_title', id: second, title: '手改步骤' })
  await w.confirmReplanTaskDraft(draft)
  expect(state().error).toContain('重新评估')
  expect(state().data.micro_steps.find((s) => s.id === second)?.title).toBe('手改步骤')
  respond(revise)
  await w.submitReplan()
  const next = state().replanTaskDraft!
  await Promise.all([w.confirmReplanTaskDraft(next), w.confirmReplanTaskDraft(next)])
  expect(state().data.tasks[0].replan_count).toBe(1)
  expect(state().data.micro_steps.find((s) => s.id === first)).toMatchObject({
    status: 'completed',
    is_deleted: false,
  })
  expect(state().data.micro_steps.find((s) => s.id === second)?.is_deleted).toBe(true)
  expect(state().data.step_sessions).toEqual(ledger)
  const steps = state().data.micro_steps
  respond({ type: 'replan_task_card', recommendation: 'keep_current', keep_reason: '可以继续' })
  await w.replanTask(taskId)
  await w.confirmKeepCurrentPlan(state().replanTaskDraft!)
  expect(state().data.tasks[0].replan_count).toBe(1)
  expect(state().data.micro_steps).toEqual(steps)
  const waiting = slow()
  const inFlight = w.replanTask(taskId)
  await waiting.ready()
  await w.change({ kind: 'delete_parent', parent: 'task', id: taskId })
  await inFlight
  expect(waiting.aborted()).toBe(true)
  expect(state().replanTaskId).toBeNull()
  expect(state().data.step_sessions).toEqual(ledger)
})
it('F1-A 无计时完成按 (起点, 复核时刻] 计入，首包与绑定目标工具共用时间窗', async () => {
  const { goal, state, contextBridge } = await setup()
  const { goalId } = await goal()
  const { requestReplanGoal } = await import('../workflows/w2Machine')
  const { harnessOptions } = await import('./harnessHost')
  const d = structuredClone(state().data)
  const g = d.goals[0]
  g.replan_baseline_at = 100
  g.split_event_count = 4
  g.replan_baseline_splits = 2
  const s = d.micro_steps[0]
  s.status = 'completed'
  s.title = '查看 C:\\private\\doc.txt'
  for (const at of [99, 100, 101, 200, 201]) {
    s.completed_at = at
    const first = JSON.parse(requestReplanGoal(d, g, '', 200).context)
    const opts = await harnessOptions(
      contextBridge,
      d,
      [],
      false,
      { boundGoalId: goalId, reviewedAt: 200 },
      { key: 'test' },
    )
    const workspace = JSON.parse(
      await opts.host!.inspectWorkspace(
        { boundGoalId: goalId, includeTodayLoad: false },
        new AbortController().signal,
      ),
    )
    const included = at > 100 && at <= 200
    const expected = {
      epochCompletedStepCount: Number(included),
      epochEffectiveSec: 0,
      epochSplitCount: 2,
      recentCompletedSteps: included ? [{ title: '查看 [本机路径]', completed_at: at }] : [],
    }
    expect(first).toMatchObject({ ...expected, completed_step_count: 1 })
    expect(workspace.goal).toMatchObject(expected)
  }
})

it('目标预算贯通、保持不换阶段，重评期间进展安全回滚，调整只换未展开阶段', async () => {
  const { w, state, goal, respond, context } = await setup()
  const { goalId, first } = await goal()
  const original = state().data.stages
  expect(state().data.goals[0].weekly_budget_min).toBe(100)
  respond(route)
  await w.replanGoal(goalId, '增加时间')
  expect(context()).toMatchObject({
    weekly_budget_min: 100,
    health: { recent7dEffectiveMin: 0 },
    stages: [{ replaceable: false }, { replaceable: true }],
  })
  await w.confirmKeepCurrentPlan(state().replanDraft!, 80)
  expect(state().data.goals[0]).toMatchObject({ weekly_budget_min: 80, replan_count: 0 })
  expect(state().data.stages).toEqual(original)
  respond(route)
  await w.replanGoal(goalId)
  await w.complete(first)
  await w.confirmReplanDraft(state().replanDraft!)
  expect(state().error).toContain('重新评估')
  expect(state().data.stages).toEqual(original)
  respond(route)
  await w.submitReplan()
  await w.confirmReplanDraft(state().replanDraft!)
  const d = state().data
  expect(d.goals[0]).toMatchObject({ weekly_budget_min: 90, replan_count: 1 })
  expect(d.stages.filter((s) => !s.is_deleted).map((s) => s.title)).toEqual(['起步', '新阶段'])
  expect(d.stages[0]).toEqual(original[0])
})
it('健康提醒只在断点出现，忽略和转聊天不联网，清空重置', async () => {
  const { w, state, post, goal, advance } = await setup()
  const { first } = await goal()
  await w.start(first)
  advance(1600)
  await w.pause()
  expect(state().healthSignals[0].kind).toBe('task_overrun')
  await w.start(first)
  expect(state().healthSignals).toEqual([])
  await w.pause()
  const before = post.mock.calls.length
  w.openHealthThought(state().healthSignals[0])
  expect(state().plannerTab).toBe('chat')
  expect(state().thoughtDraft).toContain('第一项')
  expect(state().healthSignals).toEqual([])
  expect(post).toHaveBeenCalledTimes(before)
  await w.clear()
  expect(state().dismissedHealthKeys).toEqual([])
})
it('微条完成至下一步及全部完成无空状态/闪隐，托盘独立，过期意图无效', async () => {
  const { w, state, goal, bridge, sendPill, resizePill } = await setup()
  const { first, second } = await goal()
  await w.start(first)
  const send = vi.spyOn(bridge, 'send'),
    tray = vi.spyOn(bridge, 'tray')
  const hide = vi.spyOn(bridge, 'hideFocusPill'),
    show = vi.spyOn(bridge, 'showFocusPill')
  await sendPill({ id: first, action: 'complete' })
  await w.tick()
  const data = state().data
  expect(data.tasks[0]).toMatchObject({
    last_progress_at: data.micro_steps.find((s) => s.id === first)!.completed_at,
    last_progress_splits: 0,
    last_progress_effective_sec: 0,
  })
  expect(state().pill).toMatchObject({
    mode: 'next_prompt',
    id: second,
    completed_title: '打开文档',
    est_minutes: 3,
  })
  expect(tray).toHaveBeenLastCalledWith(false)
  await sendPill({ id: first, action: 'start_next' })
  await w.tick()
  expect(state().data.active_timer_state).toBeNull()
  await sendPill({ id: second, action: 'start_next' })
  await w.tick()
  expect(state().pill).toMatchObject({ mode: 'running', id: second })
  expect(tray).toHaveBeenLastCalledWith(true)
  await sendPill({ id: second, action: 'complete' })
  await w.tick()
  expect(state().pill?.mode).toBe('all_done')
  expect(tray).toHaveBeenLastCalledWith(false)
  expect(send).not.toHaveBeenCalledWith('pill:state', null)
  expect(hide).not.toHaveBeenCalled()
  expect(show).not.toHaveBeenCalled()
  const resize = vi.spyOn(bridge, 'resizePill')
  await resizePill(120)
  expect(resize).toHaveBeenCalledWith(120)
  await sendPill({ id: second, action: 'dismiss_next' })
  await w.tick()
  expect(hide).toHaveBeenCalledOnce()
  expect(state().pill).toBeNull()
})
it('导入中止材料请求并释放全部临时引用', async () => {
  const { w, state, slow, contextBridge } = await setup()
  w.openNewPlanning()
  await w.addContextPaste('引用')
  const id = state().planningSources[0].id
  const pending = slow()
  const call = w.begin('single_task', '写作')
  await pending.ready()
  await w.restore(exportData(state().data))
  await call
  expect(pending.aborted()).toBe(true)
  expect(state().planningSources).toEqual([])
  await expect(contextBridge.readExcerpt(id)).rejects.toThrow()
})
