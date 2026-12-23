import type { ContextBridge } from '../adapters/contextBridge'
import type { ContextSourceMeta } from '../domain/context'
import { effectiveProgressState, isEligibleHomeTask } from '../domain/taskContinuity'
import type { DataState, Task } from '../domain/entities'
import { goalFacts, goalFeedback, taskFacts } from '../domain/planHealth'
import { splitSessionAcrossMidnight, toLocalDateString } from '../domain/time'
import { hasSensitiveCredential } from '../domain/memoryPrivacy'
import {
  createHarnessScope,
  type HarnessScope,
  type HarnessToolHost,
  type HarnessRunOptions,
} from '../workflows'
import { canonicalGuideTopic, guideBodies } from '../workflows/skills/guides'
import { selectRelevantMemories } from '../domain/memorySelector'

// Native reads cannot be interrupted after dispatch. Detach the waiter and ignore their result on abort.
async function read<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  signal.throwIfAborted()
  let abort: () => void
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
  })
  try {
    const result = await Promise.race([cancelled, run()])
    signal.throwIfAborted()
    return result
  } finally {
    signal.removeEventListener('abort', abort!)
  }
}

export function createHarnessHost(
  bridge: ContextBridge,
  data: DataState,
  scope: HarnessScope,
  liveSeconds = data.active_timer_state?.accumulated_sec ?? 0,
  now = Date.now(),
  currentMemories: () => DataState['ai_memories'] = () => data.ai_memories,
): HarnessToolHost {
  function source<T>(id: string, signal: AbortSignal, action: () => Promise<T>) {
    return read(signal, () => {
      if (!scope.allowedSourceIds.has(id)) throw new Error('资料未授权')
      return action()
    })
  }
  const goal = data.goals.find((g) => g.id === scope.boundGoalId && !g.is_deleted)
  const task = data.tasks.find((t) => t.id === scope.boundTaskId && !t.is_deleted)
  const invalid = !!((scope.boundGoalId && !goal) || (scope.boundTaskId && !task) ||
    (goal && task && task.goal_id !== goal.id))
  function active(t: Task) {
    return !invalid && isEligibleHomeTask(t, data) && (!task || t.id === task.id) && (!goal || t.goal_id === goal.id) &&
      t.status !== 'pending_split' && t.snoozed_date !== toLocalDateString(now) && effectiveProgressState(t,data.micro_steps) !== 'completed'
  }
  function steps(t: Task) {
    return data.micro_steps.filter((s) => s.task_id === t.id && !s.is_deleted && s.status !== 'completed')
      .sort((a, b) => a.sort_order - b.sort_order)
  }
  return {
    listEntries: (id, path, depth, signal) => source(id, signal, () => bridge.listEntries(id, path, depth)),
    readExcerpt: (id, path, start, max, signal) =>
      source(id, signal, () => bridge.readExcerpt(id, path, start, max)),
    searchText: (id, query, max, signal) => source(id, signal, () => bridge.searchText(id, query, max)),
    async inspectWorkspace(request, signal) {
      signal.throwIfAborted()
      const today = toLocalDateString()
      const timer = data.active_timer_state
      const live = timer
        ? splitSessionAcrossMidnight(timer.micro_step_id, timer.started_at_wall, liveSeconds)
        : []
      const detail = !invalid && (request.includeBoundDetail ?? !!(request.boundGoalId || request.boundTaskId))
      const tasks = data.tasks.filter(active)
      const candidates = request.includeActionCandidates ? tasks.flatMap((t) => {
        const first = steps(t)[0]
        if (!first || hasSensitiveCredential([t.title, first.title])) return []
        return [{ title: t.title, est_minutes: first.est_minutes, first_step: first.title }]
      }) : undefined
      return JSON.stringify({
        ...(request.includeTodayLoad && {
          today_effective_sec: [...data.step_sessions, ...live].reduce(
            (n, s) => n + (s.local_date === today && !s.deducted_for_distraction ? s.duration_sec : 0),
            0,
          ),
          focus: tasks
            .filter((t) => t.is_today_focus && !hasSensitiveCredential(t.title) && (!task || steps(t).length))
            .map((t) => t.title),
          blockers: data.execution_preferences.resistance,
        }),
        action_candidates: candidates,
        blocker_reason: invalid ? '绑定目标或任务不存在、已删除或归属不符' : candidates?.length === 0
          ? '范围内没有可执行步骤，请核对阶段是否展开、任务是否激活或已完成' : undefined,
        task: detail && task ? {
          title: task.title,
          background: task.background_summary,
          health: taskFacts(data, task),
          steps: active(task) ? steps(task).map(({ title, status, est_minutes }) => ({ title, status, est_minutes })) : [],
        } : undefined,
        goal: detail && goal && !task ? {
          title: goal.title,
          horizon: goal.horizon ?? null, feasibility_note: goal.feasibility_note ?? null,
          weekly_budget_min: goal.weekly_budget_min ?? null, created_at: goal.created_at,
          ...goalFeedback(data, goal, now),
          health: goalFacts(data, goal, now),
          stages: data.stages
            .filter((s) => s.goal_id === goal.id && !s.is_deleted)
            .map(({ title, status, milestone, rhythm, timeframe }) => ({ title, status,
              milestone: milestone ?? null, rhythm: rhythm ?? null, timeframe: timeframe ?? null })),
        } : undefined,
      })
    },
    async searchMemories(request, signal) {
      signal.throwIfAborted()
      if (invalid || (request.boundGoalId && request.boundGoalId !== scope.boundGoalId)) return []
      return selectRelevantMemories(currentMemories(), {
        scope: request.scope, queryText: request.query, goalId: goal?.id,
      })
    },
    async consultGuide(topic, signal) {
      signal.throwIfAborted()
      const key = canonicalGuideTopic(topic)
      return Object.hasOwn(guideBodies, key) ? guideBodies[key] : ''
    },
  }
}

export type HarnessBinding = Pick<HarnessScope, 'boundGoalId' | 'boundTaskId' | 'workflow' | 'preloadedGuideTopics'> & {
  reviewedAt?: number
  checkLinkedMaterials?: boolean
}
export async function harnessOptions(
  bridge: ContextBridge,
  data: DataState,
  sources: readonly ContextSourceMeta[],
  allowLibraryAccess: boolean,
  binding: HarnessBinding,
  options: HarnessRunOptions,
  liveSeconds?: number,
  currentMemories?: () => DataState['ai_memories'],
): Promise<HarnessRunOptions> {
  const signal = options.signal ?? new AbortController().signal
  signal.throwIfAborted()
  const continuing = binding.workflow === 'TASK_CONTINUE'
  if (continuing) allowLibraryAccess = false
  const attached = await Promise.all(
    sources.map(async (meta) => {
      // Never infer full coverage from an exactly 2,000-character preview.
      const s = meta.persisted ? data.material_library.find((m) => m.id === meta.id) : meta
      if (continuing && (!meta.persisted && data.material_library.some(m=>m.id===meta.id))) throw new Error('请明确核对关联资料')
      if (continuing && s?.persisted && (!binding.checkLinkedMaterials || !binding.boundTaskId || !s.linked_task_ids?.includes(binding.boundTaskId) || s.availability !== 'ready'))
        throw new Error('资料已失效，请重新关联')
      if (!s || s.availability === 'missing') throw new Error('资料已失效，请重新关联或移除')
      if (
        s.kind === 'folder' ||
        s.kind === 'archive' ||
        s.kind === 'note' ||
        (!s.persisted && s.preview_text?.length !== 2000)
      )
        return s
      const excerpt = await read(signal, () => bridge.readExcerpt(s.id, undefined, 0, 2001))
      return {
        ...s,
        image_data_url: excerpt.image_data_url,
        image_data_urls: excerpt.image_data_urls,
        preview_text: excerpt.text,
        truncated: excerpt.truncated || excerpt.text.length > 2000,
        parse_warning: excerpt.parse_warning,
        ...(excerpt.text.length === 2000 && !excerpt.truncated && { note_text: excerpt.text }),
      }
    }),
  )
  const scope = createHarnessScope(attached, data.material_library, { ...binding, allowLibraryAccess })
  const p = data.user_profile
  const profile =
    p.completed_at != null ||
    p.role_stage ||
    p.peak_periods.length ||
    p.common_blockers.length ||
    p.current_focus_note ||
    p.coach_tone !== 'warm'
      ? p
      : undefined
  return {
    ...options,
    profile: continuing ? undefined : profile,
    scope,
    host: createHarnessHost(bridge, data, scope, liveSeconds, binding.reviewedAt, currentMemories),
  }
}
