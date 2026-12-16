import { z } from 'zod'
import type { Backup, DataState, Entities } from '../domain/entities'
import { splitSessionAcrossMidnight } from '../domain/time'

const id = z.string().min(1),
  title = z.string().trim().min(1),
  count = z.number().int().nonnegative(),
  flag = z.boolean()
const date = z.iso.date()
const schema = z.object({
  goals: z.array(
    z.object({
      is_deleted: flag.default(false),
      id,
      title,
      background_summary: z.string().max(300),
      status: z.enum(['active', 'completed', 'paused']),
      created_at: count,
    }),
  ),
  stages: z.array(
    z.object({
      is_deleted: flag.default(false),
      id,
      title,
      goal_id: id,
      sort_order: count,
      status: z.enum(['unexpanded', 'active', 'completed']),
    }),
  ),
  tasks: z.array(
    z.object({
      is_deleted: flag.default(false),
      id,
      title,
      goal_id: id.nullable(),
      stage_id: id.nullable(),
      background_summary: z.string(),
      status: z.enum(['pending_split', 'active', 'completed']),
      is_today_focus: flag,
    }),
  ),
  micro_steps: z.array(
    z.object({
      id,
      title,
      task_id: id,
      est_minutes: count.positive(),
      stuck_count: count,
      status: z.enum(['todo', 'running', 'paused', 'completed']),
      sort_order: count,
      is_deleted: flag,
      completed_at: count.nullish(),
      split_group_id: id.nullish(),
    }),
  ),
  schedule_blocks: z.array(z.object({ id, task_id: id, local_date: date, sort_order: count })),
  step_sessions: z.array(
    z.object({
      id,
      micro_step_id: id,
      local_date: date,
      started_at: count,
      ended_at: count,
      duration_sec: count,
      carried_from_split: flag,
      deducted_for_distraction: flag,
    }),
  ),
  settings: z.object({
    theme: z.enum(['light', 'dark']).default('light'),
    guard_enabled_default: flag,
    guard_grace_sec: count.refine((n) => [15, 30, 45, 60].includes(n)),
    distraction_keywords: z.array(title),
    distraction_processes: z.array(title),
    onboarding_completed: flag,
    false_positive_count: count,
  }),
  execution_preferences: z.object({
    step_mode: z.enum(['standard', 'ultra_light']),
    resistance: z.record(z.string(), count),
    habits: z.array(z.string().max(50)).max(3),
  }),
})
function normalize(value: unknown): Backup {
  const d = schema.parse(value)
  const groups = [d.goals, d.stages, d.tasks, d.micro_steps, d.schedule_blocks, d.step_sessions]
  const [goals, , tasks, steps] = groups.map((rows) => new Set(rows.map((r) => r.id)))
  const stages = new Map(d.stages.map((s) => [s.id, s.goal_id]))
  if (
    groups.some((rows) => new Set(rows.map((r) => r.id)).size !== rows.length) ||
    d.stages.some((s) => !goals.has(s.goal_id)) ||
    d.tasks.some(
      (t) =>
        (t.goal_id !== null && !goals.has(t.goal_id)) ||
        (t.stage_id !== null && stages.get(t.stage_id) !== t.goal_id),
    ) ||
    [...d.micro_steps, ...d.schedule_blocks].some((s) => !tasks.has(s.task_id)) ||
    d.step_sessions.some((s) => !steps.has(s.micro_step_id) || s.ended_at < s.started_at)
  )
    throw new Error('备份存在重复 ID 或无效关联')
  const deletedGoals = new Set(d.goals.filter((g) => g.is_deleted).map((g) => g.id))
  for (const s of d.stages) if (deletedGoals.has(s.goal_id)) s.is_deleted = true
  const deletedStages = new Set(d.stages.filter((s) => s.is_deleted).map((s) => s.id))
  for (const t of d.tasks)
    if ((t.goal_id && deletedGoals.has(t.goal_id)) || (t.stage_id && deletedStages.has(t.stage_id)))
      t.is_deleted = true
  const deletedTasks = new Set(d.tasks.filter((t) => t.is_deleted).map((t) => t.id))
  for (const s of d.micro_steps) if (deletedTasks.has(s.task_id)) s.is_deleted = true
  for (const s of d.micro_steps) if (s.status === 'running') s.status = 'paused'
  d.micro_steps.sort((a, b) => a.sort_order - b.sort_order)
  return { ...d, settings: { ...d.settings, disclosure_accepted: false } }
}
export function exportData(data: DataState, seconds = data.active_timer_state?.accumulated_sec ?? 0) {
  const d = normalize(data),
    t = data.active_timer_state
  if (t && seconds)
    d.step_sessions.push(...splitSessionAcrossMidnight(t.micro_step_id, t.started_at_wall, seconds))
  return JSON.stringify(d, null, 2)
}
export function parseBackup(text: string) {
  try {
    return normalize(JSON.parse(text))
  } catch {
    throw new Error('备份格式或关联无效，未导入')
  }
}

export function demoGoals(): Entities {
  const d: Entities = {
    goals: [],
    tasks: [],
    micro_steps: [],
    stages: [],
    schedule_blocks: [],
    step_sessions: [],
  }
  for (const [goal, title, ...steps] of [
    ['准备论文开题', '整理两篇核心文献', '打开文献库，复制两篇相关论文的标题', '在每个标题下写一句研究问题'],
    [
      '完成季度复盘',
      '做一页成果对比',
      '新建幻灯片，填入本季度的三个指标',
      '粘贴上季度数据，圈出变化最大的一项',
    ],
    [
      '改进产品注册体验',
      '复现一次注册失败',
      '打开测试站，填写一组无效邮箱',
      '截图报错提示，写下一句修改建议',
    ],
  ]) {
    const goal_id = crypto.randomUUID(),
      task_id = crypto.randomUUID()
    d.goals.push({
      id: goal_id,
      title: goal,
      background_summary: '',
      created_at: Date.now(),
      status: 'active',
    })
    d.tasks.push({
      id: task_id,
      goal_id,
      stage_id: null,
      title,
      background_summary: goal,
      status: 'active',
      is_today_focus: true,
    })
    steps.forEach((title, sort_order) =>
      d.micro_steps.push({
        id: crypto.randomUUID(),
        task_id,
        title,
        sort_order,
        est_minutes: 5,
        stuck_count: 0,
        status: 'todo',
        is_deleted: false,
      }),
    )
  }
  return d
}
