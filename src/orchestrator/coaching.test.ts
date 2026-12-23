import { expect, it } from 'vitest'
import { BrowserContextBridge } from '../adapters/contextBridge'
import { BrowserStorageAdapter, emptyData } from '../adapters/storageAdapter'
import { selectRelevantMemories } from '../domain/memorySelector'
import type { AiMemoryEntry } from '../domain/entities'
import {
  createHarnessScope,
  requestExpandStage,
  requestConsolidation,
  weeklyConsolidationDue,
} from '../workflows'
import { createHarnessHost } from './harnessHost'
import { exportData, parseBackup } from './dataPortability'

const signal = new AbortController().signal
const goal = {
  id: 'g',
  title: '目标',
  created_at: 0,
  background_summary: '',
  status: 'active' as const,
  horizon: '八周',
  feasibility_note: '够用',
}
const stage = {
  id: 's',
  goal_id: 'g',
  title: '阶段',
  sort_order: 0,
  status: 'active' as const,
  rhythm: '每晚',
  timeframe: '两周',
  milestone: '能复述',
}
const task = {
  id: 't',
  title: '任务甲',
  stage_id: 's',
  goal_id: 'g',
  is_today_focus: true,
  background_summary: '',
  status: 'active' as const,
}
const step = {
  id: 'm',
  title: '可执行',
  task_id: 't',
  est_minutes: 3,
  status: 'todo' as const,
  sort_order: 0,
  stuck_count: 0,
  is_deleted: false,
}
function storage() {
  let raw: string | null = null
  const store = {
    getItem: () => raw,
    setItem: (_: string, v: string) => {
      raw = v
    },
  }
  return { db: new BrowserStorageAdapter(store), store }
}
it('D2 工作区组合与省略参数查询：双绑定交集、目标、独立任务、失效不降级、公开可执行项', async () => {
  const d = emptyData()
  d.goals = [goal, { ...goal, id: 'gone', is_deleted: true }]
  d.stages = [stage, { ...stage, id: 'future', status: 'unexpanded' }]
  d.tasks = [
    task,
    { ...task, id: 't2', title: '任务乙' },
    { ...task, id: 'solo', goal_id: null, stage_id: null, title: '独立' },
    { ...task, id: 'gone', title: '已删除', is_deleted: true },
    { ...task, id: 'done', title: '已完成', status: 'completed' },
    { ...task, id: 'pending', title: '待拆', status: 'pending_split' },
    { ...task, id: 'future', stage_id: 'future', title: '前置不满足' },
    { ...task, id: 'empty', title: '无步骤' },
  ]
  d.micro_steps = d.tasks
    .slice(0, -1)
    .map((t) => ({ ...step, id: 'm' + t.id, task_id: t.id, title: t.title + '起步',
      status: t.status === 'completed' ? 'completed' : step.status }))
  d.micro_steps.push(
    { ...step, title: '删除步骤', is_deleted: true },
    { ...step, id: 'old', title: '完成步骤', status: 'completed' },
  )
  async function inspect(boundGoalId?: string, boundTaskId?: string, includeBoundDetail?: boolean) {
    const scope = createHarnessScope([], [], { boundGoalId, boundTaskId, workflow: 'W2' })
    const host = createHarnessHost(new BrowserContextBridge(), d, scope)
    return JSON.parse(
      await host.inspectWorkspace(
        { includeTodayLoad: true, includeActionCandidates: true, includeBoundDetail },
        signal,
      ),
    )
  }
  const titles = (result: { action_candidates: { title: string }[] }) =>
    result.action_candidates.map((t) => t.title)
  expect(titles(await inspect())).toEqual(['任务甲', '任务乙', '独立'])
  const both = await inspect('g', 't', true)
  expect(both.focus).toEqual(['任务甲'])
  expect(titles(both)).toEqual(['任务甲'])
  expect(both.task.steps).toHaveLength(1)
  expect(JSON.stringify(both)).not.toMatch(/任务乙|独立|删除步骤|完成步骤/)
  const single = await inspect(undefined, 'solo')
  expect(single.task).toBeUndefined()
  expect(single.focus).toEqual(['独立'])
  expect(titles(single)).toEqual(['独立'])
  const bound = await inspect('g', undefined, true)
  expect(bound.goal).toMatchObject({ horizon: '八周', feasibility_note: '够用' })
  expect(bound.goal.stages[0]).toMatchObject({ rhythm: '每晚', timeframe: '两周', milestone: '能复述' })
  expect(titles(bound)).toEqual(['任务甲', '任务乙'])
  expect(JSON.stringify(bound)).not.toContain('独立')
  for (const [g, t] of [
    ['g', 'solo'],
    ['gone', undefined],
    [undefined, 'gone'],
    ['missing', 't'],
    ['g', 'missing'],
  ]) {
    const invalid = await inspect(g, t, true)
    expect(invalid).toMatchObject({ action_candidates: [], focus: [] })
    expect(invalid.blocker_reason).toContain('不存在')
    expect(invalid.goal ?? invalid.task).toBeUndefined()
  }
  expect((await inspect('g', 'empty')).blocker_reason).toContain('没有可执行')
})
const day = 86400_000
function memory(id: string, topic = id): AiMemoryEntry {
  return {
    id,
    topic,
    difficulty: '卡住',
    effective_strategy: '先试',
    scope: 'goal',
    goal_id: 'g',
    cognitive_tag: null,
    source_split_group_id: null,
    updated_at: 1,
    created_at: 1,
    use_count: 1,
  }
}
it('M1 低频相关压过高频无关，自动注入与宿主查询都排除异目标、非法作用域及凭据', async () => {
  const d = emptyData()
  d.goals = [goal]
  const hit = memory('hit', '粤语站会')
  d.ai_memories = [
    ...['写作', '登山', '插画'].map((id) => ({ ...memory(id), use_count: 999 })),
    hit,
    { ...hit, id: 'private', goal_id: 'other', effective_strategy: '越界' },
    { ...hit, id: 'bad', scope: 'coping', effective_strategy: '畸形' },
    { ...hit, id: 'secret', effective_strategy: '密码：不可入库' },
  ]
  const req = requestExpandStage(
    { ...goal, title: '粤语站会练习' },
    stage,
    [stage],
    d.execution_preferences,
    d.ai_memories,
  )
  expect(req.prompt).toContain('粤语站会')
  expect(req.prompt).not.toMatch(/越界|畸形|不可入库|插画/)
  const host = createHarnessHost(
    new BrowserContextBridge(),
    d,
    createHarnessScope([], [], { boundGoalId: 'g' }),
  )
  const rows = await host.searchMemories({ query: '明天的粤语站会', scope: 'goal' }, signal)
  expect(rows[0]).toEqual(hit)
  expect(rows).toHaveLength(4)
  expect(selectRelevantMemories(d.ai_memories, {})).toEqual([])
})
it('不同拆细组同主题并存，手改和强化只影响对应记录', async () => {
  const { db } = storage()
  const entry = {
    ...memory('long', '话题'),
    scope: 'coping' as const,
    goal_id: null,
    source_split_group_id: 'a',
  }
  await db.write('upsert_ai_memory', entry)
  await db.write('upsert_ai_memory', { ...entry, id: 'other', source_split_group_id: 'b' })
  await db.write('upsert_ai_memory', { ...entry, updated_at: 10, effective_strategy: '手改' })
  await db.write('boost_ai_memory_by_split_group', { split_group_id: 'a', at: 11 })
  expect((await db.load()).ai_memories).toMatchObject([
    { id: 'long', use_count: 2, effective_strategy: '手改' },
    { id: 'other', use_count: 1, effective_strategy: '先试' },
  ])
})
it('周整理只纳入未删活跃目标，备份仍保留原记录', () => {
  const d = emptyData()
  const now = 20 * day
  d.goals = [
    goal,
    { ...goal, id: 'second' },
    { ...goal, id: 'gone', is_deleted: true },
    { ...goal, id: 'paused', status: 'paused' },
  ]
  d.ai_memories = d.goals.slice(2).map((g) => ({ ...memory(g.id), goal_id: g.id }))
  expect(weeklyConsolidationDue(d, now)).toBe(false)
  d.ai_memories.push(...d.goals.slice(0, 2).map((g) => ({ ...memory(g.id), goal_id: g.id })))
  expect(weeklyConsolidationDue(d, now)).toBe(true)
  expect(
    JSON.parse(requestConsolidation(d).context).ai_memories.map((m: AiMemoryEntry) => m.id),
  ).toEqual(['g', 'second'])
  const raw = exportData(d)
  expect(parseBackup(raw).ai_memories).toHaveLength(4)
})
