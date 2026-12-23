import { expect, it, vi } from 'vitest'
import { useWorkspace } from './useFocusStore'

it('浏览器双轨：保存 Key 自动启用、关闭后零外发，W1/W2 均显式确认后才改计划', async () => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  })
  function response(frame: unknown) {
    return Response.json({ choices: [{ message: { content: JSON.stringify(frame) } }] })
  }
  const steps = [
    { title: '新建文档', est_minutes: 5 },
    { title: '写下标题', est_minutes: 5 },
  ]
  const post = vi
    .fn()
    .mockResolvedValueOnce(response({ type: 'action_card', title: '文档', steps }))
    .mockResolvedValueOnce(response({ type: 'split_card', steps }))
  vi.stubGlobal('fetch', post)
  try {
    const state = useWorkspace.getState
    const w = state()
    await w.init()
    await w.saveKey('test-only')
    expect(state().data.settings.disclosure_accepted).toBe(true)
    await w.consent(false)
    await w.begin('single_task', '写文档', 'standard')
    expect(post).not.toHaveBeenCalled()
    await w.consent(true)
    await w.begin('single_task', '写文档', 'standard')
    expect(post.mock.calls[0][0]).toBe('/api/deepseek/v1/chat/completions')
    expect(state().data.tasks).toHaveLength(0)
    await w.quickStart('不能覆盖草案')
    expect(state().data.tasks).toHaveLength(0)
    expect(state().error).toContain('草案')
    await w.confirm(state().draft!, 'start')
    const id = state().data.active_timer_state!.micro_step_id
    await w.split(id)
    expect(state().data.micro_steps).toHaveLength(2)
    await w.confirm(state().draft!)
    expect(state().data.micro_steps).toHaveLength(3)
    expect(state().data.active_timer_state?.micro_step_id).not.toBe(id)
    expect(w.openSplit(state().data.micro_steps[0].id)).toBe(true)
    expect(post).toHaveBeenCalledTimes(2)
    await w.consent(false)
    await w.split(state().data.micro_steps[0].id, '缺材料')
    expect(post).toHaveBeenCalledTimes(2)
    expect(state().error).toContain('披露')
    await w.clear()
    expect(state().data.debug_logs).toHaveLength(2)
  } finally {
    vi.unstubAllGlobals()
  }
})
