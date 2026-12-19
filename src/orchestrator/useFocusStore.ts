import { create } from 'zustand'
import type { HandoffProposal } from '../domain/widgets'
import { hasSensitiveCredential } from '../domain/memoryPrivacy'
import type { DesktopBridge } from '../adapters/desktopBridge'
import type {
  AiMemoryEntry, MemoryScope, ExecutionPreferences, GuardSettings, ThoughtMessage, ThoughtThread,
} from '../domain/entities'
import {
  DistractionGuardController,
  type CardIntent,
  type CardState,
  type CardView,
  type GuardState,
  type PillView,
} from './distractionGuardController'
import { bridge, desktop, listenMain, WindowSync } from './windowSync'
import { exportData, parseBackup } from './dataPortability'
import { detectRuntime } from '../adapters/runtime'
import {
  BrowserStorageAdapter,
  SqliteStorageAdapter,
  emptyData,
  type Change,
  type StorageAdapter,
} from '../adapters/storageAdapter'
import {
  BrowserPlaintextStore,
  WindowsCredentialStore,
  migrateLegacyKey,
  type SecretStoreAdapter,
} from '../adapters/secretStore'
import { TauriHttpAdapter, ViteProxyHttpAdapter } from '../adapters/httpAdapter'
import { splitSessionAcrossMidnight, toLocalDateString } from '../domain/time'
import {
  DeepSeekClient,
  answerW1,
  answerCoachW1,
  discussSkeletonW1,
  requestThoughtChat,
  type W1Protocol,
  beginW1,
  pickW1,
  refineW1,
  refineDraftSpec,
  switchFlow,
  withMeta,
  requestExpandStage,
  requestExpandTask,
  type Skeleton,
  requestW1,
  requestW2,
  reasons,
  type W1,
  type Frame,
  type RequestSpec,
} from '../workflows'
import { confirmDraft, remember, type Draft, type Exit } from './confirmGateways'
import { TimerService } from './timerService'

interface FocusState {
  runtime: ReturnType<typeof detectRuntime>
  monotonicMs: number | null
  previewVisible: boolean
  message: string
  busy: boolean
  readClock(): Promise<void>
  showFocusPill(): Promise<void>
  hideFocusPill(): Promise<void>
  captureLastWorkWindow(delayMs?: number): Promise<void>
  restoreWorkWindow(): Promise<void>
  exitApp(): Promise<void>
}

export function createFocusStore(bridge: DesktopBridge, runtime: FocusState['runtime']) {
  return create<FocusState>((set, get) => {
    async function run(action: () => Promise<Partial<FocusState>>) {
      if (get().busy) return
      set({ busy: true })
      try {
        set(await action())
      } catch (error) {
        set({ message: String(error) })
      } finally {
        set({ busy: false })
      }
    }

    return {
      runtime,
      monotonicMs: null,
      previewVisible: false,
      message: '等待操作',
      busy: false,
      readClock: () =>
        run(async () => ({
          monotonicMs: await bridge.getMonotonicMs(),
          message: '已读取单调时钟',
        })),
      showFocusPill: () =>
        run(async () => {
          await bridge.showFocusPill()
          return { previewVisible: runtime === 'browser', message: '已显示微条' }
        }),
      hideFocusPill: () =>
        run(async () => {
          await bridge.hideFocusPill()
          return { previewVisible: false, message: '已隐藏微条' }
        }),
      captureLastWorkWindow: (delayMs = 0) =>
        run(async () => {
          if (delayMs) {
            set({ message: '请现在切到工作窗口…' })
            await new Promise((resolve) => setTimeout(resolve, delayMs))
          }
          const result = await bridge.captureLastWorkWindow()
          return { message: result.message }
        }),
      restoreWorkWindow: () =>
        run(async () => {
          const result = await bridge.restoreWorkWindow()
          return { message: result.message }
        }),
      exitApp: () =>
        run(async () => {
          await bridge.exitApp()
          return { previewVisible: false }
        }),
    }
  })
}

const runtime = detectRuntime()
export const useFocusStore = createFocusStore(bridge, runtime)

export { reasons }
export type { Draft, W1, Skeleton }
export type PlannerTab = 'tasks' | 'goals' | 'chat'
type Page = '今日焦点' | '目标清单' | '设置中心'
function locationFor(page: Page) {
  return { page, tab: page === '目标清单' ? 'plan' : 'focus' } as const
}
const initial = {
  data: emptyData(),
  composeOpen: false,
  composeMode: 'single_task' as W1['mode'],
  plannerTab: 'tasks' as PlannerTab,
  activeThreadId: null as string | null,
  thoughtSending: false,
  thoughtDraft: '',
  thoughtError: '',
  guardState: 'off' as GuardState,
  card: null as CardView | null,
  pill: null as PillView | null,
  processes: [] as string[],
  ...locationFor('今日焦点'),
  windowMaximized: false,
  tourOpen: false,
  settingsOpen: false,
  ready: false,
  error: '',
  encrypted: false,
  hasKey: false,
  seconds: 0,
  waiting: false,
  today: toLocalDateString(),
  selected: '',
  loading: false,
  flow: null as W1 | null,
  source: '',
  reason: '',
  frame: null as Frame | null,
  draft: null as Draft | null,
  refining: false,
  previousDraft: null as Draft | null,
  previousFlow: null as W1 | null,
  target: undefined as Draft['target'],
}

export function isMainPlanningBusy(
  s: Pick<typeof initial, 'loading' | 'refining' | 'flow' | 'frame' | 'draft' | 'source' | 'target'>,
) {
  return s.loading || s.refining || !!s.flow || !!s.frame || !!s.draft || !!s.source || !!s.target
}

type Handoff = { threadId: string; mode: HandoffProposal['target_mode']; accepted: boolean }

function workspace(set: (state: Partial<typeof initial>) => void, get: () => typeof initial) {
  let db: StorageAdapter, secrets: SecretStoreAdapter, timer: TimerService, client: DeepSeekClient
  let guard: DistractionGuardController
  const windows = new WindowSync()
  let windowSession = 0
  let unlistenMaximized: (() => void) | undefined
  async function watchMaximized(session: number) {
    if (session !== windowSession || unlistenMaximized) return
    let changed = false
    const off = await bridge.onWindowMaximizedChange((windowMaximized) => {
      changed = true
      if (session === windowSession) set({ windowMaximized })
    })
    if (session !== windowSession) return off()
    unlistenMaximized = off
    const windowMaximized = await bridge.isWindowMaximized()
    if (session === windowSession && !changed) set({ windowMaximized })
  }
  let serial = Promise.resolve()
  let mainAbort: AbortController | null = null
  type ThoughtSend = {
    id: string
    text: string
    controller: AbortController
    isNew: boolean
    committed?: boolean
    rollback?: () => Promise<void>
    reverting?: Promise<void>
  }
  let sending: ThoughtSend | null = null
  let cardRequest: { view: CardState; controller: AbortController } | null = null
  let generation = 0,
    revoked = false
  function enqueueResult<T>(action: () => Promise<T>) {
    const result = serial.then(action)
    serial = result.then(() => {}, () => {})
    return result
  }
  function enqueue(action: () => Promise<void>) {
    return enqueueResult(action).catch((error) => set({ error: String(error) }))
  }
  let pillNotice: { id: string; message: string } | undefined
  let noticeTimer: ReturnType<typeof setTimeout> | undefined
  function clearNotice() {
    clearTimeout(noticeTimer)
    noticeTimer = undefined
    pillNotice = undefined
  }
  function showNotice(id: string, message: string) {
    clearNotice()
    set({ error: message })
    pillNotice = { id, message }
    noticeTimer = setTimeout(() => {
      clearNotice()
      void enqueue(() => publish())
    }, 6000)
  }
  async function publish(force = false) {
    if (cardRequest && guard.card !== cardRequest.view) {
      cardRequest.controller.abort()
      cardRequest = null
    }
    const { theme } = get().data.settings
    const id = timer.current?.micro_step_id
    const step = get().data.micro_steps.find((s) => s.id === id)
    if (pillNotice && (timer.waiting || pillNotice.id !== step?.id)) clearNotice()
    const pill =
      step && !timer.waiting
        ? {
            id: step.id,
            title: step.title,
            seconds: progress(get()).duration(step.id),
            theme,
            notice: pillNotice?.message,
          }
        : null
    const card = guard.card ? { ...guard.card, theme } : null
    set({ guardState: guard.state, card, pill, ...(card && { tourOpen: false }) })
    await windows.publish(pill, card, force)
  }
  async function refresh() {
    const data = await db.load()
    data.settings.api_key = null
    await guard.sync(data)
    set({
      data, seconds: timer.seconds, waiting: timer.waiting, today: toLocalDateString(),
      ...(timer.waiting && { tourOpen: false }),
    })
    await publish()
  }
  function mutate(action: () => Promise<void>, internal = false) {
    return enqueue(async () => {
      if (guard.locked && !internal) return set({ error: '请先在拉回卡上选择下一步' })
      set({ error: '' })
      try {
        await action()
      } finally {
        await refresh()
      }
    })
  }
  function stopMain() {
    generation++
    mainAbort?.abort()
    mainAbort = null
  }
  function cancelRefine() {
    if (!get().refining) return
    if (get().frame?.type === 'skeleton_card' && get().flow?.pendingSkeleton) return returnToPendingSkeleton()
    stopMain()
    set({ refining: false, loading: false })
  }
  function returnToPendingSkeleton() {
    const { flow } = get()
    if (flow?.stage !== 'discussing_skeleton' || !flow.pendingSkeleton) return
    stopMain()
    set({
      frame: flow.pendingSkeleton,
      flow: { ...flow, stage: 'diagnosing', pendingSkeleton: undefined },
      loading: false,
      refining: false,
      error: '',
    })
  }
  function cancel() {
    stopMain()
    set({
      composeOpen: false,
      loading: false,
      refining: false,
      previousDraft: null,
      previousFlow: null,
      flow: null,
      source: '',
      reason: '',
      frame: null,
      draft: null,
      target: undefined,
      error: '',
    })
  }
  async function ask(
    spec: RequestSpec,
    flow: W1 | null,
    {
      source = '',
      target,
      revision,
      handoff,
      reason,
    }: {
      source?: string
      target?: Draft['target']
      handoff?: Handoff
      revision?: { snapshot: Draft; feedback: string }
      reason?: string
    } = {},
  ) {
    if (get().loading) return
    const token = ++generation
    const controller = new AbortController()
    mainAbort = controller
    const previousFlow = revision ? structuredClone(flow) : null
    const pending = flow?.stage === 'discussing_skeleton' ? flow.pendingSkeleton : undefined
    const discussing = pending && get().frame?.type === 'skeleton_card'
    set({
      loading: true,
      refining: !!revision || !!pending,
      // Commit the discussion text only on success; a cancelled edit must not steer the next request.
      ...(discussing && { flow: { ...get().flow!, stage: 'discussing_skeleton', pendingSkeleton: pending }, frame: pending }),
      error: '',
      source,
      target,
      ...(revision ? { draft: revision.snapshot } : { previousDraft: null, previousFlow: null }),
    })
    try {
      const key = handoff
        ? await enqueueResult(async () => chatKey((await db.load()).settings.disclosure_accepted))
        : await secrets.get()
      if (token !== generation) return
      const frame = await client.run(spec, key ?? '', controller.signal)
      if (token !== generation) return
      if (flow) {
        flow = withMeta({ ...flow, explicitBudgetMin: spec.explicitBudgetMin }, frame)
        if (revision) flow.refineHistory = [...flow.refineHistory, revision.feedback].slice(-3)
      }
      const draft =
        frame.type === 'action_card' || frame.type === 'split_card' || frame.type === 'goal_detail_card'
          ? {
              id: crypto.randomUUID(),
              card: frame,
              source,
              reason,
              mode: spec.mode,
              skeleton: flow?.skeleton,
              target,
            }
          : null
      const result = { frame, draft, flow, previousDraft: revision?.snapshot ?? null, previousFlow }
      if (!handoff) return set(result)
      if (token !== generation) return
      await enqueueResult(async () => {
        const thread = (await db.load()).thought_threads.find((t) => t.id === handoff.threadId)
        if (token !== generation) return
        if (!thread) throw new Error('聊天会话已删除')
        if (guard.locked || get().waiting) throw new Error('请先处理当前计时')
        const updated = { ...thread, handed_off_to: handoff.mode, updated_at: Date.now() }
        if (token !== generation) return
        await db.write('upsert_thought_thread', updated)
        // A dispatched SQLite write cannot be aborted. Undo it before releasing the queue.
        if (token !== generation) {
          await db.write('upsert_thought_thread', thread)
          return
        }
        const data = get().data
        const threads = [updated, ...data.thought_threads.filter((t) => t.id !== updated.id)]
        handoff.accepted = true
        set({
          ...result, data: { ...data, thought_threads: threads },
          ...locationFor('今日焦点'), settingsOpen: false, composeOpen: true, composeMode: handoff.mode, thoughtError: '',
        })
      })
    } catch (error) {
      if (token !== generation) return
      if (discussing) returnToPendingSkeleton()
      set({
        ...(handoff ? { thoughtError: String(error) } : { error: String(error) }),
        ...(!revision && !get().draft && { target: undefined }),
      })
    } finally {
      if (token === generation) {
        mainAbort = null
        set({ loading: false, refining: false })
      }
    }
  }
  async function refineDraft(editedCard: Draft['card'], feedback: string) {
    const { draft, target, data, flow, loading } = get()
    if (
      !draft ||
      draft.pending ||
      loading ||
      !feedback.trim() ||
      editedCard.type === 'split_card' ||
      editedCard.type !== draft.card.type ||
      (!flow && !target)
    )
      return
    const context = flow
      ? { flow }
      : {
          flow: null,
          goal: data.goals.find((g) => g.id === target!.goal_id)!,
          stage: data.stages.find((s) => s.id === target!.stage_id),
          task: data.tasks.find((t) => t.id === target!.task_id),
        }
    const snapshot = { ...draft, card: structuredClone(editedCard) }
    const spec = refineDraftSpec(
      context,
      editedCard,
      feedback,
      { ...prefs(), step_mode: draft.mode },
      data.ai_memories,
    )
    await ask(spec, flow, { target, revision: { snapshot, feedback } })
  }
  function undoRefine() {
    const { previousDraft, previousFlow, loading } = get()
    if (!previousDraft || loading) return
    set({
      draft: { ...previousDraft, id: crypto.randomUUID() },
      frame: previousDraft.card,
      flow: previousFlow,
      previousFlow: null,
      previousDraft: null,
      error: '',
    })
  }
  async function boost(id: string) {
    const group = get().data.micro_steps.find((s) => s.id === id)?.split_group_id
    if (group)
      await db
        .write('boost_ai_memory_by_split_group', { split_group_id: group, at: Date.now() })
        .catch(() => {})
  }
  const prefs = () => get().data.execution_preferences
  function advance(flow: W1, skip = false, handoff?: Handoff) {
    return ask(requestW1(flow, skip, prefs(), get().data.ai_memories), flow, { handoff })
  }
  function submitWidgetResponse(summaryText: string, structuredPayload?: Record<string, unknown>, forcePlan = false) {
    const { flow, frame, loading } = get()
    if (!flow || loading) return
    if (frame?.type === 'question') return advance(answerW1(flow, frame.question, summaryText), forcePlan)
    if (frame?.type === 'coach_turn') return advance(answerCoachW1(flow, summaryText, structuredPayload), forcePlan)
  }
  function discussSkeleton(editedSkeleton: Skeleton, message: string) {
    const { flow, frame, loading } = get()
    if (loading || flow?.protocol !== 'v2' || frame?.type !== 'skeleton_card' || !message.trim()) return
    return advance(discussSkeletonW1(flow, editedSkeleton, message.trim()))
  }
  async function savePreferences(next: ExecutionPreferences) {
    if (
      next.habits.length > 3 ||
      next.habits.some((h) => h.length > 50) ||
      Object.values(next.resistance).some((n) => !Number.isSafeInteger(n) || n < 0)
    )
      throw new Error('请检查执行偏好')
    await db.write('save_execution_preferences', next)
    set({ data: { ...get().data, execution_preferences: next } })
  }
  async function count(key: string) {
    const p = prefs()
    await savePreferences({ ...p, resistance: { ...p.resistance, [key]: (p.resistance[key] ?? 0) + 1 } })
  }
  function stopThought(discard: boolean) {
    const pending = sending
    if (!pending || (!discard && pending.committed)) return
    sending = null
    pending.controller.abort()
    if (!discard && pending.rollback) pending.reverting = enqueue(pending.rollback)
    const active = get().activeThreadId === pending.id
    set({
      thoughtSending: false,
      ...(active && pending.isNew && { activeThreadId: null }),
      ...(!discard && active && { thoughtDraft: pending.text }),
    })
  }
  function cancelThoughtSend() {
    stopThought(false)
  }
  function resetThoughts() {
    stopThought(true)
    set({ activeThreadId: null, thoughtError: '', thoughtDraft: '', composeOpen: false })
  }
  function newThoughtThread() {
    // Allocate on the first message so opening a blank chat cannot evict an old thread.
    set({ activeThreadId: null, thoughtError: '', thoughtDraft: '' })
  }
  async function deleteThoughtThread(id: string) {
    if (sending?.id === id) stopThought(true)
    if (get().activeThreadId === id) newThoughtThread()
    try {
      await enqueueResult(async () => {
        await db.write('delete_thought_thread', { id })
        await refresh()
      })
    } catch (error) {
      set({ thoughtError: String(error) })
    }
  }
  function appendMessage(thread: ThoughtThread, message: ThoughtMessage): ThoughtThread {
    return { ...thread, updated_at: message.created_at, messages: [...thread.messages, message].slice(-40) }
  }
  async function chatKey(accepted: boolean) {
    if (!accepted || revoked) throw new Error('请先在设置中心同意联网披露')
    const key = await secrets.get()
    if (!key?.trim()) throw new Error('请先在设置中心保存 DeepSeek API Key')
    return key
  }
  async function sendThought(text: string, widgetSummary?: string, origin: 'chat' | 'home' | 'planning' = 'chat'): Promise<boolean> {
    if (sending) return false
    const fromHome = origin !== 'chat'
    const planningToken = generation
    const content = [text.trim(), widgetSummary?.trim()].filter(Boolean).join('\n')
    if (!content) return false
    const sensitive = '聊天不能包含密钥、密码等敏感凭据'
    if (hasSensitiveCredential(content)) {
      set(fromHome ? { error: sensitive } : { thoughtError: sensitive })
      return false
    }
    const selected = fromHome ? null : get().activeThreadId
    const id = selected ?? crypto.randomUUID()
    const pending: ThoughtSend = { id, text, controller: new AbortController(), isNew: !selected }
    sending = pending
    set({ thoughtSending: true, thoughtError: '' })
    let opened = !fromHome
    try {
      const prepared = await enqueueResult(async () => {
        const data = await db.load()
        const key = await chatKey(data.settings.disclosure_accepted)
        if (sending !== pending) return
        if (revoked) throw new Error('请先在设置中心同意联网披露')
        const now = Date.now()
        const current = selected
          ? data.thought_threads.find((t) => t.id === id)
          : { id, title: content.slice(0, 24), messages: [], created_at: now, updated_at: now }
        if (!current) throw new Error('聊天会话已删除')
        if (origin === 'planning') {
          if (generation !== planningToken) return
          cancel()
        }
        opened = true
        set({
          activeThreadId: id, thoughtDraft: text,
          ...(fromHome && {
            ...locationFor('目标清单'), plannerTab: 'chat', composeOpen: false,
            composeMode: 'brain_dump', settingsOpen: false, error: '',
          }),
        })
        if (sending !== pending) return
        const userId = crypto.randomUUID()
        const assistantId = crypto.randomUUID()
        const thread = appendMessage(current, { id: userId, role: 'user', content, created_at: now })
        const evicted = !selected && data.thought_threads.length === 20 ? data.thought_threads.at(-1) : undefined
        pending.rollback = async () => {
          const saved = (await db.load()).thought_threads.find((t) => t.id === id)
          const lastId = saved?.messages.at(-1)?.id
          if (lastId === userId || lastId === assistantId) {
            if (selected) await db.write('upsert_thought_thread', current)
            else {
              await db.write('delete_thought_thread', { id })
              if (evicted) await db.write('upsert_thought_thread', evicted)
            }
          }
          await refresh()
        }
        await db.write('upsert_thought_thread', thread)
        await refresh()
        return { thread, key, userId, assistantId }
      })
      if (!prepared || sending !== pending) return false
      const spec = requestThoughtChat(prepared.thread.messages, prefs(), get().data.ai_memories)
      // DeepSeekClient awaits its own queued log write. Never hold the queue across this call.
      const frame = await client.run(spec, prepared.key, pending.controller.signal)
      if (sending !== pending || frame.type !== 'thought_reply') return false
      return await enqueueResult(async () => {
        const current = (await db.load()).thought_threads.find((t) => t.id === id)
        if (sending !== pending || !current || current.messages.at(-1)?.id !== prepared.userId) return false
        const next = appendMessage(current, {
          id: prepared.assistantId, role: 'assistant', content: frame.reply,
          widgets: frame.widgets, handoff_proposal: frame.handoff_proposal, created_at: Date.now(),
        })
        await db.write('upsert_thought_thread', next)
        if (sending !== pending) return false
        pending.committed = true
        pending.rollback = undefined
        if (get().thoughtDraft === text) set({ thoughtDraft: '' })
        const note = frame.memory_note
        if (note && note.scope !== 'goal') {
          const exists = (await db.load()).thought_threads.some((t) => t.id === id)
          if (sending === pending && exists) await remember(db, note).catch(() => {})
        }
        await refresh()
        return sending === pending
      })
    } catch (error) {
      if (sending === pending) {
        if (!opened) set({ error: String(error) })
        else if (get().activeThreadId === id || !selected) set({ thoughtError: String(error) })
      }
      return false
    } finally {
      if (sending === pending) {
        if (pending.rollback) stopThought(false)
        else {
          sending = null
          set({ thoughtSending: false })
        }
      }
      await pending.reverting
    }
  }
  function sendThoughtMessage(text: string, widgetSummary?: string): Promise<boolean> {
    return sendThought(text, widgetSummary)
  }
  async function startThoughtFromHome(initialText: string): Promise<boolean> {
    if (get().refining) return false
    return sendThought(initialText, undefined, 'home')
  }
  async function switchToThoughtChat(extraText = '') {
    const { flow, frame, thoughtSending, draft, source, target } = get()
    if (draft || source || target) return
    if (flow && (flow.stage === 'discussing_skeleton' || (frame?.type !== 'coach_turn' && frame?.type !== 'question'))) return
    if (thoughtSending) return set({ error: '请先等待聊天回复或取消发送' })
    const history = (flow?.history ?? []).map((entry) => {
      if (!entry.startsWith('{')) return entry
      try {
        const parsed = JSON.parse(entry)
        if (parsed.structuredPayload && typeof parsed.summaryText === 'string' && parsed.summaryText.trim())
          return parsed.summaryText
      } catch {
        // Free-form user text can also start with a brace.
      }
      return entry
    })
    const lines = [...history, extraText].map((line) => line.trim()).filter(Boolean)
    if (hasSensitiveCredential(lines)) return set({ error: '请移除敏感凭据后再转入聊天' })
    const summary = lines.join('\n')
    if (summary) return sendThought(summary, undefined, 'planning')
    cancel()
    newThoughtThread()
    set({ ...locationFor('目标清单'), plannerTab: 'chat', composeMode: 'brain_dump', settingsOpen: false })
  }
  async function acceptHandoff(threadId: string, proposal: HandoffProposal, protocol: W1Protocol = 'v2') {
    const busy = () => isMainPlanningBusy(get()) || guard.locked || get().waiting || get().thoughtSending
    const blocked = '请先完成或取消当前规划草案，再转入新规划'
    if (busy()) {
      set({ thoughtError: blocked })
      return false
    }
    if (hasSensitiveCredential(proposal)) {
      set({ thoughtError: '交接内容不能包含敏感凭据' })
      return false
    }
    const { target_mode, carried_context } = proposal
    if (!get().data.thought_threads.some((t) => t.id === threadId)) {
      set({ thoughtError: '聊天会话已删除' })
      return false
    }
    const flow = beginW1(target_mode, carried_context, prefs().step_mode, protocol, carried_context)
    const handoff = { threadId, mode: target_mode, accepted: false }
    await advance(flow, false, handoff)
    return handoff.accepted
  }
  function splitSpec(id: string, reason: string) {
    const { data } = get()
    const step = data.micro_steps.find((s) => s.id === id && !s.is_deleted)!
    const task = data.tasks.find((t) => t.id === step.task_id)!
    return requestW2(
      task,
      step,
      reason,
      prefs(),
      data.goals.find((g) => g.id === task.goal_id),
      data.ai_memories,
    )
  }
  async function askCard(view: CardState, reason = '') {
    if (view.loading || view.draft) return
    const spec = splitSpec(view.id, reason)
    if (!spec) return
    cardRequest?.controller.abort()
    const controller = new AbortController()
    cardRequest = { view, controller }
    view.loading = true
    view.error = ''
    try {
      const key = await secrets.get()
      if (guard.card !== view || controller.signal.aborted) return
      const frame = await client.run(spec, key ?? '', controller.signal)
      if (guard.card === view && frame.type === 'split_card')
        view.draft = { id: crypto.randomUUID(), source: view.id, reason, mode: spec.mode, card: frame }
    } catch (e) {
      if (!controller.signal.aborted && guard.card === view) view.error = String(e)
    } finally {
      if (cardRequest?.controller === controller) cardRequest = null
      view.loading = false
      if (guard.card === view) void enqueue(() => publish())
    }
  }
  function cardIntent(p: CardIntent) {
    return mutate(async () => {
      const view = guard.card
      if (!view || view.token !== p.token) return
      try {
        if (p.action === 'confirm') {
          if (!view.draft || p.card?.type !== 'split_card') return
          view.draft.card = { ...p.card, memory_note: view.draft.card.memory_note }
          const id = await confirmDraft(db, timer, view.draft, 'start', true)
          if (!id) return
          if (get().source === view.id) cancel()
          await guard.reset()
          set({ selected: id, ...locationFor('今日焦点') })
          await windows.publish(null, null)
          await bridge.openMain()
        } else if (p.action === 'ask' || p.action === 'reason') {
          if (view.mode !== 'split' || view.loading || view.draft) return
          const reason = reasons.find((r) => p.reason?.startsWith(r))
          if (reason && view.reason !== reason) {
            await count(reason)
            view.reason = reason
          }
          if (p.action === 'ask') void askCard(view, p.reason)
        } else {
          if (p.action === 'cancel') cardRequest?.controller.abort()
          const notice = await guard.choose(get().data, p.action)
          if (notice) showNotice(view.id, notice)
          if (p.action === 'stuck' && view.mode === 'choice' && guard.card?.mode === 'split') {
            await count('走神拉回后卡住')
            void askCard(guard.card)
          }
        }
      } catch (e) {
        view.error = String(e)
      }
    }, true)
  }
  function configure(settings: Partial<GuardSettings>) {
    return mutate(() => db.write('save_settings', settings), true)
  }
  async function completeOnboarding() {
    let saved = false
    await mutate(async () => {
      await db.write('save_settings', { onboarding_completed: true })
      saved = true
    })
    return saved
  }
  async function connect() {
    await listenMain({
      ready: () => enqueue(() => publish(true)),
      detected: (e) => mutate(() => guard.detected(get().data, e), true),
      idle: (e) => mutate(() => guard.idle(e), true),
      returned: (token) => mutate(async () => guard.returned(get().data, token), true),
      tray: () => configure({ guard_enabled_default: !get().data.settings.guard_enabled_default }),
      close: () => guard.card && cardIntent({ token: guard.card.token, action: 'cancel' }),
      card: cardIntent,
      pill: (p) =>
        mutate(async () => {
          if (timer.current?.micro_step_id !== p.id || timer.waiting) return
          if (p.action === 'main') return bridge.openMain()
          if (p.action === 'stuck') {
            await count('普通卡住')
            await guard.split(get().data, p.id)
            if (guard.card) void askCard(guard.card)
          } else if (p.action === 'pause' || p.action === 'complete') {
            if (get().source === p.id) cancel()
            await timer.pause(p.action === 'complete')
            if (p.action === 'complete') await boost(p.id)
            set({ selected: p.action === 'pause' ? p.id : '' })
          }
        }),
    })
  }
  return {
    ...initial,
    configure,
    submitWidgetResponse,
    discussSkeleton,
    returnToPendingSkeleton,
    switchToThoughtChat,
    startThoughtFromHome,
    sendThoughtMessage,
    setThoughtDraft: (thoughtDraft: string) => set({ thoughtDraft }),
    cancelThoughtSend,
    newThoughtThread,
    selectThoughtThread(id: string) {
      if (get().data.thought_threads.some((thread) => thread.id === id))
        set({ activeThreadId: id, thoughtError: '' })
    },
    deleteThoughtThread,
    acceptHandoff,
    openNewPlanning(mode?: W1['mode']) {
      const s = get()
      if (isMainPlanningBusy(s) || guard.locked || s.waiting) {
        set({ error: '请先完成或取消当前规划，再开启新规划' })
        return false
      }
      set({
        ...locationFor('今日焦点'), settingsOpen: false,
        composeOpen: true, composeMode: mode ?? s.composeMode, error: '',
      })
      return true
    },
    closeNewPlanning: () => set({ composeOpen: false }),
    setPlannerTab(plannerTab: PlannerTab) {
      if (!get().refining) set({ plannerTab })
    },
    openPlanner(plannerTab: PlannerTab) {
      if (!get().refining) set({ ...locationFor('目标清单'), plannerTab, settingsOpen: false })
    },
    refineDraft,
    cancelRefine,
    undoRefine,
    async upsertMemory(entry: AiMemoryEntry) {
      if (hasSensitiveCredential(entry)) {
        const error = 'AI 记忆不能包含密钥、密码等敏感凭据'
        set({ error })
        throw new Error(error)
      }
      return mutate(() => db.write('upsert_ai_memory', { ...entry, updated_at: Date.now() }), true)
    },
    deleteMemory: (id: string) => mutate(() => db.write('delete_ai_memory', { id }), true),
    clearMemories: (scope?: MemoryScope) => mutate(() => db.write('clear_ai_memories', { scope }), true),
    savePreferences: (patch: Partial<ExecutionPreferences>) =>
      mutate(() => savePreferences({ ...prefs(), ...patch }), true),
    clearPreferences: () => mutate(() => savePreferences(emptyData().execution_preferences), true),
    listProcesses: () => enqueue(async () => set({ processes: await bridge.processes() })),
    completeOnboarding,
    openTour() {
      const s = get()
      const { waiting, data, card, guardState } = s
      if (
        isMainPlanningBusy(s) || s.composeOpen || s.thoughtSending ||
        waiting || data.active_timer_state || card || guardState === 'idle_paused'
      ) {
        set({ error: '请先完成或暂停当前操作，再查看使用引导' })
        return false
      }
      set({ settingsOpen: false, ...locationFor('今日焦点'), tourOpen: true, error: '' })
      return true
    },
    async closeTour(markDone = false) {
      if (markDone && !get().data.settings.onboarding_completed && !(await completeOnboarding())) return
      set({ tourOpen: false })
    },
    backup: () =>
      enqueue(async () => {
        await timer.tick()
        const json = exportData(await db.load(), timer.seconds)
        const link = document.createElement('a')
        link.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
        link.download = 'FocusOS-' + toLocalDateString() + '.json'
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 1000)
      }),
    restore(text: string) {
      return mutate(async () => {
        const backup = parseBackup(text)
        try {
          await secrets.clear()
        } catch {
          throw new Error('无法清除旧 API Key，已中止导入，原数据未覆盖。请检查凭据存储后重试。')
        }
        set({ hasKey: false })
        resetThoughts()
        cancel()
        await guard.reset()
        await db.write('import_data', backup)
        revoked = true
        await timer.recover()
        set({ selected: '', error: '已导入。请重新配置 API Key 并确认联网披露。' })
      })
    },
    init() {
      const session = windowSession
      return enqueue(async () => {
        await watchMaximized(session).catch((error) => set({ error: String(error) }))
        if (get().ready) return
        db = desktop ? new SqliteStorageAdapter() : new BrowserStorageAdapter()
        secrets = desktop ? new WindowsCredentialStore() : new BrowserPlaintextStore()
        let hasKey = false
        try {
          if (desktop) await migrateLegacyKey(db, secrets)
          hasKey = !!(await secrets.get())
        } catch (error) {
          set({ error: '凭据服务不可用，本地任务仍可使用。' + String(error) })
        }
        timer = new TimerService(db, bridge)
        client = new DeepSeekClient({
          http: desktop ? new TauriHttpAdapter() : new ViteProxyHttpAdapter(),
          isDisclosureAccepted: async () => {
            const accepted = (await db.load()).settings.disclosure_accepted
            return accepted && !revoked
          },
          log: (entry) =>
            enqueue(async () => {
              await db.write('append_debug_log', entry)
              await refresh()
            }),
        })
        guard = new DistractionGuardController(timer, bridge)
        await guard.reset()
        await timer.recover()
        await connect()
        await refresh()
        if (desktop) await publish(true)
        const { data, waiting, card, guardState } = get()
        const tourOpen =
          !data.settings.onboarding_completed &&
          !data.goals.length && !data.stages.length && !data.tasks.length && !data.micro_steps.length &&
          !waiting && !data.active_timer_state && !card && guardState !== 'idle_paused'
        set({ ready: true, encrypted: secrets.isEncrypted, hasKey, tourOpen })
      })
    },
    dispose() {
      windowSession++
      unlistenMaximized?.()
      unlistenMaximized = undefined
    },
    tick: () =>
      enqueue(async () => {
        if (!get().ready) return
        await timer.tick()
        const today = toLocalDateString()
        const card = guard.card
        await guard.tick(get().data)
        if (timer.seconds !== get().seconds || today !== get().today || guard.card !== card) {
          set({ seconds: timer.seconds, today })
          await publish()
        }
      }),
    minimizeWindow: () => bridge.minimizeWindow(),
    toggleMaximizeWindow: () => bridge.toggleMaximizeWindow(),
    hideMainWindow: () => bridge.hideMainWindow(),
    setSettingsOpen: (settingsOpen: boolean) => set({ settingsOpen }),
    navigate(page: Page) {
      const s = get()
      if (!s.refining) set({
        ...locationFor(page), settingsOpen: page === '设置中心',
        ...(page !== '今日焦点' && s.composeOpen && !isMainPlanningBusy(s) && { composeOpen: false }),
      })
    },
    dismiss: () => set({ error: '' }),

    quickStart: (title: string) =>
      mutate(async () => {
        if (!title.trim()) throw new Error('请输入任务标题')
        if (timer.current) throw new Error('请先暂停当前计时')
        if (isMainPlanningBusy(get())) throw new Error('请先完成或取消当前草案')
        const stepId = crypto.randomUUID()
        await db.write('quick_start', {
          task_id: crypto.randomUUID(),
          step_id: stepId,
          title: title.trim(),
          est_minutes: 3,
        })
        await timer.start(stepId)
        set({ ...locationFor('今日焦点'), selected: stepId, composeOpen: false })
      }),
    start: (id: string) =>
      mutate(async () => {
        if (isMainPlanningBusy(get())) throw new Error('请先完成或取消当前规划，再开始计时')
        await timer.start(id)
        set({ ...locationFor('今日焦点'), selected: id, composeOpen: false })
      }),
    pause: () => mutate(() => timer.pause()),
    complete: (id: string) =>
      mutate(async () => {
        if (timer.current?.micro_step_id === id) await timer.pause(true)
        else await db.write('change', { kind: 'complete', id, at: Date.now() })
        await boost(id)
        set({ selected: '' })
      }),
    change: (p: Change) =>
      mutate(async () => {
        if (p.kind === 'delete' && timer.current?.micro_step_id === p.id) await timer.pause()
        if (p.kind === 'delete_parent') {
          const { data, source, target } = get()
          const children = new Set(
            data.tasks
              .filter(
                (t) => (p.parent === 'goal' ? t.goal_id : p.parent === 'stage' ? t.stage_id : t.id) === p.id,
              )
              .map((t) => t.id),
          )
          const inside = (id?: string) => data.micro_steps.some((s) => s.id === id && children.has(s.task_id))
          if (inside(timer.current?.micro_step_id)) {
            await timer.pause()
            await guard.reset()
          }
          if (inside(source) || target?.[`${p.parent}_id`] === p.id) cancel()
          if (inside(get().selected)) set({ selected: '' })
        }
        await db.write('change', p)
        if (p.kind === 'complete') await boost(p.id)
      }),
    add: (id: string, title: string) =>
      mutate(() =>
        db.write('change', { kind: 'add', id, step: { id: crypto.randomUUID(), title, est_minutes: 5 } }),
      ),
    saveKey: (key: string) =>
      mutate(async () => {
        if (key) await secrets.set(key)
        else await secrets.clear()
        if (desktop) await db.write('clear_plaintext_api_key')
        set({ hasKey: !!key })
      }, true),
    consent: (value: boolean) => {
      if (!value) revoked = true
      return mutate(async () => {
        await db.write('save_settings', { disclosure_accepted: value })
        revoked = !value
      }, true)
    },
    clearLogs: () => mutate(() => db.write('clear_debug_logs')),
    clear() {
      return mutate(async () => {
        resetThoughts()
        cancel()
        await guard.reset()
        await timer.clear()
        set({ selected: '' })
      })
    },
    cancel,
    begin(mode: W1['mode'], input: string, pace: W1['pace'] = prefs().step_mode, protocol: W1Protocol = 'v2') {
      if (get().loading) return Promise.resolve()
      set({ composeMode: mode })
      return advance(beginW1(mode, input, pace, protocol))
    },
    answer: (answer: string, skip = false) => submitWidgetResponse(answer, undefined, skip),
    refine: (skeleton: Skeleton) => {
      const { flow, frame } = get()
      if (flow && frame?.type === 'skeleton_card') return advance(refineW1(flow, skeleton))
    },
    switchFlow: (answer: string, mode: W1['mode']) => {
      const { flow, frame } = get()
      if (!flow || (frame?.type !== 'question' && frame?.type !== 'coach_turn')) return
      const next = frame.type === 'question' ? answerW1(flow, frame.question, answer) : answerCoachW1(flow, answer)
      return advance(switchFlow(next, mode))
    },
    pick: async (item: string, mode: 'single_task' | 'long_term_goal') => {
      const { flow, frame, loading } = get()
      if (!flow || loading || frame?.type !== 'brain_dump_pick') return
      const note = frame.memory_note
      if (note)
        void enqueue(async () => {
          await remember(db, { ...note, scope: 'reflection' }).catch(() => {})
          await refresh()
        })
      await advance(pickW1(flow, item, mode))
    },
    expand: (goal_id: string, stage_id: string, task_id?: string) => {
      const { data } = get()
      if (guard.locked || get().waiting) return set({ error: '请先处理当前计时' })
      if (isMainPlanningBusy(get())) return set({ error: '请先完成或取消当前草案' })
      const goal = data.goals.find((g) => g.id === goal_id)!
      const stage = data.stages.find((s) => s.id === stage_id)
      const spec = task_id
        ? requestExpandTask(goal, stage, data.tasks.find((t) => t.id === task_id)!, prefs(), data.ai_memories)
        : requestExpandStage(goal, stage!, data.stages, prefs(), data.ai_memories)
      return ask(spec, null, { target: { goal_id, stage_id, task_id } })
    },
    chooseReason: (reason: string) =>
      enqueue(async () => {
        if (!get().source || get().reason === reason || !reasons.includes(reason)) return
        await count(reason)
        set({ reason })
      }),
    split: async (id: string, reason = '') => {
      let request: Promise<void> | undefined
      await enqueue(async () => {
        const { data, loading, source, target } = get()
        if (loading || guard.locked || target || !data.micro_steps.some((s) => s.id === id && !s.is_deleted))
          return
        const choice = reasons.find((r) => reason.startsWith(r))
        if (choice && get().reason !== choice) {
          await count(choice)
          set({ reason: choice })
        } else if (!reason && source !== id) await count('普通卡住')
        const spec = splitSpec(id, reason)
        if (spec) request = ask(spec, null, { source: id, reason })
        else set({ source: id, error: '' })
      })
      await request
    },
    confirm: (draft: Draft, exit?: Exit, editedCard?: Draft['card']) => {
      if (get().draft !== draft) return Promise.resolve()
      stopMain()
      set({ loading: false, refining: false })
      return mutate(async () => {
        if (get().draft !== draft) return
        if (editedCard && editedCard.type === draft.card.type)
          draft.card = { ...editedCard, memory_note: draft.card.memory_note }
        try {
          const id = await confirmDraft(db, timer, draft, exit)
          if (id)
            set({
              ...locationFor(exit === 'later' ? '目标清单' : '今日焦点'),
              ...(exit === 'later' && {
                plannerTab: draft.card.type === 'goal_detail_card' || draft.target ? 'goals' : 'tasks',
              }),
              selected: exit === 'later' ? '' : id,
            })
        } finally {
          if (draft.committed) cancel()
        }
      })
    },
  }
}

export const useWorkspace = create<ReturnType<typeof workspace>>(workspace)

export function progress({ data, seconds, today }: typeof initial) {
  const active = data.active_timer_state
  const live = active ? splitSessionAcrossMidnight(active.micro_step_id, active.started_at_wall, seconds) : []
  const ledger = data.step_sessions.filter((s) => !s.deducted_for_distraction)
  const duration = (id?: string) =>
    [...ledger, ...live].reduce(
      (total, s) => total + ((id ? s.micro_step_id === id : s.local_date === today) ? s.duration_sec : 0),
      0,
    )
  const done = data.micro_steps.filter(
    (s) => s.completed_at != null && toLocalDateString(s.completed_at) === today,
  ).length
  return { duration, done }
}
