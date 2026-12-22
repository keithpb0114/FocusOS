import { expect, it, vi } from 'vitest'
import { BrowserContextBridge } from '../adapters/contextBridge'
import { emptyData } from '../adapters/storageAdapter'
import { createHarnessScope } from '../workflows'
import { createHarnessHost, harnessOptions } from './harnessHost'
import type { ContextSourceMeta } from '../domain/context'
import { toLocalDateString } from '../domain/time'

it('工具宿主严格核对源和目标绑定、过滤扣除账本、支持取消不响应的读取', async () => {
  const bridge = new BrowserContextBridge()
  const a = await bridge.registerPaste('本次选择', 'A')
  const b = await bridge.registerPaste('其他', 'B')
  const data = emptyData()
  data.tasks = ['t', 'other'].map((id) => ({
    id,
    title: id,
    goal_id: null,
    stage_id: null,
    status: 'active',
    is_today_focus: id === 't',
    background_summary: id + '背景',
  }))
  const entry = {
    id: 'ok',
    local_date: toLocalDateString(),
    duration_sec: 25,
    micro_step_id: 'm',
    started_at: 0,
    ended_at: 1,
    carried_from_split: false,
    deducted_for_distraction: false,
  }
  data.step_sessions = [entry, { ...entry, id: 'deducted', deducted_for_distraction: true }]
  data.ai_memories = ['g', 'other'].map((id) => ({
    id,
    scope: 'goal',
    goal_id: id,
    topic: id,
    difficulty: '难',
    effective_strategy: '第一步',
    created_at: 1,
    updated_at: 1,
    cognitive_tag: null,
    source_split_group_id: null,
    use_count: 1,
  }))
  data.goals.push({ id: 'g', title: '目标', background_summary: '', status: 'active', created_at: 0 })
  data.stages.push({ id: 's', title: '阶段', goal_id: 'g', status: 'active', sort_order: 0 })
  Object.assign(data.tasks[0], { goal_id: 'g', stage_id: 's' })
  data.micro_steps.push({ id: 'm', title: '起步', task_id: 't', est_minutes: 5, stuck_count: 0,
    is_deleted: false, sort_order: 0, status: 'todo' })
  const scope = createHarnessScope([a], [], { boundTaskId: 't', boundGoalId: 'g' })
  const host = createHarnessHost(bridge, data, scope)
  const controller = new AbortController(),
    signal = controller.signal
  expect(await host.readExcerpt(a.id, undefined, 0, 3500, signal)).toMatchObject({ text: '本次选择' })
  await expect(host.searchText(b.id, '其他', 10, signal)).rejects.toThrow(/未授权/)
  expect(
    JSON.parse(await host.inspectWorkspace({ includeTodayLoad: true, boundTaskId: 't' }, signal)),
  ).toMatchObject({ today_effective_sec: 25, focus: ['t'], task: { title: 't' } })
  expect(
    await host.inspectWorkspace({ includeTodayLoad: false, boundTaskId: 'other' }, signal),
  ).not.toContain('other')
  expect((await host.searchMemories({ boundGoalId: 'g' }, signal)).map((m) => m.id)).toEqual(['g'])
  expect(await host.searchMemories({ boundGoalId: 'other' }, signal)).toEqual([])
  expect(await host.consultGuide('micro_commitment', signal)).toContain('首步')
  vi.spyOn(bridge, 'readExcerpt').mockImplementation(() => new Promise(() => {}))
  const pending = host.readExcerpt(a.id, undefined, 0, 10, signal)
  controller.abort()
  await expect(pending).rejects.toThrow()
  await expect(host.listEntries(a.id, '', 4, signal)).rejects.toThrow()
  await expect(host.inspectWorkspace({ includeTodayLoad: true }, signal)).rejects.toThrow()
  await expect(host.searchMemories({}, signal)).rejects.toThrow()
  await expect(host.consultGuide('micro_commitment', signal)).rejects.toThrow()
  await bridge.revoke([a.id, b.id])
})

it('短文临界长度与已选资料库图片提前取回；可选库素材不得直注，关闭开关不削弱必查', async () => {
  const bridge = new BrowserContextBridge()
  const data = emptyData()
  const short = await bridge.registerPaste('字'.repeat(2000))
  const long = await bridge.registerPaste('字'.repeat(2001))
  const image: ContextSourceMeta = {
    id: 'pic',
    kind: 'image',
    persisted: true,
    name: '图片',
    summary: '截图',
  }
  const other = { ...image, id: 'other' }
  data.material_library = [image, other]
  const read = bridge.readExcerpt.bind(bridge)
  const spy = vi
    .spyOn(bridge, 'readExcerpt')
    .mockImplementation(async (id, ...args) =>
      id === 'pic'
        ? {
            text: '',
            truncated: false,
            subpath: undefined,
            parse_warning: undefined,
            image_data_url: 'data:image/jpeg;base64,AAAA',
          }
        : read(id, ...args),
    )
  for (const enabled of [true, false]) {
    const options = await harnessOptions(bridge, data, [short, long, image], enabled, {}, { key: 'key' })
    expect([...options.scope!.requiredSourceIds]).toEqual([long.id])
    expect(options.scope!.allowedSourceIds.has('other')).toBe(enabled)
    expect(options.scope!.sources.find((s) => s.id === 'pic')?.image_data_url).toContain('AAAA')
    expect(spy.mock.calls.some((args) => args[0] === 'other')).toBe(false)
  }
  await bridge.revoke([short.id, long.id])
})
