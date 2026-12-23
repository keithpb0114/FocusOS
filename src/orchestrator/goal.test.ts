import { expect, it, vi } from 'vitest'
import { progress, reasons, useWorkspace } from './useFocusStore'
import { bridge } from './windowSync'
import { exportData, parseBackup } from './dataPortability'

it('两次确认、局部展开、偏好统计与删除正在计时的子树，导入后账本不变', async () => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  })
  let mono = 0
  vi.spyOn(bridge, 'getMonotonicMs').mockImplementation(async () => mono)
  const steps = [
    { title: '打开资料', est_minutes: 3 },
    { title: '写下标题', est_minutes: 5 },
  ]
  const action = { type: 'action_card', title: '修订', steps }
  const memory_note = { scope: 'goal', topic: '初稿', difficulty: '怕写坏', effective_strategy: '先贴材料' }
  const detail = { type: 'goal_detail_card', memory_note, tasks: [{ title: '初稿', steps }, { title: '修订' }] }
  const frames = [
    {
      type: 'coach_turn',
      reply: '论文要在哪个场合用？',
      analysis: { essence: '完成论文', filled_slots: { current_level: '已选题' } },
      widgets: [{ kind: 'chip_matrix', title: '场景', groups: [
        { id: 'domain_scene', label: '用途', options: ['毕业答辩', '投稿'] },
      ] }],
    },
    {
      type: 'skeleton_card',
      title: '论文',
      background_summary: '目标背景',
      stages: [{ title: '材料' }, { title: '写作' }],
      recommended_stage_index: 0,
    },
    detail,
    detail,
    detail,
    action,
    { type: 'split_card', steps, memory_note: { ...memory_note, topic: '拆细写作' } },
    { type: 'split_card', steps },
  ]
  const post = vi.fn(async () =>
    Response.json({ choices: [{ message: { content: JSON.stringify(frames.shift()) } }] }),
  )
  vi.stubGlobal('fetch', post)
  try {
    const state = useWorkspace.getState,
      w = state(),
      data = () => state().data
    await w.init()
    await w.saveKey('test')
    await w.consent(true)
    await w.savePreferences({ step_mode: 'ultra_light', habits: ['复制标题'] })
    await w.begin('long_term_goal', '论文')
    expect(state().flow?.pace).toBe('ultra_light')
    expect(state().flow?.protocol).toBe('v2')
    expect(state().frame?.type).toBe('coach_turn')
    expect(data().goals).toHaveLength(0)
    await w.submitWidgetResponse('八周后答辩，每周六小时，提交完整初稿', {
      domain_scene: '毕业答辩', weekly_budget: '六小时', horizon: '八周', success_bar: '完整初稿',
    })
    expect(Object.keys(state().flow!.knownSlots)).toHaveLength(5)
    const skeleton = state().frame!
    if (skeleton.type !== 'skeleton_card') throw Error('缺少骨架')
    await w.refine({ ...skeleton, title: '新标题', recommended_stage_index: 1 })
    expect(data().goals).toHaveLength(0)
    const draft = state().draft!
    await Promise.all([w.confirm(draft, 'today'), w.confirm(draft, 'today')])
    expect(draft.committed).toBe(true)
    expect(data().goals.map((g) => g.title)).toEqual(['新标题'])
    const goal = data().goals[0],
      [other, main] = data().stages
    expect(draft.committedGoalId).toBe(goal.id)
    expect(data().ai_memories).toMatchObject([{ goal_id: goal.id, use_count: 1 }])
    expect([other.status, main.status]).toEqual(['unexpanded', 'active'])
    expect(data().tasks.map((t) => t.is_today_focus)).toEqual([true, false])
    await w.expand(goal.id, other.id)
    expect(data().tasks.length).toBe(2)
    const expansion = state().draft!
    const target = state().target
    post.mockRejectedValueOnce(new Error('离线'))
    await w.refineDraft(expansion.card, '先换一步')
    expect(state().draft?.id).toBe(expansion.id)
    expect(state().draft?.card).toEqual(expansion.card)
    expect(state().previousFlow).toBeNull()
    expect(state().target).toBe(target)
    await w.refineDraft(expansion.card, '先换一步')
    expect(state().flow).toBeNull()
    expect(state().target).toEqual({ goal_id: goal.id, stage_id: other.id })
    expect(state().draft?.id).not.toBe(expansion.id)
    await w.confirm(state().draft!, 'later')
    expect(data().ai_memories).toMatchObject([{ goal_id: goal.id, use_count: 2 }])
    expect(data().tasks.length).toBe(4)
    const pending = data().tasks[1]
    await w.expand(goal.id, main.id, pending.id)
    expect(data().tasks[1].status).toBe('pending_split')
    await w.confirm(state().draft!, 'start')
    expect(data().tasks[1].status).toBe('active')
    await w.split(data().active_timer_state!.micro_step_id)
    await w.confirm(state().draft!)
    const first = data().active_timer_state!.micro_step_id
    const group = data().micro_steps.find((s) => s.id === first)!.split_group_id
    expect(data().ai_memories.find((m) => m.source_split_group_id === group))
      .toMatchObject({ goal_id: goal.id, scope: 'goal' })
    expect(w.openSplit(first)).toBe(true)
    w.chooseReason(reasons[0])
    await w.split(first, reasons[0] + ' 仅供本次')
    expect(data().execution_preferences.resistance).toEqual({})
    w.cancel()
    await w.configure({ guard_enabled_default: true })
    for (const [parent, id] of [
      ['task', pending.id],
      ['stage', main.id],
      ['goal', goal.id],
    ] as const) {
      const before = progress(state()).duration()
      mono += 12000
      await w.change({ kind: 'delete_parent', parent, id })
      expect(state().guardState).toBe('off')
      expect(data().active_timer_state).toBeNull()
      expect(progress(state()).duration()).toBe(before + 12)
      const next = data().micro_steps.find((s) => !s.is_deleted)
      if (next) await w.start(next.id)
    }
    const backup = parseBackup(exportData(data()))
    expect(backup.micro_steps.every((s) => s.is_deleted)).toBe(true)
    expect(backup.step_sessions.reduce((n, s) => n + s.duration_sec, 0)).toBe(36)
    expect(backup.execution_preferences).toEqual(data().execution_preferences)
    await w.clearPreferences()
    expect(data().execution_preferences).toEqual({ step_mode: 'standard', resistance: {}, habits: ['复制标题'] })
  } finally {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  }
})
