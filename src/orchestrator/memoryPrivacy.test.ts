import { invoke } from '@tauri-apps/api/core'
import { expect, it, vi } from 'vitest'
import { BrowserStorageAdapter, emptyData, SqliteStorageAdapter } from '../adapters/storageAdapter'
import type { AiMemoryEntry } from '../domain/entities'
import { beginW1, requestW1 } from '../workflows'
import { hasSensitiveCredential } from '../domain/memoryPrivacy'
import { remember } from './confirmGateways'
import { exportData, parseBackup } from './dataPortability'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

it('技术任务词可用，赋值、嵌套对象与二次编码凭据仍拦截', () => {
  for (const text of ['API Key 管理页面', 'password reset 报错', 'GitHub secret 配置'])
    expect(hasSensitiveCredential(text)).toBe(false)
  for (const name of ['API Key', 'api_key', 'api-key', 'password', 'secret', 'token', '密码', '密钥'])
    for (const sep of [':', '=', '：', '是', '为'])
      expect(hasSensitiveCredential(name + ' ' + sep + ' P@ssw0rd')).toBe(true)
  for (const text of ['API Key 是 1234567890abcdef', 'password是P@ssw0rd', 'sk-example', 'Bearer abc', 'api_key: abc', '{"password":"example-only"}', '密码：测试', 'secret=abc'])
    expect(hasSensitiveCredential(JSON.stringify({ context: JSON.stringify(text) })), text).toBe(true)
})

it('空格分隔只拦截含数字且至少六位的凭据，不误杀技术描述', () => {
  for (const text of ['账号 alice 密码 12345678', 'API Key 1234567890abcdef', 'password P@ssw0rd',
    'secret 123456', 'token abc123', '密钥 12@abc', 'api-key 123abc', 'api_key 123abc'])
    expect(hasSensitiveCredential(text), text).toBe(true)
  for (const text of ['API Key 管理页面', 'password reset 报错', 'GitHub secret 配置', '密码 12345', 'token refresh'])
    expect(hasSensitiveCredential(text), text).toBe(false)
})

const safe: AiMemoryEntry = {
  id: 'safe', scope: 'coping', goal_id: null, source_split_group_id: null,
  topic: '先口述', difficulty: '空白页', effective_strategy: '先录音再写稿',
  cognitive_tag: null, use_count: 1, created_at: 1, updated_at: 1,
}
const unsafe = [
  { topic: 'sk-' + 'example'.repeat(3) },
  { difficulty: 'BEARER  example-only' },
  { effective_strategy: 'api_key = example-only' },
  { effective_strategy: '密码：example-only' },
  { cognitive_tag: 'password=example-only' },
].map((fields, i) => ({ ...safe, ...fields, id: String(i), use_count: 100 }))

it('敏感记忆不静默写入、不进备份或提示，过滤在 Top N 之前', async () => {
  const db = { load: vi.fn(), write: vi.fn() }
  for (const { topic, difficulty, effective_strategy } of unsafe.slice(0, 4))
    await remember(db, { scope: 'coping', topic, difficulty, effective_strategy })
  expect(db.write).not.toHaveBeenCalled()
  const data = { ...emptyData(), ai_memories: [...unsafe, safe] }
  const exported = exportData(data)
  expect(JSON.parse(exported).ai_memories).toEqual([safe])
  expect(() => parseBackup(JSON.stringify(data))).toThrow(/敏感凭据/)
  expect(parseBackup(exported).ai_memories).toEqual([safe])
  const spec = requestW1(beginW1('single_task', '写稿'), false, undefined, data.ai_memories)
  expect(spec.hits).toBe(1)
  expect(spec.prompt).toContain(safe.effective_strategy)
  expect(spec.prompt).not.toContain('example')
})

it('备份全业务实体递归拦截凭据，含路线图、任务背景、步骤和偏好', () => {
  const data = emptyData()
  data.goals.push({ id: 'g', title: '目标', background_summary: '', status: 'active', created_at: 1 })
  data.stages.push({ id: 's', goal_id: 'g', title: '阶段', sort_order: 0, status: 'active' })
  data.tasks.push({
    id: 't', title: '任务', background_summary: '', goal_id: 'g', stage_id: 's', status: 'active', is_today_focus: false,
  })
  data.micro_steps.push({
    id: 'm', task_id: 't', title: '步骤', est_minutes: 3, stuck_count: 0, status: 'todo', sort_order: 0, is_deleted: false,
  })
  expect(parseBackup(exportData(data)).goals[0].title).toBe('目标')
  for (const inject of [
    (d: typeof data) => { d.goals[0].feasibility_note = '约60小时 sk-example-only' },
    (d: typeof data) => { d.goals[0].background_summary = '密码：example-only' },
    (d: typeof data) => { d.goals[0].horizon = 'bearer example-only' },
    (d: typeof data) => { d.stages[0].milestone = 'api_key=example-only' },
    (d: typeof data) => { d.stages[0].rhythm = JSON.stringify([{ data: '{"password":"example-only"}' }]) },
    (d: typeof data) => { d.tasks[0].title = 'sk-example-only' },
    (d: typeof data) => { d.tasks[0].background_summary = 'secret=example-only' },
    (d: typeof data) => { d.micro_steps[0].title = '密码是example-only' },
    (d: typeof data) => { d.execution_preferences.habits = ['sk-example-only'] },
  ]) {
    const unsafe = structuredClone(data)
    inject(unsafe)
    expect(() => exportData(unsafe)).toThrow(/敏感凭据/)
    expect(() => parseBackup(JSON.stringify(unsafe))).toThrow(/敏感凭据/)
  }
})

it('浏览器和 SQLite 适配器均在写入或替换数据前拒绝敏感记忆', async () => {
  const setItem = vi.fn()
  const backup = parseBackup(exportData(emptyData()))
  for (const db of [new BrowserStorageAdapter({ getItem: () => null, setItem }), new SqliteStorageAdapter()]) {
    for (const entry of unsafe) {
      await expect(db.write('upsert_ai_memory', entry)).rejects.toThrow(/敏感凭据/)
      await expect(db.write('import_data', { ...backup, ai_memories: [safe, entry] })).rejects.toThrow(/敏感凭据/)
    }
  }
  expect(setItem).not.toHaveBeenCalled()
  expect(invoke).not.toHaveBeenCalled()
})
