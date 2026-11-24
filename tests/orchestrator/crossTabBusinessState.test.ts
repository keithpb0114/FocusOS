import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrowserStorageAdapter, ENTITIES_STORAGE_KEY, type CommitActionPlanPayload } from '../../src/adapters';
import { createFocusStore, type FocusStoreState } from '../../src/orchestrator';
import { formatTimerClock } from '../../src/orchestrator/timerService';

const startTime = new Date(2026, 10, 23, 14).getTime();
const timestamp = new Date(startTime).toISOString();
const entityDates = { created_at: timestamp, updated_at: timestamp, sort_order: 0 };

function plan(): CommitActionPlanPayload {
  return {
    goal: {
      id: 'goal', title: '准备交付', status: 'active', background_summary: '周五提交', ...entityDates,
    },
    stages: [{
      id: 'stage', goal_id: 'goal', title: '搭出结构', done_signal: '有标题', status: 'active', ...entityDates,
    }],
    tasks: [{
      id: 'task', goal_id: 'goal', stage_id: 'stage', title: '先搭框架', status: 'active',
      background_summary: '', ...entityDates,
    }, {
      id: 'pending', goal_id: 'goal', stage_id: 'stage', title: '准备附件', status: 'pending_split',
      background_summary: '', ...entityDates, sort_order: 1,
    }],
    microSteps: [{
      id: 'step', task_id: 'task', title: '复制两个标题', est_minutes: 5, status: 'todo',
      elapsed_seconds: 0, stuck_count: 0, completed_at: null, ...entityDates,
    }],
  };
}

async function createTabs({ webLocks = false }: { webLocks?: boolean } = {}) {
  const data = new Map<string, string>();
  let failNextRead = false;
  let failNextWrite = false;
  const backing = {
    getItem: (key: string) => {
      if (key === ENTITIES_STORAGE_KEY && failNextRead) {
        failNextRead = false;
        throw new Error('Injected read failure');
      }
      return data.get(key) ?? null;
    },
    setItem: (key: string, value: string) => {
      if (key === ENTITIES_STORAGE_KEY && failNextWrite) {
        failNextWrite = false;
        throw new Error('Injected quota failure');
      }
      data.set(key, value);
    },
    removeItem: (key: string) => { data.delete(key); },
  };
  const page = Object.assign(new EventTarget(), { navigator: globalThis.navigator });
  if (webLocks) {
    vi.stubGlobal('window', page);
    vi.stubGlobal('localStorage', backing);
  }
  const newStorage = () => new BrowserStorageAdapter(webLocks ? undefined : { storage: backing });
  const storage = newStorage();
  await storage.commitActionPlan(plan());

  let time = startTime;
  const openStore = async () => {
    const store = createFocusStore({ storage: newStorage(), now: () => new Date(time) });
    await store.getState().hydrate();
    return store;
  };
  return {
    storage, backing, page, openStore,
    setElapsed: (seconds: number) => { time = startTime + seconds * 1000; },
    failRead: () => { failNextRead = true; },
    failWrite: () => { failNextWrite = true; },
  };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('P0-10 cross-tab business state', () => {
  it.each([
    ['goal summary', (s) => s.updateGoalBackgroundSummary('goal', '旧页摘要')],
    ['goal title', (s) => s.renameGoal('goal', '旧目标名')],
    ['stage title', (s) => s.renameStage('stage', '旧阶段名')],
    ['task summary', (s) => s.updateTaskBackgroundSummary('task', '旧任务摘要')],
    ['task title', (s) => s.renameTask('task', '旧任务名')],
    ['step title', (s) => s.renameMicroStep('step', '旧步骤名')],
    ['new step under pending task', (s) => s.addMicroStep('pending', '打开附件')],
  ] satisfies Array<[string, (state: FocusStoreState) => Promise<unknown>]>)('rejects a stale %s update, refreshes the tree and allows the next plan', async (_name, edit) => {
    const { openStore, storage, backing } = await createTabs({ webLocks: true });
    const a = await openStore();
    const b = await openStore();
    expect(b.getState().goalTree.goals).toHaveLength(1);

    const [, editResult] = await Promise.all([a.getState().clearBusinessData(), edit(b.getState())]);
    expect(editResult).toEqual({ ok: false, error: expect.stringContaining('界面已同步') });
    expect(b.getState().goalTree).toEqual({ goals: [], looseTasks: [] });
    expect(b.getState().lastError).toContain('界面已同步');
    expect(JSON.parse(backing.getItem(ENTITIES_STORAGE_KEY)!)).toMatchObject({
      goals: [], stages: [], tasks: [], microSteps: [], stepSessions: [],
    });
    await expect(storage.commitActionPlan(plan())).resolves.toBeUndefined();
    expect((await storage.getGoalTree()).goals).toHaveLength(1);
  });

  it('validates the full ancestor chain and leaves stale persisted data untouched', async () => {
    const { storage, backing } = await createTabs();
    const snapshot = JSON.parse(backing.getItem(ENTITIES_STORAGE_KEY)!);
    const orphaned = JSON.stringify({ ...snapshot, goals: [] });
    backing.setItem(ENTITIES_STORAGE_KEY, orphaned);
    await expect(storage.updateMicroStep('step', { title: '旧步骤名' })).rejects.toMatchObject({
      code: 'ENTITY_NOT_FOUND_OR_CLEARED',
    });
    await expect(storage.updateTask('task', { title: '旧任务名' })).rejects.toMatchObject({
      code: 'ENTITY_NOT_FOUND_OR_CLEARED',
    });
    expect(backing.getItem(ENTITIES_STORAGE_KEY)).toBe(orphaned);
  });

  it('preserves the existing business snapshot if a transaction cannot read it', async () => {
    const { storage, backing, failRead } = await createTabs({ webLocks: true });
    const saved = backing.getItem(ENTITIES_STORAGE_KEY);
    failRead();
    await expect(storage.commitActionPlan({ tasks: [], microSteps: [] })).rejects.toThrow('Injected read failure');
    expect(backing.getItem(ENTITIES_STORAGE_KEY)).toBe(saved);
  });

  it('settles a shared active segment once, preserving the observed seconds after clock rollback', async () => {
    const { openStore, setElapsed, storage } = await createTabs({ webLocks: true });
    const a = await openStore();
    await a.getState().startStepTimer('step');
    setElapsed(65);
    a.getState().tickTimer();

    const b = await openStore();
    expect(b.getState().goalTree.goals[0].stages[0].tasks[0].microSteps[0].status).toBe('running');
    expect(await storage.listStepSessions()).toEqual([]);
    await b.getState().completeStep('step');
    expect(b.getState().lastError).toContain('另一个页面');
    expect(await storage.listStepSessions()).toEqual([]);

    setElapsed(10);
    a.getState().tickTimer();
    const state = a.getState();
    expect(formatTimerClock(state.activeTimer, state.timerNowMs)).toBe('01:05');
    setElapsed(120);
    a.getState().tickTimer();
    setElapsed(30);
    await a.getState().completeStep('step');
    await b.getState().completeStep('step');
    expect((await storage.listStepSessions()).map((session) => session.duration_seconds)).toEqual([120]);
    expect(a.getState().todayAchievement.totalSeconds).toBe(120);
  });

  it('recovers a released browser timer once and discards a late settlement from its previous owner', async () => {
    const { openStore, page, setElapsed, storage } = await createTabs({ webLocks: true });
    const a = await openStore();
    await a.getState().startStepTimer('step');
    setElapsed(65);
    a.getState().tickTimer();
    page.dispatchEvent(new Event('pagehide'));

    const [b] = await Promise.all([openStore(), openStore()]);
    const recovered = b.getState().goalTree.goals[0].stages[0].tasks[0].microSteps[0];
    expect(recovered).toMatchObject({ status: 'paused', elapsed_seconds: 65 });
    setElapsed(120);
    await a.getState().completeStep('step');
    expect((await storage.listStepSessions()).map((session) => session.duration_seconds)).toEqual([65]);
  });

  it('preserves the active lease and avoids partial writes when a timer settlement fails', async () => {
    const { openStore, setElapsed, storage, failWrite } = await createTabs();
    const a = await openStore();
    await a.getState().startStepTimer('step');
    setElapsed(65);
    failWrite();
    await expect(a.getState().pauseStepTimer()).rejects.toThrow('Injected quota failure');
    const b = await openStore();
    expect(b.getState().goalTree.goals[0].stages[0].tasks[0].microSteps[0].status).toBe('running');
    expect(await storage.listStepSessions()).toEqual([]);
    await a.getState().pauseStepTimer();
    expect((await storage.listStepSessions()).map((session) => session.duration_seconds)).toEqual([65]);
  });
});
