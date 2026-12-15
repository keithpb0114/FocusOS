import { create } from 'zustand'
import { BrowserMockBridge, TauriDesktopBridge, type DesktopBridge } from '../adapters/desktopBridge'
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
  DesktopPlaintextStore,
  type SecretStoreAdapter,
} from '../adapters/secretStore'
import { TauriHttpAdapter, ViteProxyHttpAdapter } from '../adapters/httpAdapter'
import { splitSessionAcrossMidnight, toLocalDateString } from '../domain/time'
import {
  DeepSeekClient,
  answerW1,
  beginW1,
  pickW1,
  requestW1,
  requestW2,
  reasons,
  type W1,
  type Frame,
  type RequestSpec,
} from '../workflows'
import { confirmDraft, type Draft, type Exit } from './confirmGateways'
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
const desktop = runtime === 'tauri'
const bridge = desktop ? new TauriDesktopBridge() : new BrowserMockBridge()
export const useFocusStore = createFocusStore(bridge, runtime)

export { reasons }
export type { Draft, W1 }
type Page = '今日焦点' | '目标清单' | '设置中心'
const initial = {
  data: emptyData(),
  page: '今日焦点' as Page,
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
  frame: null as Frame | null,
  draft: null as Draft | null,
}

function workspace(set: (state: Partial<typeof initial>) => void, get: () => typeof initial) {
  let db: StorageAdapter, secrets: SecretStoreAdapter, timer: TimerService, client: DeepSeekClient
  let serial = Promise.resolve()
  let generation = 0,
    revoked = false
  function enqueue(action: () => Promise<void>) {
    serial = serial.then(action).catch((error) => set({ error: String(error) }))
    return serial
  }
  async function refresh() {
    const data = await db.load()
    data.settings.api_key = null
    set({ data, seconds: timer.seconds, waiting: timer.waiting, today: toLocalDateString() })
  }
  function mutate(action: () => Promise<void>) {
    return enqueue(async () => {
      set({ error: '' })
      try {
        await action()
      } finally {
        await refresh()
      }
    })
  }
  function cancel() {
    generation++
    set({ loading: false, flow: null, source: '', frame: null, draft: null, error: '' })
  }
  async function ask(spec: RequestSpec, flow: W1 | null, source = '') {
    if (get().loading) return
    const token = ++generation
    set({ loading: true, error: '', source })
    try {
      const key = await secrets.get()
      if (token !== generation) return
      const frame = await client.run(spec, key ?? '', () => token === generation)
      if (token !== generation) return
      const draft = 'steps' in frame ? { card: frame, source, mode: spec.mode } : null
      set({ frame, draft, flow })
    } catch (error) {
      if (token === generation) set({ error: String(error) })
    } finally {
      if (token === generation) set({ loading: false })
    }
  }
  return {
    ...initial,
    init: () =>
      enqueue(async () => {
        if (get().ready) return
        db = desktop ? new SqliteStorageAdapter() : new BrowserStorageAdapter()
        secrets = desktop ? new DesktopPlaintextStore(db) : new BrowserPlaintextStore()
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
        await timer.recover()
        await refresh()
        set({ ready: true, encrypted: secrets.isEncrypted, hasKey: !!(await secrets.get()) })
      }),
    tick: () =>
      enqueue(async () => {
        if (!get().ready) return
        await timer.tick()
        const today = toLocalDateString()
        if (timer.seconds !== get().seconds || today !== get().today) set({ seconds: timer.seconds, today })
      }),
    navigate: (page: Page) => set({ page }),
    dismiss: () => set({ error: '' }),

    start: (id: string) =>
      mutate(async () => {
        await timer.start(id)
        set({ page: '今日焦点', selected: id })
      }),
    pause: () => mutate(() => timer.pause()),
    complete: (id: string) =>
      mutate(async () => {
        if (timer.current?.micro_step_id === id) await timer.pause(true)
        else await db.write('change', { kind: 'complete', id, at: Date.now() })
        set({ selected: '' })
      }),
    change: (p: Change) =>
      mutate(async () => {
        if (p.kind === 'delete' && timer.current?.micro_step_id === p.id) await timer.pause()
        await db.write('change', p)
      }),
    add: (id: string, title: string) =>
      mutate(() =>
        db.write('change', { kind: 'add', id, step: { id: crypto.randomUUID(), title, est_minutes: 5 } }),
      ),
    saveKey: (key: string) =>
      mutate(async () => {
        if (key) await secrets.set(key)
        else await secrets.clear()
        set({ hasKey: !!key })
      }),
    consent: (value: boolean) => {
      if (!value) revoked = true
      return mutate(async () => {
        await db.write('save_settings', { disclosure_accepted: value })
        revoked = !value
      })
    },
    clearLogs: () => mutate(() => db.write('clear_debug_logs')),
    clear: () =>
      mutate(async () => {
        cancel()
        await timer.clear()
        set({ selected: '' })
      }),
    cancel,
    begin: (mode: W1['mode'], input: string, pace: W1['pace']) => {
      const flow = beginW1(mode, input, pace)
      return ask(requestW1(flow), flow)
    },
    answer: (answer: string, skip = false) => {
      const { flow, frame } = get()
      if (!flow || frame?.type !== 'question') return
      const next = answerW1(flow, frame.question, answer)
      return ask(requestW1(next, skip), next)
    },
    switchFlow: (answer: string) => {
      const { flow, frame } = get()
      if (!flow || frame?.type !== 'question') return
      const next = answerW1(flow, frame.question, answer)
      next.mode = flow.mode === 'single_task' ? 'brain_dump' : 'single_task'
      next.questions = 0
      return ask(requestW1(next), next)
    },
    pick: (item: string) => {
      const next = pickW1(get().flow!, item)
      return ask(requestW1(next), next)
    },
    split: (id: string, reason = '') => {
      const { data } = get()
      const step = data.micro_steps.find((s) => s.id === id && !s.is_deleted)
      if (!step) return
      const spec = requestW2(
        data.tasks.find((t) => t.id === step.task_id)!,
        step,
        reason,
      )
      if (spec) return ask(spec, null, id)
      set({ source: id, error: '' })
    },
    confirm: (draft: Draft, exit?: Exit) =>
      mutate(async () => {
        if (get().draft !== draft) return
        try {
          const id = await confirmDraft(db, timer, draft, exit)
          if (id)
            set({ page: exit === 'later' ? '目标清单' : '今日焦点', selected: exit === 'later' ? '' : id })
        } finally {
          if (draft.committed) cancel()
        }
      }),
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
