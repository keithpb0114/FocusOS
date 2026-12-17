import { invoke } from '@tauri-apps/api/core'
import { expect, it, vi } from 'vitest'
import { BrowserStorageAdapter, emptyData, SqliteStorageAdapter } from '../adapters/storageAdapter'
import type { AiMemoryEntry } from '../domain/entities'
import { beginW1, requestW1 } from '../workflows'
import { remember } from './confirmGateways'
import { exportData, parseBackup } from './dataPortability'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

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
  expect(parseBackup(JSON.stringify(data)).ai_memories).toEqual([safe])
  const spec = requestW1(beginW1('single_task', '写稿'), false, undefined, data.ai_memories)
  expect(spec.hits).toBe(1)
  expect(spec.prompt).toContain(safe.effective_strategy)
  expect(spec.prompt).not.toContain('example')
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
