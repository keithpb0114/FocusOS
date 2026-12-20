import type { ContextBridge } from '../adapters/contextBridge'
import type { ContextSourceMeta } from '../domain/context'
import type { DataState } from '../domain/entities'
import { goalFacts, goalFeedback, taskFacts } from '../domain/planHealth'
import { splitSessionAcrossMidnight, toLocalDateString } from '../domain/time'
import { hasSensitiveCredential } from '../domain/memoryPrivacy'
import {
  createHarnessScope,
  type HarnessScope,
  type HarnessToolHost,
  type HarnessRunOptions,
} from '../workflows'
import { strategies } from '../workflows/skills/cognitive'
import { firstPrinciples } from '../workflows/skills/firstPrinciples'
import { domainPlaybooks } from '../workflows/skills/domainPlaybooks'
import { singleTask } from '../workflows/skills/singleTask'
import { longTermGoal } from '../workflows/skills/longTermGoal'
import { brainDump } from '../workflows/skills/brainDump'
import { replanning } from '../workflows/skills/replanning'

const guides: Record<string, string> = {
  ...strategies,
  first_principles: firstPrinciples,
  domain_playbooks: domainPlaybooks,
  single_task: singleTask(),
  long_term_goal: longTermGoal,
  brain_dump: brainDump,
  replanning,
}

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
): HarnessToolHost {
  function source<T>(id: string, signal: AbortSignal, action: () => Promise<T>) {
    return read(signal, () => {
      if (!scope.allowedSourceIds.has(id)) throw new Error('资料未授权')
      return action()
    })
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
      const task =
        request.boundTaskId && request.boundTaskId === scope.boundTaskId
          ? data.tasks.find((t) => t.id === scope.boundTaskId && !t.is_deleted)
          : undefined
      const goal =
        request.boundGoalId && request.boundGoalId === scope.boundGoalId
          ? data.goals.find((g) => g.id === scope.boundGoalId && !g.is_deleted)
          : undefined
      return JSON.stringify({
        ...(request.includeTodayLoad && {
          today_effective_sec: [...data.step_sessions, ...live].reduce(
            (n, s) => n + (s.local_date === today && !s.deducted_for_distraction ? s.duration_sec : 0),
            0,
          ),
          focus: data.tasks
            .filter((t) => t.is_today_focus && !t.is_deleted && t.status === 'active')
            .map((t) => t.title),
          blockers: data.execution_preferences.resistance,
        }),
        task: task && {
          title: task.title,
          background: task.background_summary,
          health: taskFacts(data, task),
          steps: data.micro_steps
            .filter((s) => s.task_id === task.id && !s.is_deleted)
            .map(({ title, status, est_minutes }) => ({ title, status, est_minutes })),
        },
        goal: goal && {
          title: goal.title,
          weekly_budget_min: goal.weekly_budget_min,
          ...goalFeedback(data, goal, now),
          health: goalFacts(data, goal, now),
          stages: data.stages
            .filter((s) => s.goal_id === goal.id && !s.is_deleted)
            .map(({ title, status, milestone }) => ({ title, status, milestone })),
        },
      })
    },
    async searchMemories(request, signal) {
      signal.throwIfAborted()
      const query = request.query?.trim().toLowerCase()
      return data.ai_memories.filter(
        (m) =>
          (!request.scope || m.scope === request.scope) &&
          (m.scope === 'goal'
            ? !!scope.boundGoalId &&
              scope.boundGoalId === request.boundGoalId &&
              m.goal_id === scope.boundGoalId
            : m.goal_id === null) &&
          (!query ||
            [m.topic, m.difficulty, m.effective_strategy].some((s) => s.toLowerCase().includes(query))) &&
          !hasSensitiveCredential(m),
      )
    },
    async consultGuide(topic, signal) {
      signal.throwIfAborted()
      return Object.hasOwn(guides, topic) ? guides[topic] : ''
    },
  }
}

export type HarnessBinding = { boundGoalId?: string; boundTaskId?: string; reviewedAt?: number }
export async function harnessOptions(
  bridge: ContextBridge,
  data: DataState,
  sources: readonly ContextSourceMeta[],
  allowLibraryAccess: boolean,
  binding: HarnessBinding,
  options: HarnessRunOptions,
  liveSeconds?: number,
): Promise<HarnessRunOptions> {
  const signal = options.signal ?? new AbortController().signal
  signal.throwIfAborted()
  const attached = await Promise.all(
    sources.map(async (meta) => {
      // Never infer full coverage from an exactly 2,000-character preview.
      const s = meta.persisted ? data.material_library.find((m) => m.id === meta.id) : meta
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
    profile,
    scope,
    host: createHarnessHost(bridge, data, scope, liveSeconds, binding.reviewedAt),
  }
}
