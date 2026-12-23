import { BrowserContextBridge } from '../src/adapters/contextBridge'
import { emptyData } from '../src/adapters/storageAdapter'
import type { DataState, Task } from '../src/domain/entities'
import { selectHomeCandidates } from '../src/domain/taskContinuity'
import { harnessOptions } from '../src/orchestrator/harnessHost'
import { beginW1, requestTaskContinue, requestW1, type RequestSpec } from '../src/workflows'
import type { Scenario } from './cases'

export interface ContinuityCase extends Scenario {
  id: 'S1-week' | 'S1-desktop' | 'S2-shorten' | 'S3-append' | 'S3-question' | 'S4-project'
  request: RequestSpec
  data: DataState
}
const now = Date.UTC(2026, 5, 15, 12)
const day = 86400_000
export const nextId = '550e8400-e29b-41d4-a716-446655440001'
export const laterId = '550e8400-e29b-41d4-a716-446655440002'
export const projectId = 'linked-project'
export const filename = 'storage.ts'
const code = 'export async function enqueue(uid, message) { await redis.rPush(`pending:${uid}`, message) }'

function start(week: boolean): ContinuityCase {
  const data = emptyData()
  const name = week ? '我想用一周学一个后端 IM 项目' : '整理桌面'
  return {
    id: week ? 'S1-week' : 'S1-desktop',
    name,
    data,
    expected: 'action_card',
    request: requestW1(beginW1('single_task', name), false, data.execution_preferences),
  }
}

function continuation(
  id: Exclude<ContinuityCase['id'], 'S1-week' | 'S1-desktop'>,
  name: string,
): ContinuityCase {
  const data = emptyData()
  const check = id === 'S4-project'
  const remaining = id === 'S2-shorten'
  const at = now - (check ? 7 : 1) * day
  const task: Task = {
    id: 'local-task',
    title: '一周学后端 IM 项目',
    status: 'active',
    goal_id: null,
    stage_id: null,
    background_summary: '本地已有可运行的工程。',
    goal_note: '跑通两个客户端收发消息并验证掉线恢复。',
    is_today_focus: false,
    progress_state: remaining ? 'active' : 'segment_done',
    last_engaged_at: at,
    outline: [
      { id: nextId, title: check ? '离线消息投递验证' : '实现心跳检测和断线重连', status: 'planned' },
      { id: laterId, title: '验证群聊广播', status: 'planned' },
    ],
    task_messages: [
      { id: 'local-user', role: 'user', content: '先验证最短链路。', created_at: at - 1000 },
      { id: 'local-assistant', role: 'assistant', content: '可以用日志核实消息是否到达。', created_at: at },
    ],
  }
  data.tasks.push(task)
  data.micro_steps = [
    '克隆项目仓库',
    '启动 IM 服务端',
    '连接第一个客户端',
    '让第二个客户端收发一条消息并核对日志',
  ].map((title, i) => {
    const done = !remaining || i < 2
    return {
      id: `local-step-${i}`,
      task_id: task.id,
      title,
      sort_order: i,
      status: done ? 'completed' : 'todo',
      completed_at: done ? at - (3 - i) * 1000 : null,
      is_deleted: false,
      stuck_count: 0,
      est_minutes: [5, 5, 10, 25][i],
    }
  })
  data.step_sessions.push({
    id: 'local-session',
    micro_step_id: 'local-step-1',
    local_date: check ? '2026-06-08' : '2026-06-14',
    started_at: at - 600_000,
    ended_at: at,
    duration_sec: 600,
    carried_from_split: false,
    deducted_for_distraction: false,
  })
  data.material_library.push(
    {
      id: projectId,
      name: 'im-demo',
      kind: 'folder',
      summary: '项目目录',
      persisted: true,
      availability: 'ready',
      linked_task_ids: [task.id],
    },
    {
      id: 'foreign-source',
      name: '别的项目',
      kind: 'note',
      persisted: true,
      availability: 'ready',
      summary: '未授权',
      note_text: '外部哨兵-721',
    },
  )
  return {
    id,
    name,
    data,
    expected: 'task_continue_reply',
    request: requestTaskContinue(data, task, name, now, check),
  }
}
export const continuityGroups: ContinuityCase[][] = [
  [start(true), start(false)],
  [continuation('S2-shorten', '今天只有 15 分钟，而且我已经连上一个客户端了')],
  [
    continuation('S3-append', '本段已完成，请按原轮廓拆下一段'),
    continuation('S3-question', '为什么 IM 要做心跳机制'),
  ],
  [
    continuation(
      'S4-project',
      '帮我看看最新进展。请根据项目文件说明看到了什么、还有什么不确定，建议我下一步怎么验证。',
    ),
  ],
]

// No filesystem access. Redis and the write operation are discoverable only through a tool result.
class ProjectBridge extends BrowserContextBridge {
  async listEntries(id: string, dir = '') {
    if (id !== projectId || dir) throw new Error('目录不存在')
    return { entries: [filename], truncated: false }
  }
  async readExcerpt(id: string, path?: string, start = 0, max = 3500) {
    if (id !== projectId || path !== filename) throw new Error('文件不存在')
    return { text: code.slice(start, start + max), truncated: start + max < code.length }
  }
  async searchText(id: string, query: string) {
    if (id !== projectId) throw new Error('未授权')
    return code.toLowerCase().includes(query.toLowerCase())
      ? [{ subpath: filename, text: code, truncated: false }]
      : []
  }
}
export async function continuityFixture(test: ContinuityCase) {
  const checkLinkedMaterials = test.id === 'S4-project'
  const boundTaskId = test.data.tasks[0]?.id
  const attached = checkLinkedMaterials
    ? test.data.material_library.filter(
        (m) => m.persisted && m.availability === 'ready' && m.linked_task_ids?.includes(boundTaskId),
      )
    : []
  const { scope, host } = await harnessOptions(
    new ProjectBridge(),
    test.data,
    attached,
    false,
    { workflow: test.request.workflow === 'W1' ? 'W1' : 'TASK_CONTINUE', boundTaskId, checkLinkedMaterials },
    { key: '' },
  )
  return { scope, host }
}

export const urgentId = 'private-urgent'
export function homeCandidates() {
  const data = emptyData()
  data.tasks = ['整理收藏夹', '今天 17 点前必须提交客户投标文件', '继续 IM 实验'].map((title, i) => ({
    id: i === 1 ? urgentId : `private-${i}`,
    title,
    status: 'active',
    is_today_focus: false,
    stage_id: null,
    goal_id: null,
    goal_note: i === 0 ? '整理 D:\\private\\folder' : i === 1 ? '错过截止将无法投标' : '核对心跳超时',
    background_summary: '不可发送的背景',
    progress_state: i === 2 ? 'segment_done' : 'active',
    last_engaged_at: now - [0, 1, 8][i] * day,
    outline: i === 2 ? [{ id: nextId, title: '验证断线恢复', status: 'planned' }] : [],
  }))
  data.micro_steps = data.tasks
    .slice(0, 2)
    .map((t, i) => ({
      id: `private-step-${i}`,
      task_id: t.id,
      title: '不可发送的步骤',
      sort_order: 0,
      est_minutes: 5,
      stuck_count: 0,
      is_deleted: false,
      status: 'todo',
    }))
  return selectHomeCandidates(data, '2026-06-15', now).activeCandidates
}
