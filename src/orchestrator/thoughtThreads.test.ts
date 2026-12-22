import { invoke } from '@tauri-apps/api/core'
import { expect, it, vi } from 'vitest'
import { BrowserStorageAdapter, emptyData, SqliteStorageAdapter } from '../adapters/storageAdapter'
import type { ThoughtThread } from '../domain/entities'
import { hasSensitiveCredential } from '../domain/memoryPrivacy'
import { confirmDraft } from './confirmGateways'
import { exportData, parseBackup } from './dataPortability'
import { TimerService } from './timerService'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

function browser(value: string | null = null) {
  return new BrowserStorageAdapter({ getItem: () => value, setItem: (_, next) => { value = next } })
}
function thread(n: number): ThoughtThread {
  return {
    id: String(n), title: '入职', updated_at: n, created_at: 0,
    messages: [{
      id: 'a', role: 'assistant', content: '从哪里开始？', created_at: 0,
      widgets: [{ kind: 'chip_matrix', title: '场景', groups: [{ id: 'scene', label: '场景', options: ['站会', '面试'] }] }],
      handoff_proposal: {
        target_mode: 'long_term_goal', title: '粤语', summary: '上岗', reason: '持续练习', carried_context: '八周',
      },
    }],
  }
}

it('新积木和建议依据可往返，所有嵌套文本均执行凭据拦截',()=>{
  const t=thread(100)
  const m=t.messages[0]
  m.react_step={observation:'材料',thought:'建议依据',action_label:'先想想'}
  m.widgets=[{kind:'thought_map',title:'想法',center:'工作',branches:[{kind:'core',label:'交稿'},{kind:'defer',label:'明天'}]}]
  t.messages.push({...m,id:'b',widgets:[{kind:'resistance_meter',title:'阻力',level:6,blocker_name:'写作',reframe:'先试试',
    tiny_options:[{title:'打开文档',est_minutes:2},{title:'写一句',est_minutes:1}]}]})
  const data={...emptyData(),thought_threads:[t]}
  expect(parseBackup(exportData(data)).thought_threads).toEqual([{ ...t, stance: null, stance_revision: 0 }])
  for(const target of [m.react_step,m.widgets[0],t.messages[1].widgets![0]]){
    const key='thought' in target?'thought':'title'
    Object.assign(target,{[key]:'sk-unsafe'})
    expect(()=>parseBackup(JSON.stringify(data))).toThrow(/敏感/)
    expect(parseBackup(exportData(data)).thought_threads).toEqual([])
    Object.assign(target,{[key]:'安全内容'})
  }
})

it('线程意愿备份往返、用户主动清除保留版本；非法结构及嵌套凭据不导入', async () => {
  const db = browser()
  const stance = { mode: 'listen' as const, note: '先听', source: 'model' as const, revision: 0, updated_at: 9 }
  const t = { ...thread(1), stance, stance_revision: 0 }
  await db.write('upsert_thought_thread', t)
  const raw = exportData(await db.load())
  expect(parseBackup(raw).thought_threads).toEqual([t])
  for (const invalid of [{ mode: 'other' }, { revision: 3 }, { note: '字'.repeat(81) }, { note: '密码：不可入库' }]) {
    const value = JSON.parse(raw)
    Object.assign(value.thought_threads[0].stance, invalid)
    expect(() => parseBackup(JSON.stringify(value))).toThrow()
    expect((await browser(JSON.stringify(value)).load()).thought_threads[0]).toMatchObject({ stance: null, stance_revision: 0 })
  }
  await db.write('upsert_thought_thread', { ...t, stance: null, stance_revision: 1 })
  expect(parseBackup(exportData(await db.load())).thought_threads?.[0]).toMatchObject({ stance: null, stance_revision: 1 })
})

it('两端写入与备份均检查嵌套凭据，SQLite 下发三条 db_change', async () => {
  vi.mocked(invoke).mockClear()
  const db = browser()
  const sql = new SqliteStorageAdapter()
  const a = thread(1), b = thread(2)
  const w = a.messages[0].widgets![0]
  if (w.kind === 'chip_matrix') w.groups[0].options[1] = 'sk-sensitive'
  b.messages[0].handoff_proposal!.carried_context = '密码：sensitive'
  expect(hasSensitiveCredential([{ nested: { password: 'test' } }])).toBe(true)
  expect(hasSensitiveCredential([null, { nested: ['ｓｋ－ｔｅｓｔ'] }])).toBe(true)
  const data = { ...emptyData(), thought_threads: [a, b, thread(3)] }
  const backup = parseBackup(exportData(data))
  expect(backup.thought_threads).toEqual([{ ...thread(3), stance: null, stance_revision: 0 }])
  expect(() => parseBackup(JSON.stringify(data))).toThrow(/敏感凭据/)
  const legacy = { ...thread(4), messages: [{ ...thread(4).messages[0], extra: { password: 'unsafe' } }] }
  expect(() => parseBackup(JSON.stringify({ ...data, thought_threads: [legacy] }))).toThrow(/敏感凭据/)
  for (const adapter of [db, sql]) {
    for (const t of [a, b]) await expect(adapter.write('upsert_thought_thread', t)).rejects.toThrow(/敏感凭据/)
    await expect(adapter.write('import_data', { ...backup, thought_threads: [a] })).rejects.toThrow(/敏感凭据/)
  }
  expect(invoke).not.toHaveBeenCalled()
  await sql.write('upsert_thought_thread', thread(3))
  await sql.write('delete_thought_thread', { id: '3' })
  await sql.write('clear_thought_threads')
  expect(vi.mocked(invoke).mock.calls).toEqual([
    ['db_change', { payload: { kind: 'upsert_thought_thread', payload: thread(3) } }],
    ['db_change', { payload: { kind: 'delete_thought_thread', payload: { id: '3' } } }],
    ['db_change', { payload: { kind: 'clear_thought_threads', payload: undefined } }],
  ])
})

it('Browser 旧数据补空，按更新时间淘汰并保留最近40条；清空互不影响，导入失败不发布', async () => {
  const old = JSON.stringify({ ...emptyData(), thought_threads: undefined })
  const db = browser(old)
  expect((await db.load()).thought_threads).toEqual([])
  expect(parseBackup(old).thought_threads).toEqual([])
  await db.write('upsert_ai_memory', {
    id: 'm', scope: 'reflection', goal_id: null, source_split_group_id: null, cognitive_tag: null,
    topic: '开头', difficulty: '卡住', effective_strategy: '先口述', created_at: 1, updated_at: 1, use_count: 1,
  })
  for (let i = 21; i >= 0; i--) await db.write('upsert_thought_thread', thread(i))
  const recent = (await db.load()).thought_threads
  expect(recent).toHaveLength(20)
  expect(recent.at(-1)?.id).toBe('2')
  const latest = thread(2)
  latest.updated_at = 25
  latest.messages = Array.from({ length: 42 }, (_, i) => ({ ...latest.messages[0], id: String(i) }))
  await db.write('upsert_thought_thread', latest)
  const before = await db.load()
  expect(before.thought_threads).toHaveLength(20)
  expect(before.thought_threads[0].messages[0].id).toBe('2')
  const backup = parseBackup(exportData(before))
  await expect(db.write('import_data', { ...backup, settings: { ...backup.settings, idle_pause_min: 121 } })).rejects.toThrow()
  await expect(db.write('import_data', { ...backup, thought_threads: [thread(1), thread(1)] })).rejects.toThrow()
  expect(await db.load()).toEqual(before)
  await db.write('delete_thought_thread', { id: '2' })
  expect((await db.load()).thought_threads).toHaveLength(19)
  await db.write('clear_thought_threads')
  expect(await db.load()).toMatchObject({ thought_threads: [], ai_memories: before.ai_memories })
  await db.write('upsert_thought_thread', thread(99))
  await db.write('import_data', backup)
  expect((await db.load()).thought_threads).toEqual(before.thought_threads)
  await db.write('clear_business_data')
  expect(await db.load()).toMatchObject({ thought_threads: [], ai_memories: before.ai_memories })
})

it('长期确认网关与备份保留五个多尺度字段，旧版缺列兼容', async () => {
  const db = browser()
  const goal = { horizon: '八周', feasibility_note: '56小时' }
  const stage = { title: '听力', timeframe: '第一周', milestone: '复述日期', rhythm: '每天一小时' }
  await confirmDraft(db, new TimerService(db, { getMonotonicMs: async () => 0 }), {
    mode: 'standard',
    skeleton: { type: 'skeleton_card', title: '粤语', background_summary: '', ...goal,
      recommended_stage_index: 0, stages: [stage, { title: '站会' }] },
    card: { type: 'goal_detail_card', tasks: [
      { title: '录音', background_summary: '', steps: [{ title: '打开录音', est_minutes: 2 }, { title: '录下问候', est_minutes: 3 }] },
      { title: '复述', background_summary: '' },
    ] },
  })
  const backup = parseBackup(exportData(await db.load()))
  expect(backup.goals[0]).toMatchObject(goal)
  expect(backup.stages[0]).toMatchObject(stage)
  expect(backup.stages[1]).toMatchObject({ timeframe: null, milestone: null, rhythm: null })
  const restored = browser()
  await restored.write('import_data', backup)
  expect(parseBackup(exportData(await restored.load()))).toEqual(backup)
  const legacy = JSON.stringify(backup, (key, value) =>
    ['thought_threads', 'horizon', 'feasibility_note', 'timeframe', 'milestone', 'rhythm'].includes(key) ? undefined : value)
  await restored.write('import_data', parseBackup(legacy))
  expect((await restored.load()).goals[0].title).toBe('粤语')
})
