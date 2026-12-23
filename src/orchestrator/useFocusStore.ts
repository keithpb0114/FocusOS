import { create } from 'zustand'
import { homeTriageController } from './homeTriageController'
import { checkTaskText, effectiveProgressState, isEligibleHomeTask, selectHomeCandidates, taskContinuationSnapshot, taskMessages } from '../domain/taskContinuity'
import type { TaskOutlineItem, TaskContinuationSnapshot } from '../domain/entities'
import type { ContextDrop, ContextSourceMeta, ContextTarget, LibraryEdit } from '../domain/context'
import { resolveStepBounds, type ProfilePatch, type UserProfile } from '../domain/entities'
import { planHealth, taskSnapshot, goalSnapshot, type PlanHealthSignal } from '../domain/planHealth'
import { BrowserContextBridge, TauriContextBridge } from '../adapters/contextBridge'
import { harnessOptions, type HarnessBinding } from './harnessHost'
import type { HandoffProposal } from '../domain/widgets'
import { isEphemeralStancePayload, makeStance, type StanceContext } from '../domain/threadStance'
import { hasSensitiveCredential, redactLocalPaths } from '../domain/memoryPrivacy'
import type { DesktopBridge } from '../adapters/desktopBridge'
import type {
  AiMemoryEntry,
  MemoryScope,
  ExecutionPreferences,
  GuardSettings,
  ThoughtMessage,
  ThoughtThread,
  DialogueStanceMode,
} from '../domain/entities'
import {
  DistractionGuardController,
  type CardIntent,
  type CardState,
  type CardView,
  type GuardState,
  type PillView,
  type PillIntent,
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
  profilePatchSchema,
  consolidationCardSchema,
  consolidationSnapshot,
  validConsolidationOps,
  memoryMergeSchema,
  weeklyConsolidationDue,
  requestConsolidation,
  checkpointW1,
  restoreW1,
  restoreCorrections,
  correctBelief,
  requestReplanGoal,
  requestReplanTask,
  TOTAL_BUDGET_MS,
  type HarnessTraceEntry,
  type HarnessActivity,
  answerW1,
  answerCoachW1,
  discussSkeletonW1,
  requestThoughtChat,
  requestTaskContinue,
  type TaskProposal,
  type HomeSuggestion,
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
import {
  confirmDraft,
  continuationTask, continuationCommand, confirmTaskContinueProposal, type TaskContinueDraft,
  remember,
  confirmReplanDraft,
  confirmReplanTaskDraft,
  confirmKeepCurrentPlan,
  type ReplanDraft,
  type ReplanTaskDraft,
  type Draft,
  type Exit,
} from './confirmGateways'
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
export type {
  TaskContinueDraft, TaskProposal, HomeSuggestion,
  Draft,
  W1,
  Skeleton,
  ReplanDraft,
  ReplanTaskDraft,
  PlanHealthSignal,
  ContextTarget,
  ContextSourceMeta,
  HarnessTraceEntry,
  HarnessActivity,
}
export type PlannerTab = 'tasks' | 'goals' | 'chat' | 'library'
export type SourceScope = Exclude<ContextTarget['scope'], 'none'>
type Trace = { traceSteps: HarnessTraceEntry[]; evidenceWarning?: string }
type Review = ReplanDraft | ReplanTaskDraft
type ReviewRequest = Omit<ReplanDraft, 'card'> | Omit<ReplanTaskDraft, 'card'>
export const contextBridge = desktop
  ? new TauriContextBridge()
  : new BrowserContextBridge((command, edit) => new BrowserStorageAdapter().write(command, edit))
type Page = '今日焦点' | '目标清单' | '设置中心'
function locationFor(page: Page) {
  return { page, tab: page === '目标清单' ? 'plan' : 'focus' } as const
}
interface ConsolidationSelection {
  applyProfile: boolean
  applyMemories: boolean
  editedPatch?: ProfilePatch
  keepMemoryIds?: string[]
}

function cleanSuggestion<T>(value: T): T {
  if (hasSensitiveCredential(value)) throw new Error('建议不能包含敏感凭据')
  return JSON.parse(JSON.stringify(value, (_, v) => typeof v === 'string' ? redactLocalPaths(v) : v))
}

type HintOrigin = { kind: 'planning' } | { kind: 'thought'; threadId: string }

const emptyDialogue = {
  taskContinueTaskId: null as string | null,
  taskContinueSending: false,
  taskContinuePending: false,
  taskContinueActivity: null as HarnessActivity | null,
  taskContinueReply: '',
  taskContinueSuggestions: [] as string[],
  taskContinueDraft: null as TaskContinueDraft | null,
  taskContinueError: '',
  taskContinueWarning: '',
}
const initial = {
  ...emptyDialogue,
  taskAttachmentTaskId: null as string | null,
  taskSources: [] as ContextSourceMeta[],
  homeVisible: false,
  homeSuggestion: null as HomeSuggestion | null,
  selectedTaskId: null as string | null,
  justFinishedTaskId: null as string | null,
  dialogueProfileHint: null as { reason: string; patch: ProfilePatch; origin: HintOrigin } | null,
  consolidating: false,
  consolidationNotice: '',
  data: emptyData(),
  planningSources: [] as ContextSourceMeta[],
  draftThoughtSources: [] as ContextSourceMeta[],
  thoughtSourcesByThread: {} as Record<string, ContextSourceMeta[]>,
  activeContextTarget: { scope: 'none', generation: 0 } as ContextTarget,
  dragHover: false,
  allowLibraryAccess: true,
  activity: null as HarnessActivity | null,
  traceSteps: [] as HarnessTraceEntry[],
  evidenceWarning: undefined as string | undefined,
  thoughtActivity: null as HarnessActivity | null,
  thoughtTraces: {} as Record<string, Trace>,
  planningInput: '',
  replanGoalId: null as string | null,
  replanTaskId: null as string | null,
  replanDraft: null as ReplanDraft | null,
  replanTaskDraft: null as ReplanTaskDraft | null,
  replanUpdate: '',
  pending: false,
  healthSignals: [] as PlanHealthSignal[],
  dismissedHealthKeys: [] as string[],
  pillFollowUp: null as PillView | null,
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
  s: Pick<
    typeof initial,
    | 'loading'
    | 'refining'
    | 'taskContinueDraft' | 'taskContinueSending' | 'taskContinuePending'
    | 'flow'
    | 'frame'
    | 'draft'
    | 'source'
    | 'target'
    | 'replanGoalId'
    | 'replanTaskId'
    | 'pending'
  >,
) {
  return (
    s.loading ||
    s.taskContinueSending || s.taskContinuePending || !!s.taskContinueDraft ||
    s.refining ||
    s.pending ||
    !!s.replanGoalId ||
    !!s.replanTaskId ||
    !!s.flow ||
    !!s.frame ||
    !!s.draft ||
    !!s.source ||
    !!s.target
  )
}

type Handoff = { threadId: string; mode: HandoffProposal['target_mode']; accepted: boolean }

function workspace(update: (state: Partial<typeof initial>) => void, get: () => typeof initial) {
  function set(patch: Partial<typeof initial>) {
    const before = get()
    if (timer?.current || patch.composeOpen || patch.loading || patch.source) patch.justFinishedTaskId = null
    if (timer?.current && !timer.waiting && before.healthSignals.length) patch.healthSignals = []
    const after = { ...before, ...patch }
    const origin = after.dialogueProfileHint?.origin
    if (origin?.kind === 'thought' && origin.threadId !== after.activeThreadId)
      patch.dialogueProfileHint = null
    const target = targetFor(after)
    const current = before.activeContextTarget
    if (
      !patch.activeContextTarget &&
      (target.scope !== current.scope || target.threadId !== current.threadId)
    ) {
      patch.activeContextTarget = { ...target, generation: current.generation + 1 }
      patch.dragHover = false
    }
    const abandoned =
      current.scope === 'planning' &&
      target.scope !== 'planning' &&
      !isMainPlanningBusy(before) &&
      !patch.planningSources &&
      before.planningSources.length
    if (abandoned) patch.planningSources = []
    // A native drop belongs to the displayed card, never the next recommendation or a W1/W2 flow.
    const leftTask = before.taskAttachmentTaskId && !patch.taskSources && !after.taskContinueSending &&
      (target.scope !== 'task_continue' || target.threadId !== before.taskAttachmentTaskId)
    if (leftTask) {
      patch.taskAttachmentTaskId = null
      patch.taskSources = []
    }
    update(patch)
    triage.sync()
    if (abandoned) release(before.planningSources)
    if (leftTask) release(before.taskSources)
    if (patch.activeContextTarget)
      void contextBridge
        .setDropTarget(patch.activeContextTarget)
        .catch(() => update({ error: '暂时无法接收拖入的资料' }))
  }
  function targetFor(s: typeof initial): Omit<ContextTarget, 'generation'> {
    if (s.settingsOpen || s.tourOpen || !s.ready) return { scope: 'none' }
    if (s.page === '目标清单' && s.plannerTab === 'library') return { scope: 'library' }
    if (s.page === '目标清单' && s.plannerTab === 'chat')
      return s.activeThreadId
        ? { scope: 'thought_thread', threadId: s.activeThreadId }
        : { scope: 'thought_draft' }
    if (s.page === '今日焦点') {
      if (s.waiting || s.source || s.taskContinueSending || s.taskContinuePending) return { scope: 'none' }
      if (s.composeOpen || s.flow || s.frame || s.draft || s.loading || s.target || s.replanGoalId || s.replanTaskId)
        return { scope: 'planning' }
      const active = s.data.active_timer_state?.micro_step_id
      const running = active && s.data.micro_steps.find(m => m.id === active && !m.is_deleted)?.task_id
      const selected = s.data.tasks.find(t => t.id === s.selectedTaskId && isEligibleHomeTask(t, s.data) &&
        effectiveProgressState(t, s.data.micro_steps) !== 'completed')
      const id = running || s.taskContinueDraft?.taskId || s.justFinishedTaskId || selected?.id ||
        selectHomeCandidates(s.data, s.today, Date.now()).activeCandidates[0]?.task.id
      if (!id) return { scope: 'planning' }
      const task = s.data.tasks.find(t => t.id === id && isEligibleHomeTask(t, s.data))
      return task && task.status !== 'pending_split' ? { scope: 'task_continue', threadId: id } : { scope: 'none' }
    }
    if (s.target) return { scope: 'planning' }
    return { scope: 'none' }
  }
  let db: StorageAdapter, secrets: SecretStoreAdapter, timer: TimerService, client: DeepSeekClient
  let guard: DistractionGuardController
  const windows = new WindowSync()
  let windowSession = 0
  let consolidationEpoch = 0
  let consentRevision = 0
  let weeklyTimer: ReturnType<typeof setTimeout> | undefined
  const http = desktop ? new TauriHttpAdapter() : new ViteProxyHttpAdapter()
  let homeWrites = 0
  const triage = homeTriageController(
    () => {
      const s = get()
      if (
        !s.ready ||
        !s.homeVisible ||
        (typeof document !== 'undefined' && (document.hidden ||
          (typeof document.hasFocus === 'function' && !document.hasFocus()))) ||
        s.page !== '今日焦点' ||
        s.settingsOpen ||
        s.tourOpen ||
        s.composeOpen ||
        !s.hasKey ||
        revoked ||
        !s.data.settings.disclosure_accepted ||
        homeWrites ||
        s.waiting ||
        timer.current ||
        s.data.active_timer_state ||
        s.pillFollowUp ||
        s.card ||
        s.guardState !== 'off' ||
        s.justFinishedTaskId ||
        s.selectedTaskId ||
        isMainPlanningBusy(s) ||
        s.thoughtSending ||
        s.consolidating ||
        s.taskSources.length ||
        s.planningSources.length ||
        s.planningInput ||
        s.today !== toLocalDateString()
      )
        return null
      const { activeCandidates } = selectHomeCandidates(s.data, s.today, Date.now())
      return activeCandidates.length < 2
        ? null
        : {
            today: s.today,
            candidates: activeCandidates,
            todayEffectiveMin: Math.floor(progress(s).duration() / 60),
          }
    },
    {
      http,
      getKey: () => secrets.get(),
      isDisclosureAccepted: async () => (await db.load()).settings.disclosure_accepted && !revoked,
    },
    (homeSuggestion) => update({ homeSuggestion }),
  )
  function homeWrite(action: () => Promise<void>) {
    homeWrites++
    triage.invalidate()
    return action().finally(() => {
      homeWrites--
      triage.sync()
    })
  }
  let lastHealthCheck = 0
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
  let borrowing: { threadId: string; ids: Set<string> } | null = null
  type ThoughtSend = {
    id: string
    text: string
    controller: AbortController
    isNew: boolean
    migrated?: boolean
    evictedId?: string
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
    serial = result.then(
      () => {},
      () => {},
    )
    return result
  }
  function enqueue(action: () => Promise<void>) {
    return enqueueResult(action).catch((error) => set({ error: String(error) }))
  }
  const sameTarget = (a: ContextTarget, b: ContextTarget) =>
    a.generation === b.generation && a.scope === b.scope && a.threadId === b.threadId
  function renewTarget() {
    set({
      activeContextTarget: { ...targetFor(get()), generation: get().activeContextTarget.generation + 1 },
      dragHover: false,
    })
  }
  function sourcesFor(target: ContextTarget) {
    const s = get()
    if (target.scope === 'task_continue') return s.taskAttachmentTaskId === target.threadId ? s.taskSources : []
    if (target.scope === 'planning') return s.planningSources
    if (target.scope === 'thought_draft') return s.draftThoughtSources
    return target.threadId ? (s.thoughtSourcesByThread[target.threadId] ?? []) : []
  }
  function setSources(target: ContextTarget, rows: ContextSourceMeta[]) {
    if (target.scope === 'task_continue' && target.threadId && sameTarget(target, get().activeContextTarget))
      set({ taskAttachmentTaskId: target.threadId, taskSources: rows })
    if (target.scope === 'planning') set({ planningSources: rows })
    if (target.scope === 'thought_draft') set({ draftThoughtSources: rows })
    if (target.scope === 'thought_thread' && target.threadId) {
      const byThread = { ...get().thoughtSourcesByThread }
      if (rows.length) byThread[target.threadId] = rows
      else delete byThread[target.threadId]
      set({ thoughtSourcesByThread: byThread })
    }
  }
  function allSources() {
    const s = get()
    return [...s.taskSources, ...s.planningSources, ...s.draftThoughtSources, ...Object.values(s.thoughtSourcesByThread).flat()]
  }
  // Each mounted scope owns one reference. A borrowed handoff is an ordinary planning reference.
  function release(rows: ContextSourceMeta[]) {
    const live = new Set(allSources().map((s) => s.id))
    const ids = [...new Set(rows.map((s) => s.id))].filter((id) => !live.has(id))
    if (ids.length) void contextBridge.revoke(ids).catch(() => {})
  }
  function removeThreadSources(id: string) {
    const rows = get().thoughtSourcesByThread[id] ?? []
    setSources({ scope: 'thought_thread', threadId: id, generation: 0 }, [])
    release(rows)
  }
  function releaseBorrow() {
    if (!borrowing) return
    const { ids } = borrowing
    borrowing = null
    const rows = get().planningSources
    set({ planningSources: rows.filter((s) => !ids.has(s.id)) })
    release(rows)
  }
  function interruptPlanning() {
    if (!get().loading) return
    if (get().refining) return cancelRefine()
    stopMain()
    set({ loading: false, activity: null })
  }
  function interruptLibrary(id?: string) {
    if (id && (taskRequest?.sourceIds.has(id) || get().taskSources.some(m=>m.id===id))) resetTaskContext()
    const s = get()
    const library = s.allowLibraryAccess && s.data.material_library.some((m) => !id || m.id === id)
    const affected = (rows: ContextSourceMeta[]) => library || (!!id && rows.some((row) => row.id === id))
    if (affected(s.planningSources)) interruptPlanning()
    if (sending && affected(s.thoughtSourcesByThread[sending.id] ?? [])) stopThought(false)
    if (cardRequest && library) cardRequest.controller.abort()
  }
  function removeContextSource(id: string, target = get().activeContextTarget) {
    const rows = sourcesFor(target)
    if (!rows.some((s) => s.id === id)) return
    if (target.scope === 'task_continue' && taskRequest) cancelTaskContinue()
    if (target.scope === 'planning') interruptPlanning()
    if (target.threadId && borrowing?.threadId === target.threadId && borrowing.ids.has(id))
      interruptPlanning()
    const sendingHere =
      sending &&
      (sending.id === target.threadId ||
        (sending.isNew && !sending.migrated && target.scope === 'thought_draft'))
    if (sendingHere) sending?.controller.abort()
    setSources(
      target,
      rows.filter((s) => s.id !== id),
    )
    if (sendingHere) stopThought(false)
    release(rows)
  }
  function replaceMaterial(id: string, material?: ContextSourceMeta) {
    const replace = (rows: ContextSourceMeta[]) =>
      rows.flatMap((s) => (s.id !== id ? [s] : material ? [material] : []))
    const s = get()
    set({
      taskSources: replace(s.taskSources),
      planningSources: replace(s.planningSources),
      draftThoughtSources: replace(s.draftThoughtSources),
      thoughtSourcesByThread: Object.fromEntries(
        Object.entries(s.thoughtSourcesByThread).map(([key, rows]) => [key, replace(rows)]),
      ),
    })
  }
  function mount(target: ContextTarget, rows: ContextSourceMeta[]) {
    if (target.scope === 'task_continue' && (get().taskContinueSending || rows.some(m => m.persisted)))
      throw new Error('续推仅可添加本轮临时附件；关联资料请使用核对进展')
    const existing = sourcesFor(target)
    const next = [...new Map([...existing, ...rows].map((m) => [m.id, m])).values()]
    if (next.length > 8 || next.filter((m) => m.kind === 'image').length > 4)
      throw new Error('一次最多添加 8 份资料，其中图片最多 4 张')
    if (next.some((m) => m.availability === 'missing')) throw new Error('请先重新关联缺失的资料')
    if (
      (target.scope === 'planning' && (get().loading || get().pending)) ||
      (target.threadId && target.threadId === sending?.id)
    )
      throw new Error('请等本次回复完成后再添加资料')
    setSources(target, next)
  }
  async function receiveDrop({ capturedTarget, sources, error }: ContextDrop) {
    if (!sameTarget(get().activeContextTarget, capturedTarget) || capturedTarget.scope === 'none') {
      release(sources)
      return false
    }
    try {
      if (error) throw new Error(error)
      if (capturedTarget.scope === 'library') {
        await enqueueResult(async () => {
          try {
            for (const row of sources) {
              if (!sameTarget(get().activeContextTarget, capturedTarget)) break
              await db.write('upsert_library_material', { id: row.id })
            }
          } finally {
            await refresh()
          }
        })
        release(sources)
      } else mount(capturedTarget, sources)
      return true
    } catch (e) {
      release(sources)
      set({ error: String(e) })
      return false
    }
  }
  async function acquire(read: () => Promise<ContextSourceMeta[]>, target = get().activeContextTarget) {
    try {
      return await receiveDrop({ capturedTarget: target, sources: await read() })
    } catch (error) {
      if (sameTarget(target, get().activeContextTarget)) set({ error: String(error) })
      return false
    }
  }
  function attachLibraryMaterial(id: string, target = get().activeContextTarget) {
    const row = get().data.material_library.find((s) => s.id === id)
    if (
      !row ||
      target.scope === 'library' ||
      target.scope === 'none' ||
      !sameTarget(target, get().activeContextTarget)
    )
      return false
    try {
      mount(target, [row])
      return true
    } catch (error) {
      set({ error: String(error) })
      return false
    }
  }
  function changeMaterial(id: string, write: () => Promise<void>) {
    interruptLibrary(id)
    return mutate(async () => {
      interruptLibrary(id)
      await write()
      const row = (await db.load()).material_library.find((m) => m.id === id)
      const references = allSources().filter((s) => s.id === id)
      replaceMaterial(id, row)
      if (!row) release(references)
    }, true)
  }
  function saveLibraryMaterial(edit: LibraryEdit) {
    return changeMaterial(edit.id, () => db.write('upsert_library_material', edit))
  }
  function setAllowLibraryAccess(value: boolean) {
    if (!value && get().allowLibraryAccess) interruptLibrary()
    set({ allowLibraryAccess: value })
  }
  function runAI(
    spec: RequestSpec,
    key: string,
    controller: AbortController,
    sources: ContextSourceMeta[],
    binding: HarnessBinding,
    onActivity: (a: HarnessActivity) => void,
  ) {
    return harnessOptions(
      contextBridge,
      get().data,
      sources,
      spec.workflow !== 'TASK_CONTINUE' && get().allowLibraryAccess,
      { ...binding, workflow: spec.workflow === 'CONSOLIDATE' ? undefined : spec.workflow,
        preloadedGuideTopics: spec.preloadedGuideTopics },
      {
        key,
        signal: controller.signal,
        onActivity: (a) => {
          if (!controller.signal.aborted) onActivity(a)
        },
      },
      get().seconds,
      () => get().data.ai_memories,
    ).then((options) => client.runHarness(spec, options))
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
    let follow = get().pillFollowUp
    if (follow) {
      const next = get().data.micro_steps.find((s) => s.id === follow?.id && !s.is_deleted)
      if (
        timer.current ||
        guard.card ||
        !next ||
        (follow.mode === 'next_prompt' && next.status === 'completed')
      )
        follow = null
      else follow = { ...follow, title: next.title, theme }
    }
    const pill: PillView | null =
      step && !timer.waiting
        ? {
            mode: 'running',
            est_minutes: step.est_minutes,
            id: step.id,
            title: step.title,
            seconds: progress(get()).duration(step.id),
            theme,
            notice: pillNotice?.message,
          }
        : follow
    const card = guard.card ? { ...guard.card, theme } : null
    set({
      guardState: guard.state,
      card,
      pill,
      pillFollowUp: follow,
      healthSignals: health(),
      ...(card && { tourOpen: false }),
    })
    await windows.publish(pill, card, force)
  }
  function health() {
    const s = get()
    if ((timer.current && !timer.waiting) || guard.locked || s.waiting) return []
    return planHealth(s.data, Date.now(), false).filter((item) => !s.dismissedHealthKeys.includes(item.key))
  }
  async function refresh() {
    const data = await db.load()
    data.settings.api_key = null
    await guard.sync(data)
    const owner = get().taskContinueTaskId
    if (owner && !data.tasks.some(t => t.id === owner && t.status !== 'pending_split' && isEligibleHomeTask(t, data)))
      resetTaskContext()
    set({
      data,
      ...(get().selectedTaskId && !data.tasks.some(t=>t.id===get().selectedTaskId && isEligibleHomeTask(t,data)) && {selectedTaskId:null}),
      ...(get().justFinishedTaskId && !data.tasks.some(t=>t.id===get().justFinishedTaskId && isEligibleHomeTask(t,data) && effectiveProgressState(t,data.micro_steps)!=='active') && {justFinishedTaskId:null}),
      seconds: timer.seconds,
      waiting: timer.waiting,
      today: toLocalDateString(),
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
  function mutateHome(action: () => Promise<void>, reset = false) {
    return homeWrite(() => {
      if (reset) resetTaskContext()
      return mutate(action)
    })
  }
  function stopMain() {
    generation++
    mainAbort?.abort()
    mainAbort = null
    releaseBorrow()
    set({ activity: null, ...clearPlanningHint() })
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
    if (get().pending) return
    if (
      get().loading &&
      !borrowing &&
      !get().source &&
      !get().target &&
      !get().replanGoalId &&
      !get().replanTaskId
    )
      return interruptPlanning()
    resetPlanning()
  }
  function resetPlanning() {
    stopMain()
    const rows = get().planningSources
    set({
      planningSources: [],
      planningInput: '',
      activity: null,
      traceSteps: [],
      evidenceWarning: undefined,
      replanGoalId: null,
      replanTaskId: null,
      replanDraft: null,
      replanTaskDraft: null,
      replanUpdate: '',
      pending: false,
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
    release(rows)
    renewTarget()
  }
  async function ask(
    spec: RequestSpec,
    flow: W1 | null,
    {
      source = '',
      target,
      revision,
      handoff,
      review,
      reason,
    }: {
      source?: string
      target?: Draft['target']
      handoff?: Handoff
      review?: ReviewRequest
      revision?: { snapshot: Draft; feedback: string }
      reason?: string
    } = {},
  ) {
    if (get().loading || get().pending) return
    const before = get()
    const linkedMaterialIds = before.planningSources.filter(m=>m.persisted).map(m=>m.id)
    const snapshotFrame =
      revision?.snapshot.card ??
      (before.frame?.type === 'skeleton_card'
        ? (flow?.pendingSkeleton ?? flow?.skeleton ?? before.frame)
        : before.frame)
    const checkpoint = flow
      ? {
          ...checkpointW1(before.flow, snapshotFrame, flow.history[0]),
          traceSteps: before.traceSteps,
          evidenceWarning: before.evidenceWarning,
        }
      : null
    const token = ++generation
    const controller = new AbortController()
    mainAbort = controller
    const previousFlow = revision ? structuredClone(flow) : null
    const pending = flow?.stage === 'discussing_skeleton' ? flow.pendingSkeleton : undefined
    const discussing = pending && get().frame?.type === 'skeleton_card'
    set({
      loading: true,
      activity: null,
      refining: !!revision || !!pending,
      // Commit the discussion text only on success; a cancelled edit must not steer the next request.
      ...(discussing && {
        flow: { ...get().flow!, stage: 'discussing_skeleton', pendingSkeleton: pending },
        frame: pending,
      }),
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
      const data = get().data
      const taskId =
        review?.entity === 'task'
          ? review.id
          : (target?.task_id ?? data.micro_steps.find((s) => s.id === source)?.task_id)
      const goalId =
        review?.entity === 'goal'
          ? review.id
          : (target?.goal_id ?? data.tasks.find((t) => t.id === taskId)?.goal_id ?? undefined)
      const { frame, traceSteps, evidenceWarning } = await runAI(
        spec,
        key ?? '',
        controller,
        source ? [] : get().planningSources,
        { boundTaskId: taskId, boundGoalId: goalId, reviewedAt: review?.reviewed_at },
        (activity) => {
          if (token === generation) set({ activity })
        },
      )
      if (token !== generation) return
      const hint = hintPatch(frame, { kind: 'planning' })
      if (review) {
        if (review.entity === 'goal' && frame.type === 'replan_skeleton_card')
          set({ ...hint, replanDraft: { ...review, card: frame }, traceSteps, evidenceWarning })
        if (review.entity === 'task' && frame.type === 'replan_task_card')
          set({ ...hint, replanTaskDraft: { ...review, card: frame }, traceSteps, evidenceWarning })
        return
      }
      if (flow && checkpoint) {
        flow = { ...flow, checkpoints: [...(before.flow?.checkpoints ?? []), checkpoint].slice(-10) }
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
              linkedMaterialIds,
              skeleton: flow?.skeleton,
              target,
            }
          : null
      const result = {
        ...hint,
        frame,
        draft,
        flow,
        traceSteps,
        evidenceWarning,
        previousDraft: revision?.snapshot ?? null,
        previousFlow,
      }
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
        borrowing = null
        set({
          ...result,
          data: { ...data, thought_threads: threads },
          ...locationFor('今日焦点'),
          settingsOpen: false,
          composeOpen: true,
          composeMode: handoff.mode,
          thoughtError: '',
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
        if (handoff && !handoff.accepted) releaseBorrow()
        set({ loading: false, refining: false, activity: null })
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
    if (!previousDraft || loading || get().pending) return
    set({
      ...clearPlanningHint(),
      draft: { ...previousDraft, id: crypto.randomUUID() },
      frame: previousDraft.card,
      flow: previousFlow && get().flow ? restoreCorrections(previousFlow, get().flow!) : previousFlow,
      traceSteps: get().flow?.checkpoints.at(-1)?.traceSteps ?? [],
      evidenceWarning: get().flow?.checkpoints.at(-1)?.evidenceWarning,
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
  function submitWidgetResponse(
    summaryText: string,
    structuredPayload?: Record<string, unknown>,
    forcePlan = false,
  ) {
    const { flow, frame, loading } = get()
    if (!flow || loading) return
    if (frame?.type === 'question') return advance(answerW1(flow, frame.question, summaryText), forcePlan)
    if (frame?.type === 'coach_turn')
      return advance(answerCoachW1(flow, summaryText, structuredPayload), forcePlan)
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
    if (next.step_preset) {
      const bounds = resolveStepBounds(next)
      next.step_mode = bounds.max <= 15 ? 'ultra_light' : 'standard'
      if (bounds.preset === 'custom') {
        next.step_min_min = bounds.subsequentMin
        next.step_max_min = bounds.max
      }
    }
    await db.write('save_execution_preferences', next)
    set({ data: { ...get().data, execution_preferences: next } })
  }
  function stopThought(discard: boolean) {
    const pending = sending
    if (!pending || (!discard && pending.committed)) return
    sending = null
    pending.controller.abort()
    if (!discard && pending.rollback) pending.reverting = enqueue(pending.rollback)
    const active = get().activeThreadId === pending.id
    if (pending.migrated && !discard) {
      const rows = get().thoughtSourcesByThread[pending.id] ?? []
      const byThread = { ...get().thoughtSourcesByThread }
      delete byThread[pending.id]
      set({
        thoughtSourcesByThread: byThread,
        ...(!get().draftThoughtSources.length && { draftThoughtSources: rows }),
      })
      release(rows)
    }
    set({
      thoughtSending: false,
      thoughtActivity: null,
      ...(active && pending.isNew && { activeThreadId: null }),
      ...(!discard && active && { thoughtDraft: pending.text }),
    })
  }
  function cancelThoughtSend() {
    stopThought(false)
  }
  function resetThoughts() {
    consolidationEpoch++
    set({ dialogueProfileHint: null, consolidationNotice: '' })
    stopThought(true)
    cardRequest?.controller.abort()
    stopMain()
    const rows = allSources()
    set({
      activeThreadId: null,
      thoughtError: '',
      thoughtDraft: '',
      composeOpen: false,
      draftThoughtSources: [],
      thoughtSourcesByThread: {},
      thoughtTraces: {},
      thoughtActivity: null,
      allowLibraryAccess: true,
      dismissedHealthKeys: [],
      pillFollowUp: null,
    })
    release(rows)
  }
  function newThoughtThread() {
    // Allocate on the first message so opening a blank chat cannot evict an old thread.
    const old = get().draftThoughtSources
    set({ activeThreadId: null, thoughtError: '', thoughtDraft: '', draftThoughtSources: [] })
    release(old)
    renewTarget()
  }
  async function deleteThoughtThread(id: string) {
    if (sending?.id === id) stopThought(true)
    if (borrowing?.threadId === id) interruptPlanning()
    if (get().activeThreadId === id) set({ activeThreadId: null, thoughtError: '', thoughtDraft: '' })
    removeThreadSources(id)
    const traces = { ...get().thoughtTraces }
    for (const m of get().data.thought_threads.find((t) => t.id === id)?.messages ?? []) delete traces[m.id]
    set({ thoughtTraces: traces })
    try {
      await enqueueResult(async () => {
        await db.write('delete_thought_thread', { id })
        await refresh()
      })
    } catch (error) {
      set({ thoughtError: String(error) })
    }
  }
  function setThoughtThreadStance(threadId: string, next: { mode: DialogueStanceMode; note?: string } | null): Promise<void> {
    return mutate(async () => {
      const thread = (await db.load()).thought_threads.find((t) => t.id === threadId)
      if (!thread) return
      const revision = (thread.stance_revision ?? 0) + 1
      await db.write('upsert_thought_thread', {
        ...thread, stance_revision: revision, stance: next ? makeStance(next, 'user', revision) : null,
        updated_at: Date.now(),
      })
    }, true)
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
  let taskRequest: {
    controller: AbortController
    sourceIds: Set<string>
    committed: boolean
  } | null = null
  function setTaskAttachmentTarget(taskId: string | null) {
    if (taskId === get().taskAttachmentTaskId) return
    const target = get().activeContextTarget
    if (taskId && (target.scope !== 'task_continue' || target.threadId !== taskId)) return
    const rows = get().taskSources
    set({ taskAttachmentTaskId: taskId, taskSources: [] })
    if (!taskId && target.scope === 'task_continue') renewTarget()
    release(rows)
  }
  function cancelTaskContinue(force = false) {
    if (!force && (get().taskContinuePending || taskRequest?.committed)) return
    taskRequest?.controller.abort()
    taskRequest = null
    set({ ...emptyDialogue })
  }
  function resetTaskContext() {
    cancelTaskContinue(true)
    setTaskAttachmentTarget(null)
  }
  async function sendTaskMessage(
    taskId: string,
    text: string,
    options: { checkLinkedMaterials?: boolean } = {},
  ): Promise<boolean> {
    const state = get()
    const checkLinked = !!options.checkLinkedMaterials
    const input = text.trim() || (checkLinked ? '帮我看看最新进展' : '')
    if (
      !input ||
      taskRequest ||
      state.taskContinuePending ||
      (state.taskContinueDraft && state.taskContinueTaskId !== taskId) ||
      state.waiting ||
      guard.locked ||
      isMainPlanningBusy({ ...state, taskContinueDraft: null }) ||
      state.composeOpen
    )
      return false
    const request = {
      controller: new AbortController(),
      sourceIds: new Set<string>(),
      committed: false,
    }
    taskRequest = request
    const current = () => taskRequest === request && !request.controller.signal.aborted && !revoked
    let deadline: ReturnType<typeof setTimeout> | undefined
    const attached = state.taskAttachmentTaskId === taskId ? state.taskSources : []
    set({ ...emptyDialogue, taskContinueTaskId: taskId, taskContinueSending: true })
    try {
      checkTaskText(text)
      const prepared = await enqueueResult(async () => {
        const data = await db.load()
        const task = continuationTask(data, taskId)
        const key = await chatKey(data.settings.disclosure_accepted)
        if (!current()) return
        const base_snapshot = taskContinuationSnapshot(data, task)
        const linked = checkLinked
          ? data.material_library.filter((m) => m.persisted && m.linked_task_ids?.includes(taskId))
          : []
        const notices = new Set<string>()
        if (checkLinked && !linked.length) notices.add('这件事还没有关联资料，本次只能依据记录和本轮附件。')
        if (linked.some((m) => m.availability !== 'ready'))
          notices.add('部分资料已失效，请重新关联；本次未查阅这些资料。')
        const sources: ContextSourceMeta[] = []
        let images = 0
        for (const m of [...attached, ...linked]) {
          if (request.sourceIds.has(m.id)) continue
          const persisted = data.material_library.some((row) => row.id === m.id)
          if (persisted !== m.persisted || (m.persisted && (!checkLinked || m.availability !== 'ready')))
            continue
          if (sources.length === 8 || (m.kind === 'image' && images >= 4)) {
            notices.add('一次最多查阅 8 份资料、4 张图片，超出部分未查阅。')
            continue
          }
          if (m.kind === 'image') images++
          request.sourceIds.add(m.id)
          sources.push(m)
        }
        const warning = [...notices].join('')
        set({ taskContinueWarning: warning })
        const spec = requestTaskContinue(data, task, input, Date.now(), checkLinked)
        if (warning) spec.context += '\n[本轮授权限制]' + warning
        return { key, sources, spec, base_snapshot, data }
      })
      if (!prepared || !current()) return false
      const { key, sources, spec, base_snapshot, data } = prepared
      // The same turn budget covers preloading persisted excerpts, not just the model loop.
      deadline = setTimeout(() => request.controller.abort(), TOTAL_BUDGET_MS)
      const harness = await harnessOptions(
        contextBridge,
        data,
        sources,
        false,
        { workflow: 'TASK_CONTINUE', boundTaskId: taskId, checkLinkedMaterials: checkLinked },
        {
          key,
          signal: request.controller.signal,
          onActivity: (taskContinueActivity) => {
            if (current()) set({ taskContinueActivity })
          },
        },
      )
      if (!current()) return false
      const { frame, evidenceWarning } = await client.runHarness(spec, harness)
      clearTimeout(deadline)
      if (!current() || frame.type !== 'task_continue_reply') return false
      const reply = cleanSuggestion(frame)
      const now = Date.now()
      const messages = taskMessages(
        [
          { id: crypto.randomUUID(), role: 'user', content: input, created_at: now },
          { id: crypto.randomUUID(), role: 'assistant', content: reply.reply, created_at: now },
        ],
        true,
      )
      return await enqueueResult(async () => {
        const latest = await db.load()
        if (!current() || !latest.settings.disclosure_accepted) return false
        const task = continuationTask(latest, taskId, base_snapshot)
        const result = {
          taskContinueReply: reply.reply,
          taskContinueSuggestions: reply.suggestions,
          taskContinueWarning: [get().taskContinueWarning, evidenceWarning].filter(Boolean).join(' '),
        }
        if (reply.proposal) {
          const proposal = reply.proposal
          const externalDoneIds =
            proposal.kind === 'update_outline'
              ? proposal.outline.flatMap((o) =>
                  o.id &&
                  o.status === 'done' &&
                  task.outline?.some((old) => old.id === o.id && old.status !== 'done')
                    ? [o.id]
                    : [],
                )
              : []
          const draft: TaskContinueDraft = {
            taskId,
            base_snapshot,
            proposal,
            messages,
            externalDoneIds,
            memoryNote: reply.memory_note,
          }
          continuationCommand(latest, draft)
          set({ ...result, taskContinueDraft: draft })
        } else {
          const prev = task.task_messages ?? []
          await db.write('save_task_messages', { id: taskId, messages, expected_messages: prev })
          // SQLite writes are not abortable. Roll back only our own pair before releasing the serial queue.
          if (!current()) {
            await db.write('save_task_messages', {
              id: taskId,
              restore: true,
              messages: prev,
              expected_messages: [...prev, ...messages].slice(-8),
            })
            await refresh()
            return false
          }
          request.committed = true
          set(result)
          if (reply.memory_note && current())
            await remember(db, reply.memory_note, task.goal_id ?? undefined).catch(() => {})
          await refresh()
        }
        return true
      })
    } catch (error) {
      if (taskRequest === request)
        set({ taskContinueError: request.controller.signal.aborted ? '续推超时，请稍后重试' : String(error) })
      return false
    } finally {
      clearTimeout(deadline)
      if (taskRequest === request) {
        taskRequest = null
        set({ taskContinueSending: false, taskContinueActivity: null })
        if (get().taskAttachmentTaskId === taskId) setTaskAttachmentTarget(null)
      } else release(attached)
    }
  }
  function confirmContinuation(draft: TaskContinueDraft, edited = draft.proposal, exit: Exit = 'today') {
    const current = () => get().taskContinueDraft === draft && !revoked
    if (!current() || get().taskContinuePending || draft.pending || draft.committed)
      return Promise.resolve(false)
    set({ taskContinuePending: true, taskContinueError: '' })
    return enqueueResult(async () => {
      try {
        if (!current() || guard.locked || timer.waiting) return false
        const first = await confirmTaskContinueProposal(db, timer, draft, edited, exit, current)
        if (current() && draft.committed) {
          const latest = await db.load()
          if (!current()) return true
          const task = latest.tasks.find(t => t.id === draft.taskId && isEligibleHomeTask(t, latest))
          if (!task) { resetTaskContext(); return true }
          const done = effectiveProgressState(task, latest.micro_steps) === 'completed'
          set({
            taskContinueDraft: null,
            selected: first ?? '',
            selectedTaskId: done ? null : draft.taskId,
            justFinishedTaskId: done ? draft.taskId : null,
            pillFollowUp: null,
          })
        }
        return !!draft.committed
      } catch (error) {
        if (current())
          set({ taskContinueError: String(error), ...(draft.committed && { taskContinueDraft: null }) })
        return false
      } finally {
        await refresh()
      }
    }).finally(() => {
      if (get().taskContinueTaskId === draft.taskId) set({ taskContinuePending: false })
    })
  }
  function selectHomeTask(taskId: string | null) {
    const s = get()
    if (s.waiting || timer.current || guard.locked || isMainPlanningBusy(s) || s.composeOpen) return false
    if (taskId && !s.data.tasks.some((t) => t.id === taskId && isEligibleHomeTask(t, s.data))) return false
    set({
      selectedTaskId: taskId,
      justFinishedTaskId: null,
      selected: '',
      pillFollowUp: null,
      ...locationFor('今日焦点'),
      settingsOpen: false,
    })
    resetTaskContext()
    return true
  }
  function snoozeTaskForToday(id: string, snoozed = true) {
    if (get().waiting || timer.current || isMainPlanningBusy(get())) return Promise.resolve()
    return homeWrite(() => {
      set({ selectedTaskId: null, justFinishedTaskId: null, selected: '', pillFollowUp: null })
      resetTaskContext()
      return mutate(() =>
        db.write('snooze_task_for_today', { id, snoozed_date: snoozed ? toLocalDateString() : null }),
      )
    })
  }
  function updateTaskOutline(
    id: string,
    items: (TaskOutlineItem | { title: string; id?: never; status?: 'planned' })[],
    base_snapshot: TaskContinuationSnapshot,
    restore_ids: string[] = [],
  ) {
    return homeWrite(() =>
      mutate(async () => {
        const outline: TaskOutlineItem[] = items.map((o) =>
          o.id === undefined ? { id: crypto.randomUUID(), title: o.title, status: 'planned' } : o,
        )
        await db.write('commit_continue_task', {
          id,
          kind: 'update_outline',
          now: Date.now(),
          base_snapshot,
          outline,
          restore_ids,
        })
        if (base_snapshot.progress_state === 'segment_done' && get().page === '今日焦点') {
          const latest = await db.load()
          const task = latest.tasks.find(t => t.id === id && isEligibleHomeTask(t, latest))
          if (task && effectiveProgressState(task, latest.micro_steps) === 'completed')
            set({ selected: '', selectedTaskId: null, justFinishedTaskId: id, pillFollowUp: null })
        }
      }),
    )
  }
  function clearPlanningHint() {
    return get().dialogueProfileHint?.origin.kind === 'planning' ? { dialogueProfileHint: null } : {}
  }
  function hintPatch(frame: Frame, origin: HintOrigin, stanceContext?: StanceContext) {
    if (origin.kind === 'thought' && origin.threadId !== get().activeThreadId) return {}
    const hint = 'profile_suggestion' in frame ? frame.profile_suggestion : null
    if (hint && !hasSensitiveCredential(hint) && !isEphemeralStancePayload(hint, stanceContext))
      return { dialogueProfileHint: { ...cleanSuggestion(hint), origin } }
    return get().dialogueProfileHint?.origin.kind === origin.kind ? { dialogueProfileHint: null } : {}
  }

  async function writeProfile(patch: Partial<UserProfile>) {
    const profile = { ...get().data.user_profile, ...patch, updated_at: Date.now() }
    if (hasSensitiveCredential(profile)) throw new Error('档案不能包含敏感凭据')
    await db.write('save_user_profile', profile)
  }

  async function consolidateProfileAndMemories(source: 'weekly_auto' | 'manual') {
    const state = get()
    const auto = source === 'weekly_auto'
    if (!state.ready || state.consolidating || state.data.user_profile.pending_consolidation) return
    const online = () => get().hasKey && get().data.settings.disclosure_accepted && !revoked
    const idle = () => !isMainPlanningBusy(get()) && !get().thoughtSending && !timer.current && !guard.locked
    if (auto && (!online() || !idle() || !weeklyConsolidationDue(state.data, Date.now()))) return
    const epoch = consolidationEpoch
    const current = () => epoch === consolidationEpoch && online() &&
      (!auto || (idle() && get().data.user_profile.auto_consolidate_weekly !== false))
    set({ consolidating: true, consolidationNotice: '' })
    try {
      const key = await chatKey(state.data.settings.disclosure_accepted)
      if (!current()) return
      // No host, attachments or tools. The client queues its own log writes.
      const data = get().data
      if (auto && !weeklyConsolidationDue(data, Date.now())) return
      const [snapshot, frame] = await Promise.all([
        consolidationSnapshot(data),
        client.run(requestConsolidation(data), key, current),
      ])
      const card = consolidationCardSchema.parse(cleanSuggestion(frame))
      await enqueueResult(async () => {
        if (!current() || get().data.user_profile.pending_consolidation) return
        const now = Date.now()
        if (card.has_changes) {
          const { summary, profile_patch } = card
          const memory_ops = card.memory_ops && await validConsolidationOps(get().data, snapshot, card.memory_ops)
            ? card.memory_ops : undefined
          if (!current()) return
          if (!memory_ops && !Object.keys(profile_patch ?? {}).length) {
            set({ consolidationNotice: '记忆已变化或整理范围不符，请重新整理' })
            return
          }
          await writeProfile({ pending_consolidation: {
            id: crypto.randomUUID(), source, created_at: now, summary, profile_patch, memory_ops,
            source_memory_fingerprints: memory_ops ? snapshot : undefined,
          } })
        } else {
          await writeProfile({ last_consolidated_at: now })
          if (!auto) set({ consolidationNotice: '你的画像与记忆已经很清晰，暂时无需调整' })
        }
        await refresh()
      })
    } catch {
      if (epoch !== consolidationEpoch || (auto && !current())) return
      if (!auto) set({ consolidationNotice: online() ? '这次没能整理好，请稍后再试' : '请先保存 Key 并开启 AI 联网' })
      await enqueueResult(async () => {
        if (epoch !== consolidationEpoch || (auto && !current())) return
        await writeProfile({ last_consolidate_attempt_at: Date.now() })
        await refresh()
      }).catch(() => {
        if (!auto) set({ consolidationNotice: '暂时无法保存整理记录，请稍后再试' })
      })
    } finally {
      set({ consolidating: false })
    }
  }

  function applyConsolidation(selection: ConsolidationSelection) {
    const proposal = get().data.user_profile.pending_consolidation
    return mutate(async () => {
      const { user_profile, ai_memories } = get().data
      if (!proposal || user_profile.pending_consolidation?.id !== proposal.id) return
      const patch = selection.applyProfile
        ? profilePatchSchema.parse(cleanSuggestion(selection.editedPatch ?? proposal.profile_patch ?? {})) : {}
      const ops = selection.applyMemories && proposal.memory_ops
        ? memoryMergeSchema.parse(cleanSuggestion(proposal.memory_ops))
        : undefined
      if (ops && !await validConsolidationOps(get().data, proposal.source_memory_fingerprints, ops)) {
        set({ consolidationNotice: '记忆已变化或整理范围不符，请忽略旧提案后重新整理' })
        return
      }
      const originals = ai_memories.filter((m) => ops?.remove_ids.includes(m.id))
      const removed = originals.filter((m) => !selection.keepMemoryIds?.includes(m.id))
      const goals = new Set(originals.flatMap((m) => m.goal_id ? [m.goal_id] : []))
      const now = Date.now()
      const upsert = (ops?.upsert ?? []).map((note) => {
        if (note.scope === 'goal' && goals.size !== 1) throw new Error('请确认目标记忆来源')
        return {
          ...note, id: crypto.randomUUID(), goal_id: note.scope === 'goal' ? [...goals][0] : null,
          source_split_group_id: null, cognitive_tag: note.cognitive_tag ?? null,
          created_at: now, updated_at: now, use_count: 1,
        }
      })
      if (ai_memories.length - removed.length + upsert.length > 50)
        throw new Error('记忆最多保留 50 条，请先精简后再应用')
      await db.write('apply_consolidation', {
        profile: { ...user_profile, ...patch, pending_consolidation: null, last_consolidated_at: now, updated_at: now },
        remove_ids: removed.map((m) => m.id), upsert,
      })
      set({ consolidationNotice: '' })
    }, true)
  }

  async function sendThought(
    text: string,
    widgetSummary?: string,
    origin: 'chat' | 'home' | 'planning' = 'chat',
  ): Promise<boolean> {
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
        const current: ThoughtThread | undefined = selected
          ? data.thought_threads.find((t) => t.id === id)
          : { id, title: content.slice(0, 24), messages: [], created_at: now, updated_at: now }
        if (!current) throw new Error('聊天会话已删除')
        if (origin === 'planning' && generation !== planningToken) return
        const fromPlanning =
          origin === 'planning' ||
          (origin === 'home' && !isMainPlanningBusy(get()) && get().activeContextTarget.scope === 'planning')
        const attached = fromPlanning
          ? get().planningSources
          : !selected && origin === 'chat'
            ? get().draftThoughtSources
            : []
        pending.migrated = attached.length > 0
        opened = true
        set({
          ...(pending.migrated && {
            thoughtSourcesByThread: { ...get().thoughtSourcesByThread, [id]: attached },
            ...(origin === 'chat' ? { draftThoughtSources: [] } : { planningSources: [] }),
          }),
          activeThreadId: id,
          thoughtDraft: text,
          ...(fromHome && {
            ...locationFor('目标清单'),
            plannerTab: 'chat',
            composeOpen: false,
            composeMode: 'brain_dump',
            settingsOpen: false,
            error: '',
          }),
        })
        if (origin === 'planning') resetPlanning()
        if (sending !== pending) return
        const userId = crypto.randomUUID()
        const assistantId = crypto.randomUUID()
        const thread = appendMessage(current, { id: userId, role: 'user', content, created_at: now })
        const sentStanceRevision = current.stance_revision ?? 0
        const evicted =
          !selected && data.thought_threads.length === 20 ? data.thought_threads.at(-1) : undefined
        pending.evictedId = evicted?.id
        pending.rollback = async () => {
          const saved = (await db.load()).thought_threads.find((t) => t.id === id)
          const lastId = saved?.messages.at(-1)?.id
          if (lastId === userId || lastId === assistantId) {
            if (selected && saved) {
              const keep = (saved.stance_revision ?? 0) > sentStanceRevision
              await db.write('upsert_thought_thread', {
                ...current,
                ...(keep && { stance: saved.stance, stance_revision: saved.stance_revision, updated_at: saved.updated_at }),
              })
            } else {
              await db.write('delete_thought_thread', { id })
              if (evicted) await db.write('upsert_thought_thread', evicted)
            }
          }
          await refresh()
        }
        await db.write('upsert_thought_thread', thread)
        await refresh()
        return { thread, key, userId, assistantId, sentStanceRevision }
      })
      if (!prepared || sending !== pending) return false
      const spec = requestThoughtChat(prepared.thread.messages, prefs(), get().data.ai_memories, prepared.thread.stance)
      // DeepSeekClient awaits its own queued log write. Never hold the queue across this call.
      const { frame, traceSteps, evidenceWarning } = await runAI(
        spec,
        prepared.key,
        pending.controller,
        get().thoughtSourcesByThread[id] ?? [],
        {},
        (thoughtActivity) => {
          if (sending === pending) set({ thoughtActivity })
        },
      )
      if (sending !== pending || frame.type !== 'thought_reply') return false
      return await enqueueResult(async () => {
        const current = (await db.load()).thought_threads.find((t) => t.id === id)
        if (sending !== pending || !current || current.messages.at(-1)?.id !== prepared.userId) return false
        const next = appendMessage(current, {
          id: prepared.assistantId,
          role: 'assistant',
          content: frame.reply,
          widgets: frame.widgets,
          handoff_proposal: frame.handoff_proposal,
          react_step: frame.react_step,
          created_at: Date.now(),
        })
        if (frame.thread_stance && (current.stance_revision ?? 0) === prepared.sentStanceRevision) {
          next.stance = makeStance(frame.thread_stance, 'model', prepared.sentStanceRevision)
        }
        await db.write('upsert_thought_thread', next)
        if (sending !== pending) return false
        pending.committed = true
        pending.rollback = undefined
        if (pending.evictedId) removeThreadSources(pending.evictedId)
        const liveMessages = new Set(
          [...get().data.thought_threads.filter((t) => t.id !== id), next].flatMap((t) =>
            t.messages.map((m) => m.id),
          ),
        )
        const traces = Object.fromEntries(
          Object.entries(get().thoughtTraces).filter(([id]) => liveMessages.has(id)),
        )
        const stanceContext = [frame.thread_stance, current.stance, prepared.thread.stance]
        set({
          ...hintPatch(frame, { kind: 'thought', threadId: id }, stanceContext),
          thoughtTraces: { ...traces, [prepared.assistantId]: { traceSteps, evidenceWarning } },
        })
        if (get().thoughtDraft === text) set({ thoughtDraft: '' })
        const note = frame.memory_note
        if (note && note.scope !== 'goal' && !isEphemeralStancePayload(note, stanceContext)) {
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
          set({ thoughtSending: false, thoughtActivity: null })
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
    if (
      flow &&
      (flow.stage === 'discussing_skeleton' || (frame?.type !== 'coach_turn' && frame?.type !== 'question'))
    )
      return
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
    const sources = get().planningSources
    set({ planningSources: [] })
    resetPlanning()
    newThoughtThread()
    set({ draftThoughtSources: sources })
    set({ ...locationFor('目标清单'), plannerTab: 'chat', composeMode: 'brain_dump', settingsOpen: false })
  }
  async function acceptHandoff(threadId: string, proposal: HandoffProposal, protocol: W1Protocol = 'v2') {
    const busy = () =>
      isMainPlanningBusy(get()) ||
      !!get().planningSources.length ||
      guard.locked ||
      get().waiting ||
      get().thoughtSending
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
    const rows = get().thoughtSourcesByThread[threadId] ?? []
    borrowing = { threadId, ids: new Set(rows.map((s) => s.id)) }
    set({ planningSources: [...rows] })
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
    cardRequest?.controller.abort()
    const controller = new AbortController()
    cardRequest = { view, controller }
    view.loading = true
    view.error = ''
    try {
      const key = await enqueueResult(() => secrets.get())
      if (guard.card !== view || controller.signal.aborted) return
      const data = get().data
      const taskId = data.micro_steps.find((s) => s.id === view.id)?.task_id
      const output = await runAI(
        spec,
        key ?? '',
        controller,
        [],
        { boundTaskId: taskId, boundGoalId: data.tasks.find((t) => t.id === taskId)?.goal_id ?? undefined },
        (activity) => {
          if (guard.card === view) {
            view.activity = activity
            void enqueue(() => publish())
          }
        },
      )
      if (guard.card === view && !controller.signal.aborted && output.frame.type === 'split_card') {
        view.traceSteps = output.traceSteps
        view.evidenceWarning = output.evidenceWarning
        view.draft = { id: crypto.randomUUID(), source: view.id, reason, mode: spec.mode, card: output.frame }
      }
    } catch (e) {
      if (!controller.signal.aborted && guard.card === view) view.error = String(e)
    } finally {
      if (cardRequest?.controller === controller) cardRequest = null
      view.activity = undefined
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
          view.reason = p.reason ?? ''
          if (p.action === 'ask') void askCard(view, p.reason)
        } else {
          if (p.action === 'cancel') cardRequest?.controller.abort()
          const notice = await guard.choose(get().data, p.action)
          if (notice) showNotice(view.id, notice)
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
  function editBelief(key: string, value: string, label?: string) {
    const { flow, pending, loading } = get()
    if (!flow || pending || loading) return
    if (hasSensitiveCredential(value)) return set({ error: '请先移除敏感凭据' })
    set({ flow: correctBelief(flow, key, value, label) })
  }

  function stepBackPlanning() {
    const { flow, pending, draft, loading } = get()
    if (pending || draft?.pending) return
    if (loading) {
      interruptPlanning()
      return
    }
    const checkpoint = flow?.checkpoints.at(-1)
    if (!flow || !checkpoint) return
    const previous = restoreW1(flow, checkpoint)
    const frame = checkpoint.frame
    const restored =
      frame?.type === 'action_card' || frame?.type === 'goal_detail_card'
        ? { id: crypto.randomUUID(), card: frame, skeleton: previous?.skeleton, mode: flow.pace,
            linkedMaterialIds:get().planningSources.filter(m=>m.persisted).map(m=>m.id) }
        : null
    set({
      ...clearPlanningHint(),
      flow: previous,
      frame,
      draft: restored,
      composeOpen: true,
      composeMode: previous?.mode ?? flow.mode,
      planningInput: checkpoint.input,
      previousDraft: null,
      previousFlow: null,
      error: '',
      traceSteps: checkpoint.traceSteps ?? [],
      evidenceWarning: checkpoint.evidenceWarning,
    })
  }
  function reviewBase(entity: 'task' | 'goal', id: string): ReviewRequest {
    const { data } = get()
    const timed = data.micro_steps.find((s) => s.id === timer.current?.micro_step_id)
    const reviewed_at = Date.now()
    if (entity === 'task') {
      const t = data.tasks.find((t) => t.id === id && !t.is_deleted && t.status === 'active')
      if (!t) throw new Error('这项任务已不可调整')
      if (timed?.task_id === id) throw new Error('请先暂停这项任务的计时')
      const base_snapshot = taskSnapshot(data, t)
      if (!base_snapshot.remaining_steps.length) throw new Error('没有待调整的步骤')
      return { id, entity, base_snapshot, reviewed_at }
    }
    const g = data.goals.find((g) => g.id === id && !g.is_deleted && g.status === 'active')
    if (!g) throw new Error('这个目标已不可调整')
    if (timed && data.tasks.some((t) => t.id === timed.task_id && t.goal_id === id))
      throw new Error('请先暂停这个目标的计时')
    const base_snapshot = goalSnapshot(data, g, reviewed_at)
    if (!base_snapshot.unexpanded_stages.length) throw new Error('没有待展开的阶段')
    return { id, entity, base_snapshot, reviewed_at }
  }
  function openReview(entity: 'goal' | 'task', id: string) {
    const s = get()
    const fromSplit =
      entity === 'task' &&
      !!s.source &&
      s.data.micro_steps.some((m) => m.id === s.source && !m.is_deleted && m.task_id === id)
    if (s.pending || s.draft?.pending || s.waiting || guard.locked || (isMainPlanningBusy(s) && !fromSplit)) {
      set({ error: '请先处理当前计时或规划草案' })
      return false
    }
    try {
      reviewBase(entity, id)
    } catch (error) {
      set({ error: String(error) })
      return false
    }
    stopMain()
    set({
      planningSources: [],
      ...locationFor('今日焦点'),
      settingsOpen: false,
      composeOpen: true,
      replanGoalId: entity === 'goal' ? id : null,
      replanTaskId: entity === 'task' ? id : null,
      replanUpdate: '',
      replanDraft: null,
      replanTaskDraft: null,
      source: '',
      reason: '',
      draft: null,
      flow: null,
      frame: null,
      loading: false,
      refining: false,
      previousFlow: null,
      previousDraft: null,
      traceSteps: [],
      evidenceWarning: undefined,
      error: '',
    })
    release(s.planningSources)
    renewTarget()
    return true
  }
  async function submitReplan(update = get().replanUpdate) {
    const { data, replanGoalId, replanTaskId, loading, pending } = get()
    const id = replanGoalId ?? replanTaskId
    if (!id || loading || pending || guard.locked || timer.waiting) return
    try {
      const review = reviewBase(replanGoalId ? 'goal' : 'task', id)
      const spec =
        review.entity === 'goal'
          ? requestReplanGoal(
              data,
              data.goals.find((g) => g.id === id)!,
              update,
              review.reviewed_at,
            )
          : requestReplanTask(
              data,
              data.tasks.find((t) => t.id === id)!,
              update,
            )
      set({ replanUpdate: update })
      await ask(spec, null, { review })
    } catch (error) {
      set({ error: String(error) })
    }
  }
  function saveReview(draft: Review, write: () => Promise<void>) {
    const current = () => draft === get().replanDraft || draft === get().replanTaskDraft
    if (!current() || get().loading || get().pending || draft.pending || draft.committed)
      return Promise.resolve()
    set({ pending: true })
    return mutate(async () => {
      if (!current()) return
      await write()
      if (draft.committed) {
        resetPlanning()
        set({
          ...locationFor('目标清单'),
          plannerTab: draft.entity === 'goal' ? 'goals' : 'tasks',
          selected: '',
        })
      }
    }).finally(() => set({ pending: false }))
  }
  function dismissHealthSignal(key: string) {
    const s = get()
    if (!s.dismissedHealthKeys.includes(key))
      set({
        dismissedHealthKeys: [...s.dismissedHealthKeys, key],
        healthSignals: s.healthSignals.filter((h) => h.key !== key),
      })
  }
  function openHealthThought(signal: PlanHealthSignal) {
    const s = get()
    const latest = health().find((h) => h.key === signal.key)
    if (s.thoughtSending || !latest) return
    const item = (signal.entity === 'goal' ? s.data.goals : s.data.tasks).find(
      (t) => t.id === signal.entity_id,
    )
    if (!item) return
    dismissHealthSignal(signal.key)
    newThoughtThread()
    set({
      ...locationFor('目标清单'),
      plannerTab: 'chat',
      settingsOpen: false,
      thoughtDraft: '关于「' + item.title + '」，' + latest.detail + '我想先理一理，看看哪里最难开始。',
    })
  }
  async function markFinished(id:string) {
    const data = await db.load()
    const taskId = data.micro_steps.find(s=>s.id === id)?.task_id
    const task = data.tasks.find(t=>t.id === taskId)
    if (task && effectiveProgressState(task,data.micro_steps)!=='active')
      set({selected:'',justFinishedTaskId:task.id})
  }
  async function finishRunning(id: string) {
    if (get().source === id) cancel()
    await timer.pause(true)
    await boost(id)
    // Do not publish between settlement and the follow-up; mutate refreshes exactly once.
    const data = await db.load()
    const completed = data.micro_steps.find((s) => s.id === id)!
    const todo = data.micro_steps
      .filter((s) => s.task_id === completed.task_id && !s.is_deleted && s.status !== 'completed')
      .sort((a, b) => a.sort_order - b.sort_order)
    const next = todo.find((s) => s.sort_order > completed.sort_order) ?? todo[0]
    const target = next ?? completed
    const seconds = data.step_sessions.reduce(
      (n, s) => n + (s.micro_step_id === target.id && !s.deducted_for_distraction ? s.duration_sec : 0),
      0,
    )
    set({
      selected: next?.id ?? '',
      justFinishedTaskId: next ? null : completed.task_id,
      pillFollowUp: {
        id: target.id,
        title: target.title,
        theme: data.settings.theme,
        mode: next ? 'next_prompt' : data.tasks.find(t=>t.id === completed.task_id)?.progress_state === 'segment_done' ? 'segment_done' : 'all_done',
        completed_title: completed.title,
        est_minutes: next?.est_minutes,
        seconds,
      },
    })
  }
  function pillIntent(p: PillIntent) {
    if (p.action === 'main')
      return mutate(async () => {
        if (get().pill?.id !== p.id) return
        set({ pillFollowUp: null })
        await bridge.openMain()
      }, true)
    if (p.action === 'dismiss_next')
      return mutate(async () => {
        if (get().pillFollowUp?.id === p.id) set({ pillFollowUp: null })
      }, true)
    if (p.action === 'start_next')
      return mutate(async () => {
        const follow = get().pillFollowUp
        if (!follow || follow.mode !== 'next_prompt' || follow.id !== p.id || timer.current || guard.locked)
          return
        if (isMainPlanningBusy(get()))
          return set({ pillFollowUp: { ...follow, notice: '请先完成或取消当前规划' } })
        const data = await db.load()
        if (!data.micro_steps.some((s) => s.id === p.id && !s.is_deleted && s.status !== 'completed'))
          return set({ pillFollowUp: null })
        await timer.start(p.id)
        set({ pillFollowUp: null, selected: p.id, composeOpen: false })
      }, true)
    return mutate(async () => {
      if (timer.current?.micro_step_id !== p.id || timer.waiting) return
      if (p.action === 'stuck') {
        await guard.split(get().data, p.id)
      } else if (p.action === 'complete') await finishRunning(p.id)
      else if (p.action === 'pause') {
        if (get().source === p.id) cancel()
        await timer.pause()
        set({ selected: p.id, pillFollowUp: null })
      }
    })
  }
  async function connect() {
    await bridge.on<boolean>('context:drag_hover', (hover) =>
      set({ dragHover: hover && get().activeContextTarget.scope !== 'none' }),
    )
    await bridge.on<ContextDrop>('context:dropped', (drop) => {
      void receiveDrop(drop)
    })
    await listenMain({
      ready: () => enqueue(() => publish(true)),
      detected: (e) => mutate(() => guard.detected(get().data, e), true),
      idle: (e) => mutate(() => guard.idle(e), true),
      returned: (token) => mutate(async () => guard.returned(get().data, token), true),
      tray: () => configure({ guard_enabled_default: !get().data.settings.guard_enabled_default }),
      close: () => guard.card && cardIntent({ token: guard.card.token, action: 'cancel' }),
      card: cardIntent,
      pill: pillIntent,
    })
  }
  return {
    ...initial,
    sendTaskMessage,
    cancelTaskContinue: () => {
      cancelTaskContinue()
      setTaskAttachmentTarget(null)
    },
    confirmTaskContinueProposal: confirmContinuation,
    updateTaskOutline,
    setTaskAttachmentTarget,
    selectHomeTask,
    snoozeTaskForToday,
    setHomeVisible: (homeVisible: boolean) => {
      if (!homeVisible) triage.invalidate()
      set({ homeVisible })
    },
    acceptHomeSuggestion: (suggestion: HomeSuggestion) => {
      const id = triage.take(suggestion)
      return !!id && selectHomeTask(id)
    },
    dismissHomeSuggestion: (suggestion: HomeSuggestion) => { triage.take(suggestion, true) },
    saveUserProfile: (patch: Partial<UserProfile>) => mutate(() => writeProfile(patch), true),
    consolidateProfileAndMemories,
    applyConsolidation,
    dismissConsolidation: () => applyConsolidation({ applyProfile: false, applyMemories: false }),
    dismissProfileSuggestion: () => set({ dialogueProfileHint: null }),
    applyProfileSuggestion: (patch?: ProfilePatch) => {
      const hint = get().dialogueProfileHint
      return mutate(async () => {
        if (!hint || get().dialogueProfileHint !== hint) return
        await writeProfile(profilePatchSchema.parse(cleanSuggestion(patch ?? hint.patch)))
        if (get().dialogueProfileHint === hint) set({ dialogueProfileHint: null })
      }, true)
    },
    setAllowLibraryAccess,
    pickContextFiles: () => acquire(() => contextBridge.pickFiles()),
    pickContextFolder: () => acquire(() => contextBridge.pickFolder()),
    addContextPaste: (text: string, name?: string) =>
      acquire(async () => [await contextBridge.registerPaste(text, name)]),
    addContextImage: (file: File) => acquire(async () => [await contextBridge.registerImage(file)]),
    dropContextFiles: (data: DataTransfer) =>
      contextBridge instanceof BrowserContextBridge
        ? acquire(() => contextBridge.registerDrop(data))
        : Promise.resolve(false),
    attachLibraryMaterial,
    removeContextSource,
    saveLibraryMaterial,
    addLibraryNote: (name: string, note_text: string, user_note = '') =>
      saveLibraryMaterial({ id: crypto.randomUUID(), name, note_text, user_note }),
    saveToLibrary: (id: string, user_note?: string) => saveLibraryMaterial({ id, user_note }),
    deleteLibraryMaterial: (id: string) =>
      changeMaterial(id, () => db.write('delete_library_material', { id })),
    relinkLibraryMaterial: (id: string) => changeMaterial(id, () => contextBridge.relink(id)),
    previewMaterial: (id: string, subpath?: string) => contextBridge.readExcerpt(id, subpath, 0, 2000),
    listMaterialEntries: async (id: string, subpath?: string) =>
      (await contextBridge.listEntries(id, subpath)).entries,
    editBelief,
    removeBelief: (key: string) => editBelief(key, ''),
    stepBackPlanning,
    openReplanGoal: (id: string) => openReview('goal', id),
    openReplanTask: (id: string) => openReview('task', id),
    replanGoal: (id: string, update = '') =>
      get().replanGoalId === id || openReview('goal', id) ? submitReplan(update) : Promise.resolve(),
    replanTask: (id: string, update = '') =>
      get().replanTaskId === id || openReview('task', id) ? submitReplan(update) : Promise.resolve(),
    setReplanUpdate: (replanUpdate: string) => set({ replanUpdate }),
    submitReplan,
    confirmReplanDraft: (draft: ReplanDraft, edited?: ReplanDraft['card']) =>
      saveReview(draft, () => confirmReplanDraft(db, draft, edited)),
    confirmReplanTaskDraft: (draft: ReplanTaskDraft, edited?: ReplanTaskDraft['card']) =>
      saveReview(draft, () => confirmReplanTaskDraft(db, timer, draft, edited)),
    confirmKeepCurrentPlan: (draft: Review, weeklyBudgetMin?: number) =>
      saveReview(draft, () => confirmKeepCurrentPlan(db, draft, weeklyBudgetMin)),
    dismissHealthSignal,
    openHealthThought,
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
    setThoughtThreadStance,
    acceptHandoff,
    openNewPlanning(mode?: W1['mode']) {
      const s = get()
      if (isMainPlanningBusy(s) || guard.locked || s.waiting) {
        set({ error: '请先完成或取消当前规划，再开启新规划' })
        return false
      }
      setTaskAttachmentTarget(null)
      set({
        ...locationFor('今日焦点'),
        settingsOpen: false,
        composeOpen: true,
        composeMode: mode ?? s.composeMode,
        error: '',
      })
      renewTarget()
      return true
    },
    closeNewPlanning: () => (isMainPlanningBusy(get()) ? set({ composeOpen: false }) : cancel()),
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
    clearPreferences: () =>
      mutate(() => savePreferences({ ...emptyData().execution_preferences, habits: prefs().habits }), true),
    listProcesses: () => enqueue(async () => set({ processes: await bridge.processes() })),
    completeOnboarding,
    openTour() {
      const s = get()
      const { waiting, data, card, guardState } = s
      if (
        isMainPlanningBusy(s) ||
        s.composeOpen ||
        s.thoughtSending ||
        waiting ||
        data.active_timer_state ||
        card ||
        guardState === 'idle_paused'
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
      return mutateHome(async () => {
        const backup = parseBackup(text)
        try {
          await secrets.clear()
        } catch {
          throw new Error('无法清除旧 API Key，已中止导入，原数据未覆盖。请检查凭据存储后重试。')
        }
        set({ hasKey: false })
        resetThoughts()
        resetPlanning()
        await guard.reset()
        await db.write('import_data', backup)
        revoked = true
        await timer.recover()
        set({ selected: '', selectedTaskId: null, justFinishedTaskId: null, error: '已导入。请重新配置 API Key 并确认联网披露。' })
      }, true)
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
          http,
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
          !data.goals.length &&
          !data.stages.length &&
          !data.tasks.length &&
          !data.micro_steps.length &&
          !waiting &&
          !data.active_timer_state &&
          !card &&
          guardState !== 'idle_paused'
        set({ ready: true, encrypted: secrets.isEncrypted, hasKey, tourOpen })
        weeklyTimer = setTimeout(() => void consolidateProfileAndMemories('weekly_auto'), 5000)
      })
    },
    dispose() {
      set({homeVisible:false})
      resetTaskContext()
      windowSession++
      clearTimeout(weeklyTimer)
      consolidationEpoch++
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
        if (!timer.current && Date.now() - lastHealthCheck >= 60000) {
          lastHealthCheck = Date.now()
          set({ healthSignals: health() })
        }
        if (timer.seconds !== get().seconds || today !== get().today || guard.card !== card) {
          set({ seconds: timer.seconds, today })
          await publish()
        }
      }),
    minimizeWindow: () => { set({homeVisible:false}); return bridge.minimizeWindow() },
    toggleMaximizeWindow: () => bridge.toggleMaximizeWindow(),
    hideMainWindow: () => { set({homeVisible:false}); return bridge.hideMainWindow() },
    setSettingsOpen: (settingsOpen: boolean) => set({ settingsOpen }),
    navigate(page: Page) {
      const s = get()
      if (page !== '今日焦点' && s.composeOpen && !isMainPlanningBusy(s)) resetPlanning()
      if (!s.refining)
        set({
          ...locationFor(page),
          settingsOpen: page === '设置中心',
          ...(page !== '今日焦点' && s.composeOpen && !isMainPlanningBusy(s) && { composeOpen: false }),
        })
    },
    dismiss: () => set({ error: '' }),

    quickStart: (title: string) =>
      mutateHome(async () => {
        if (!title.trim()) throw new Error('请输入任务标题')
        if (timer.current) throw new Error('请先暂停当前计时')
        if (isMainPlanningBusy(get())) throw new Error('请先完成或取消当前草案')
        if (get().planningSources.length) resetPlanning()
        const stepId = crypto.randomUUID()
        await db.write('quick_start', {
          task_id: crypto.randomUUID(),
          step_id: stepId,
          title: title.trim(),
          est_minutes: 3,
        })
        await timer.start(stepId)
        set({ ...locationFor('今日焦点'), selected: stepId, selectedTaskId: null, composeOpen: false })
      }),
    start: (id: string) =>
      mutateHome(async () => {
        if (isMainPlanningBusy(get())) throw new Error('请先完成或取消当前规划，再开始计时')
        if (get().planningSources.length) resetPlanning()
        await timer.start(id)
        const selectedTaskId = get().data.micro_steps.find(s => s.id === id)?.task_id ?? null
        set({ ...locationFor('今日焦点'), selected: id, selectedTaskId, composeOpen: false })
      }),
    pause: () => mutate(() => timer.pause()),
    complete: (id: string) =>
      mutateHome(async () => {
        if (timer.current?.micro_step_id === id) return finishRunning(id)
        else await db.write('change', { kind: 'complete', id, at: Date.now() })
        await boost(id)
        set({ selected: '' })
        await markFinished(id)
      }),
    change: (p: Change) => homeWrite(() => {
      const affectedTasks = () => get().data.tasks.filter(t => p.kind === 'delete_parent' &&
        (p.parent === 'goal' ? t.goal_id : p.parent === 'stage' ? t.stage_id : t.id) === p.id)
      if (p.kind === 'delete_parent' && affectedTasks().some(t =>
        t.id === get().taskContinueTaskId || t.id === get().taskAttachmentTaskId)) resetTaskContext()
      return mutate(async () => {
        if (p.kind === 'delete') {
          if (get().source === p.id) cancel()
          if (timer.current?.micro_step_id === p.id) await timer.pause()
        }
        if (p.kind === 'delete' || p.kind === 'delete_parent' || p.kind === 'complete')
          set({ pillFollowUp: null })
        if (p.kind === 'delete_parent') {
          const { data, source, target } = get()
          const children = new Set(affectedTasks().map(t => t.id))
          const inside = (id?: string) => data.micro_steps.some((s) => s.id === id && children.has(s.task_id))
          if (inside(timer.current?.micro_step_id)) {
            await timer.pause()
            await guard.reset()
          }
          if (
            inside(source) ||
            target?.[`${p.parent}_id`] === p.id ||
            children.has(get().replanTaskId ?? '') ||
            (p.parent === 'goal' && get().replanGoalId === p.id)
          )
            resetPlanning()
          if (inside(get().selected)) set({ selected: '' })
        }
        await db.write('change', p)
        if (p.kind === 'complete') {
          await boost(p.id)
          await markFinished(p.id)
        }
      })
    }),
    add: (id: string, title: string) =>
      mutateHome(async () => {
        await db.write('change', {
          kind: 'add',
          id,
          step: { id: crypto.randomUUID(), title, est_minutes: 5 },
        })
        set({ pillFollowUp: null })
      }),
    saveKey: (key: string) => {
      if (!key.trim()) { triage.invalidate(); set({hasKey:false}); resetTaskContext() }
      const revision = consentRevision
      return mutate(async () => {
        key = key.trim()
        if (key) {
          await secrets.set(key)
          await db.write('save_settings', { disclosure_accepted: true })
          if (revision === consentRevision) revoked = false
        } else await secrets.clear()
        if (desktop) await db.write('clear_plaintext_api_key')
        set({ hasKey: !!key })
      }, true)
    },
    consent: (value: boolean) => {
      const revision = ++consentRevision
      if (!value) {
        revoked = true
        triage.invalidate()
        resetTaskContext()
        consolidationEpoch++
      }
      return mutate(async () => {
        await db.write('save_settings', { disclosure_accepted: value })
        if (revision === consentRevision) revoked = !value
      }, true)
    },
    clearLogs: () => mutate(() => db.write('clear_debug_logs')),
    clear() {
      return mutateHome(async () => {
        resetThoughts()
        resetPlanning()
        await guard.reset()
        await timer.clear()
        set({ selected: '', selectedTaskId: null, justFinishedTaskId: null })
      }, true)
    },
    cancel,
    begin(
      mode: W1['mode'],
      input: string,
      pace: W1['pace'] = prefs().step_mode,
      protocol: W1Protocol = 'v2',
    ) {
      if (isMainPlanningBusy(get())) return Promise.resolve()
      setTaskAttachmentTarget(null)
      set({ composeMode: mode, planningInput: input })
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
      const next =
        frame.type === 'question' ? answerW1(flow, frame.question, answer) : answerCoachW1(flow, answer)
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
      const goal = data.goals.find((g) => g.id === goal_id && !g.is_deleted)
      const stage = data.stages.find((s) => s.id === stage_id && !s.is_deleted && s.goal_id === goal_id)
      const task = data.tasks.find((t) => t.id === task_id && !t.is_deleted && t.goal_id === goal_id && t.stage_id === stage_id)
      if (!goal || !stage || (task_id !== undefined && !task)) return set({ error: '目标、阶段或任务不存在或归属不符' })
      const previousSources = get().planningSources
      set({ planningSources: [] })
      release(previousSources)
      renewTarget()
      const { recent_completed_steps, effective_total_sec } = goalSnapshot(data, goal)
      const extra = { stages: data.stages, recent_completed_steps, effective_total_sec,
        completed_tasks: data.tasks.filter((t) => t.goal_id === goal.id && !t.is_deleted && t.status === 'completed').map((t) => t.title) }
      const spec = task
        ? requestExpandTask(goal, stage, task, prefs(), data.ai_memories, extra)
        : requestExpandStage(goal, stage, data.stages, prefs(), data.ai_memories, extra)
      return ask(spec, null, { target: { goal_id, stage_id, task_id } })
    },
    openSplit: (id: string) => {
      const s = get()
      if (guard.locked || s.waiting || isMainPlanningBusy(s) ||
          !s.data.micro_steps.some(m => m.id === id && !m.is_deleted && m.status !== 'completed')) return false
      set({ source: id, reason: '', error: '' })
      return true
    },
    chooseReason: (reason: string) => { if (get().source && !get().loading) set({reason}) },
    split: async (id: string, reason = '') => {
      let request: RequestSpec | null = null
      const started = generation
      await enqueue(async () => {
        if (started !== generation) return
        const { data, loading, source, target } = get()
        if (
          loading || get().draft || get().waiting ||
          guard.locked ||
          target ||
          get().pending ||
          (isMainPlanningBusy(get()) && source !== id) ||
          !data.micro_steps.some((s) => s.id === id && !s.is_deleted && s.status !== 'completed')
        )
          return
        set({ source: id, reason })
        request = splitSpec(id, reason)
      })
      if (request && generation === started && get().source === id && !guard.locked)
        await ask(request, null, { source: id, reason })
    },
    confirm: (draft: Draft, exit?: Exit, editedCard?: Draft['card']) => {
      if (get().draft !== draft || get().pending) return Promise.resolve()
      stopMain()
      set({ loading: false, refining: false, pending: true })
      return mutate(async () => {
        if (get().draft !== draft) return
        if (draft.linkedMaterialIds)
          draft.linkedMaterialIds = draft.linkedMaterialIds.filter(id=>get().planningSources.some(m=>m.persisted && m.id===id))
        if (editedCard && editedCard.type === draft.card.type)
          draft.card = { ...editedCard, memory_note: draft.card.memory_note }
        try {
          const id = await confirmDraft(db, timer, draft, exit)
          if (id) {
            const selectedTaskId = exit === 'today' || exit === 'start'
              ? (await db.load()).micro_steps.find(step => step.id === id && !step.is_deleted)?.task_id ?? null
              : null
            set({
              ...locationFor(exit === 'later' ? '目标清单' : '今日焦点'),
              ...(exit === 'later' && {
                plannerTab: draft.card.type === 'goal_detail_card' || draft.target ? 'goals' : 'tasks',
              }),
              selected: exit === 'later' ? '' : id,
              selectedTaskId, justFinishedTaskId: null,
            })
          }
        } finally {
          if (draft.committed) resetPlanning()
        }
      }).finally(() => set({ pending: false }))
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
