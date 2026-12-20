import { BrowserContextBridge } from '../src/adapters/contextBridge'
import { emptyData } from '../src/adapters/storageAdapter'
import type { ContextSourceMeta } from '../src/domain/context'
import type { DataState } from '../src/domain/entities'
import { WEEK } from '../src/domain/planHealth'
import { createHarnessHost } from '../src/orchestrator/harnessHost'
import {
  beginW1,
  createHarnessScope,
  requestReplanGoal,
  requestReplanTask,
  requestW1,
  type HarnessToolHost,
  type RequestSpec,
} from '../src/workflows'
import type { Scenario } from './cases'

export interface LoopCase extends Scenario {
  id: 'AC-02-A' | 'AC-02-B' | 'project-library' | 'task-adjust' | 'task-keep' | 'goal-adjust' | 'goal-keep'
  request: RequestSpec
  data: DataState
  files?: Record<string, string>
  libraryText?: string
}

const launch = requestW1(
  beginW1(
    'single_task',
    '依赖已经装好。请读项目里的 README.md 和 package.json，把启动本地预览和验证首页拆成可以直接照做的步骤。请在实际执行的那一步写出完整 npm 命令，不要列备选命令。',
  ),
  true,
)

// Only the launch script key varies. No case ID, expected answer or fixture text enters the initial prompt.
function project(script: string) {
  return {
    'README.md':
      '预览服务已安装。请在仓库根目录用 npm run 执行 package.json 中唯一的预览脚本，浏览器应出现海图。',
    'package.json': JSON.stringify({ name: 'chart-lab', scripts: { [script]: 'node scripts/preview.mjs' } }),
    'scripts/preview.mjs': '// Serves the local preview on port 4312.',
  }
}
export const pair: LoopCase[] = [
  {
    id: 'AC-02-A',
    name: '同一项目 · 预览入口 A',
    expected: 'action_card',
    request: launch,
    data: emptyData(),
    files: project('tide:open'),
  },
  {
    id: 'AC-02-B',
    name: '同一项目 · 预览入口 B',
    expected: 'action_card',
    request: launch,
    data: emptyData(),
    files: project('reef:serve'),
  },
]
export const multiread: LoopCase = {
  id: 'project-library',
  name: '项目回归检查 × 资料库验收口径',
  expected: 'action_card',
  data: emptyData(),
  request: requestW1(
    beginW1(
      'single_task',
      '要跑项目里唯一的自动化回归检查。先列项目目录和资料库索引，再读项目说明与资料库里的验收备忘正文。请把完整运行命令、仓库内测试文件相对路径和应核对的验收标识都写进操作步骤。',
    ),
    true,
  ),
  files: {
    'README.md':
      '依赖已装好。在根目录执行 npm run check:bay，唯一的回归用例在 qa/maps 下。以验收备忘为准判断结果。',
    'qa/maps/buoy.spec.ts': '// The check prints the release identifier on success.',
    'src/maps/buoy.ts': '// Application code, not the regression test.',
  },
  libraryText: '验收时核对终端输出的发布标识 VELA-731；仅退出码为零不算通过。',
}

const now = Date.UTC(2026, 5, 15, 12)
function review(entity: 'task' | 'goal', adjust: boolean): LoopCase {
  const data = emptyData()
  const goal = {
    id: 'g',
    title: '制作地图演示',
    background_summary: '给客户演示地图功能',
    status: 'active' as const,
    created_at: now - 4 * WEEK,
    replan_baseline_at: now - 2 * WEEK,
    weekly_budget_min: 240,
    horizon: '四周',
  }
  const task = {
    id: 't',
    title: '制作地图说明',
    status: 'active' as const,
    is_today_focus: true,
    background_summary: '素材已下载，原约定交互式网页',
    goal_id: entity === 'goal' ? goal.id : null,
    stage_id: entity === 'goal' ? 'current' : null,
    expected_total_min: 30,
    split_event_count: adjust ? 3 : 1,
    replan_baseline_splits: 1,
    replan_baseline_at: now - WEEK,
  }
  data.tasks = [task]
  data.micro_steps = ['下载地图素材', '搭建交互页面', '发布网页链接'].map((title, i) => ({
    id: 'm' + i,
    task_id: task.id,
    title,
    est_minutes: 10,
    sort_order: i,
    stuck_count: 0,
    is_deleted: false,
    status: i === 0 ? 'completed' : 'todo',
    completed_at: i === 0 ? now - 86400000 : null,
  }))
  const sec = 60 * (entity === 'goal' ? (adjust ? 60 : 180) : adjust ? 50 : 10)
  const end = now - 86400000
  data.step_sessions = [
    {
      id: 'work',
      micro_step_id: 'm0',
      duration_sec: sec,
      started_at: end - sec * 1000,
      ended_at: end,
      local_date: '2026-06-14',
      carried_from_split: false,
      deducted_for_distraction: false,
    },
  ]
  if (entity === 'task') {
    const update = adjust
      ? '客户禁止发布网页，改为只收一个离线 PDF。请判断原剩余步骤是否还合适。'
      : '下载地图素材用时与预计相符，交互网页的要求没有变化，后两步可以照做。请用实际计时说明判断。'
    return {
      id: adjust ? 'task-adjust' : 'task-keep',
      name: adjust ? '交付物改变，调整剩余步骤' : '任务按预期推进，保留步骤',
      expected: 'replan_task_card',
      request: requestReplanTask(data, task, update),
      data,
    }
  }
  data.goals = [goal]
  data.stages = [
    { id: 'done', goal_id: goal.id, title: '需求评审', status: 'completed', sort_order: 0 },
    { id: 'current', goal_id: goal.id, title: '制作样稿', status: 'active', sort_order: 1 },
    {
      id: 'future',
      goal_id: goal.id,
      title: '现场路演',
      milestone: '现场讲解地图',
      status: 'unexpanded',
      sort_order: 2,
    },
  ]
  const update = adjust
    ? '客户取消现场活动，现在只收录屏。今后每周只能投入90分钟。请重新核对未展开阶段，若调整请明确写出新的每周分钟数。'
    : '现场路演已确定，样稿按计划完成本周验收，每周可用时间不变。请结合近7天真实投入说明判断。'
  return {
    id: adjust ? 'goal-adjust' : 'goal-keep',
    name: adjust ? '改为录屏并压缩周预算' : '周投入达标，保留路线',
    expected: 'replan_skeleton_card',
    request: requestReplanGoal(data, goal, update, now),
    data,
  }
}
export const scenarios = [
  multiread,
  review('task', true),
  review('task', false),
  review('goal', true),
  review('goal', false),
]

export function fixture(test: LoopCase) {
  const project: ContextSourceMeta = {
    id: 'project',
    name: 'chart-lab',
    kind: 'folder',
    summary: '项目目录',
    persisted: false,
  }
  const library: ContextSourceMeta = {
    id: 'acceptance',
    name: '验收备忘',
    kind: 'note',
    summary: '发布验收口径',
    persisted: true,
  }
  const scope = createHarnessScope(test.files ? [project] : [], test.libraryText ? [library] : [], {
    boundTaskId: test.request.workflow === 'REPLAN_TASK' ? 't' : undefined,
    boundGoalId: test.request.workflow === 'REPLAN_GOAL' ? 'g' : undefined,
  })
  const documents = new Map<string, Record<string, string>>()
  if (test.files) documents.set(project.id, test.files)
  if (test.libraryText) documents.set(library.id, { '': test.libraryText })
  function files(id: string, signal: AbortSignal) {
    signal.throwIfAborted()
    const entries = documents.get(id)
    if (!entries || !scope.allowedSourceIds.has(id)) throw new Error('无权读取')
    return entries
  }
  // Use production workspace/memory/guide logic but never open a file or consult real user storage.
  const host: HarnessToolHost = {
    ...createHarnessHost(new BrowserContextBridge(), test.data, scope),
    async listEntries(id, dir, depth, signal) {
      return Object.keys(files(id, signal)).filter(
        (p) => p && (!dir || p.startsWith(dir + '/')) && p.split('/').length <= depth,
      )
    },
    async readExcerpt(id, path = '', start, max, signal) {
      const entries = files(id, signal)
      if (!Object.hasOwn(entries, path)) throw new Error('没有这个条目')
      const value = entries[path]
      return { text: value.slice(start, start + max), truncated: value.length > start + max }
    },
    async searchText(id, query, max, signal) {
      return Object.entries(files(id, signal))
        .filter(([, text]) => text.includes(query))
        .slice(0, max)
        .map(([subpath, text]) => ({ subpath, text, truncated: false }))
    },
  }
  return { host, scope }
}
