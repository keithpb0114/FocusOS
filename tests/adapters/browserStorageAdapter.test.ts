import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BrowserStorageAdapter,
  ENTITIES_STORAGE_KEY,
  SETTINGS_STORAGE_KEY,
  SqliteStorageAdapter,
  type StorageLike,
} from '../../src/adapters';
import type {
  Goal,
  MicroStep,
  ScheduleBlock,
  Stage,
  StepSession,
  Task,
} from '../../src/domain';

function createMapStorage(initial?: Record<string, string>): {
  storage: StorageLike;
  rawMap: Map<string, string>;
} {
  const rawMap = new Map<string, string>(Object.entries(initial ?? {}));
  const storage: StorageLike = {
    getItem(key) {
      return rawMap.has(key) ? (rawMap.get(key) ?? null) : null;
    },
    setItem(key, value) {
      rawMap.set(key, value);
    },
    removeItem(key) {
      rawMap.delete(key);
    },
  };
  return { storage, rawMap };
}

function makeGoal(id: string, sortOrder = 0): Goal {
  return {
    id,
    title: `目标 ${id}`,
    status: 'active',
    background_summary: '初始背景摘要',
    sort_order: sortOrder,
    created_at: '2026-11-21T09:00:00.000Z',
    updated_at: '2026-11-21T09:00:00.000Z',
  };
}

function makeStage(id: string, goalId: string, sortOrder = 0): Stage {
  return {
    id,
    goal_id: goalId,
    title: `阶段 ${id}`,
    done_signal: '完成信号',
    status: 'active',
    sort_order: sortOrder,
    created_at: '2026-11-21T09:00:00.000Z',
    updated_at: '2026-11-21T09:00:00.000Z',
  };
}

function makeTask(id: string, goalId: string | null, stageId: string | null, sortOrder = 0): Task {
  return {
    id,
    goal_id: goalId,
    stage_id: stageId,
    title: `任务 ${id}`,
    status: 'active',
    background_summary: goalId === null ? '眼前一件事背景摘要' : '',
    sort_order: sortOrder,
    created_at: '2026-11-21T09:00:00.000Z',
    updated_at: '2026-11-21T09:00:00.000Z',
  };
}

function makeStep(id: string, taskId: string, sortOrder = 0): MicroStep {
  return {
    id,
    task_id: taskId,
    title: `步骤 ${id}`,
    est_minutes: 5,
    status: 'todo',
    elapsed_seconds: 0,
    stuck_count: 0,
    sort_order: sortOrder,
    completed_at: null,
    created_at: '2026-11-21T09:00:00.000Z',
    updated_at: '2026-11-21T09:00:00.000Z',
  };
}

function makeBlock(id: string, taskId: string, date = '2026-11-21', sortOrder = 0): ScheduleBlock {
  return {
    id,
    task_id: taskId,
    schedule_date: date,
    slot_type: 'morning',
    start_time: null,
    end_time: null,
    status: 'scheduled',
    sort_order: sortOrder,
    created_at: '2026-11-21T09:00:00.000Z',
    updated_at: '2026-11-21T09:00:00.000Z',
  };
}

function makeSession(id: string, stepId: string, date = '2026-11-21'): StepSession {
  return {
    id,
    micro_step_id: stepId,
    started_at: '2026-11-21T09:00:00.000Z',
    ended_at: '2026-11-21T09:05:00.000Z',
    duration_seconds: 300,
    session_date: date,
  };
}

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (full.endsWith('.ts')) {
      results.push(full);
    }
  }
  return results;
}

describe('adapters/storage/BrowserStorageAdapter & SqliteStorageAdapter', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('双键分离持久化：clearBusinessData 清空业务实体但不删除 api_key 与 disclosure_accepted', async () => {
    const { storage, rawMap } = createMapStorage();
    const adapter = new BrowserStorageAdapter({ storage });

    await adapter.saveSetting('api_key', 'sk-test-12345');
    await adapter.saveSetting('disclosure_accepted', 'true');
    await adapter.saveSetting('disclosure_accepted_at', '2026-11-21T09:00:00.000Z');
    await adapter.upsertGoal(makeGoal('g1'));

    expect(rawMap.has(ENTITIES_STORAGE_KEY)).toBe(true);
    expect(rawMap.has(SETTINGS_STORAGE_KEY)).toBe(true);

    await adapter.clearBusinessData();

    expect(await adapter.listGoals()).toEqual([]);
    expect(await adapter.getSettings()).toEqual({
      api_key: 'sk-test-12345',
      disclosure_accepted: true,
      disclosure_accepted_at: '2026-11-21T09:00:00.000Z',
    });
  });

  it('支持设置读写删与类型转换', async () => {
    const adapter = new BrowserStorageAdapter();
    expect(await adapter.getSettings()).toEqual({
      api_key: null,
      disclosure_accepted: false,
      disclosure_accepted_at: null,
    });

    await adapter.saveSetting('api_key', 'sk-abc');
    await adapter.saveSetting('disclosure_accepted', 'true');
    expect(await adapter.getSettings()).toEqual({
      api_key: 'sk-abc',
      disclosure_accepted: true,
      disclosure_accepted_at: null,
    });

    await adapter.deleteSetting('api_key');
    expect(await adapter.getSettings()).toEqual({
      api_key: null,
      disclosure_accepted: true,
      disclosure_accepted_at: null,
    });

    const { storage: rawSeedStorage } = createMapStorage({
      [SETTINGS_STORAGE_KEY]: JSON.stringify({
        api_key: 'sk-seed',
        disclosure_accepted: true,
      }),
    });
    const seededAdapter = new BrowserStorageAdapter({ storage: rawSeedStorage });
    expect(await seededAdapter.getSettings()).toEqual({
      api_key: 'sk-seed',
      disclosure_accepted: true,
      disclosure_accepted_at: null,
    });
  });

  it('非 DOM、SecurityError 与损坏 JSON 均可安全降级', async () => {
    const nonDomAdapter = new BrowserStorageAdapter();
    expect(nonDomAdapter.isMemoryFallback).toBe(true);

    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('SecurityError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    });
    const restrictedAdapter = new BrowserStorageAdapter();
    expect(restrictedAdapter.isMemoryFallback).toBe(true);
    await restrictedAdapter.upsertGoal(makeGoal('g-mem'));
    expect((await restrictedAdapter.listGoals()).map((g) => g.id)).toEqual(['g-mem']);

    const { storage } = createMapStorage({
      [ENTITIES_STORAGE_KEY]: '{broken-json',
      [SETTINGS_STORAGE_KEY]: 'not-json',
    });
    const corruptAdapter = new BrowserStorageAdapter({ storage });
    expect(await corruptAdapter.listGoals()).toEqual([]);
    expect(await corruptAdapter.getSettings()).toEqual({
      api_key: null,
      disclosure_accepted: false,
      disclosure_accepted_at: null,
    });
  });

  it('入参与返回值均经过深拷贝隔离', async () => {
    const adapter = new BrowserStorageAdapter();
    const goal = makeGoal('g1');
    await adapter.upsertGoal(goal);
    goal.title = '外部篡改';

    const list = await adapter.listGoals();
    expect(list[0]?.title).toBe('目标 g1');
    list[0]!.title = '再次篡改';

    const tree = await adapter.getGoalTree();
    expect(tree.goals[0]?.goal.title).toBe('目标 g1');
    tree.goals[0]!.goal.title = '树篡改';

    expect((await adapter.listGoals())[0]?.title).toBe('目标 g1');

    const settings = await adapter.getSettings();
    settings.disclosure_accepted = true;
    expect((await adapter.getSettings()).disclosure_accepted).toBe(false);
  });

  it('commitActionPlan 支持长期大目标与眼前一件事提交并按 sort_order 排序', async () => {
    const adapter = new BrowserStorageAdapter();

    await adapter.commitActionPlan({
      goal: makeGoal('g1', 1),
      stages: [makeStage('s2', 'g1', 2), makeStage('s1', 'g1', 1)],
      tasks: [makeTask('t1', 'g1', 's1', 0)],
      microSteps: [makeStep('ms2', 't1', 2), makeStep('ms1', 't1', 1)],
      scheduleBlocks: [makeBlock('b1', 't1')],
    });

    await adapter.commitActionPlan({
      goal: null,
      stages: [],
      tasks: [makeTask('t-loose', null, null, 0)],
      microSteps: [makeStep('ms-loose', 't-loose', 0)],
    });

    const tree = await adapter.getGoalTree();
    expect(tree.goals).toHaveLength(1);
    expect(tree.goals[0]?.goal.background_summary).toBe('初始背景摘要');
    expect(tree.goals[0]?.stages.map((s) => s.stage.id)).toEqual(['s1', 's2']);
    expect(tree.goals[0]?.stages[0]?.tasks[0]?.microSteps.map((m) => m.id)).toEqual([
      'ms1',
      'ms2',
    ]);

    expect(tree.looseTasks).toHaveLength(1);
    expect(tree.looseTasks[0]?.task.id).toBe('t-loose');
    expect(tree.looseTasks[0]?.task.background_summary).toBe('眼前一件事背景摘要');
  });

  it('commitActionPlan 遇到非法外键或 QuotaExceededError 时全量回滚且无部分写入', async () => {
    const { storage, rawMap } = createMapStorage();
    const adapter = new BrowserStorageAdapter({ storage });
    await adapter.upsertGoal(makeGoal('g-existing'));
    const beforeRaw = rawMap.get(ENTITIES_STORAGE_KEY);

    await expect(
      adapter.commitActionPlan({
        tasks: [makeTask('t-bad', 'g-missing', null)],
        microSteps: [],
      }),
    ).rejects.toThrow();
    expect(rawMap.get(ENTITIES_STORAGE_KEY)).toBe(beforeRaw);

    await expect(
      adapter.commitActionPlan({
        tasks: [makeTask('t-bad-stage', null, 's-missing')],
        microSteps: [],
      }),
    ).rejects.toThrow();
    expect(rawMap.get(ENTITIES_STORAGE_KEY)).toBe(beforeRaw);

    await expect(
      adapter.commitActionPlan({
        goal: makeGoal('g2'),
        stages: [makeStage('s-g2', 'g2')],
        tasks: [makeTask('t-mismatch', 'g-existing', 's-g2')],
        microSteps: [],
      }),
    ).rejects.toThrow(/不一致/);
    expect(rawMap.get(ENTITIES_STORAGE_KEY)).toBe(beforeRaw);

    await expect(
      adapter.commitActionPlan({
        tasks: [makeTask('t-ok', null, null)],
        microSteps: [makeStep('ms-orphan', 't-missing')],
      }),
    ).rejects.toThrow(/不存在的 Task/);
    expect(rawMap.get(ENTITIES_STORAGE_KEY)).toBe(beforeRaw);

    await expect(
      adapter.commitActionPlan({
        tasks: [makeTask('t-ok-2', null, null)],
        microSteps: [makeStep('ms-ok-2', 't-ok-2')],
        scheduleBlocks: [makeBlock('b-orphan', 't-missing')],
      }),
    ).rejects.toThrow(/不存在的 Task/);
    expect(rawMap.get(ENTITIES_STORAGE_KEY)).toBe(beforeRaw);

    const quotaStorage: StorageLike = {
      getItem: (key) => storage.getItem(key),
      removeItem: (key) => storage.removeItem(key),
      setItem: (key, value) => {
        if (key === ENTITIES_STORAGE_KEY) {
          throw new Error('QuotaExceededError');
        }
        storage.setItem(key, value);
      },
    };
    const quotaAdapter = new BrowserStorageAdapter({ storage: quotaStorage });

    await expect(
      quotaAdapter.commitActionPlan({
        tasks: [makeTask('t-new', null, null)],
        microSteps: [makeStep('ms-new', 't-new')],
      }),
    ).rejects.toThrow('QuotaExceededError');

    expect((await adapter.getGoalTree()).looseTasks).toEqual([]);
  });

  it('级联删除严格等价于 SQLite ON DELETE CASCADE', async () => {
    const adapter = new BrowserStorageAdapter();

    // 准备两棵 Goal 树与一个眼前一件事任务
    await adapter.commitActionPlan({
      goal: makeGoal('g1'),
      stages: [makeStage('s1', 'g1'), makeStage('s2', 'g1')],
      tasks: [
        makeTask('t1', 'g1', 's1'),
        makeTask('t2', 'g1', 's2'),
        makeTask('t-direct', 'g1', null),
        makeTask('t-loose', null, null),
      ],
      microSteps: [
        makeStep('ms1', 't1'),
        makeStep('ms2', 't2'),
        makeStep('ms-direct', 't-direct'),
        makeStep('ms-loose', 't-loose'),
      ],
      scheduleBlocks: [
        makeBlock('b1', 't1'),
        makeBlock('b2', 't2'),
        makeBlock('b-loose', 't-loose'),
      ],
    });
    await adapter.appendStepSession(makeSession('ss1', 'ms1'));
    await adapter.appendStepSession(makeSession('ss2', 'ms2'));
    await adapter.appendStepSession(makeSession('ss-loose', 'ms-loose'));

    // 1. deleteMicroStep 仅清除单步及关联 step_sessions，保留父任务的 schedule_blocks
    await adapter.deleteMicroStep('ms1');
    expect((await adapter.listStepSessions()).map((s) => s.id)).toEqual(['ss2', 'ss-loose']);
    expect((await adapter.listScheduleBlocks()).map((b) => b.id)).toEqual(['b1', 'b2', 'b-loose']);

    // 2. deleteTask 清除 Task、剩余 MicroStep、StepSession 与 ScheduleBlock
    await adapter.deleteTask('t1');
    expect((await adapter.listScheduleBlocks()).map((b) => b.id)).toEqual(['b2', 'b-loose']);

    // 3. deleteStage 清除 Stage 及其下 Task/Step/Session/Block，保留 Goal 与其他 Stage
    await adapter.deleteStage('s2');
    expect((await adapter.listStepSessions()).map((s) => s.id)).toEqual(['ss-loose']);
    expect((await adapter.listScheduleBlocks()).map((b) => b.id)).toEqual(['b-loose']);
    expect((await adapter.getGoalTree()).goals[0]?.stages.map((s) => s.stage.id)).toEqual(['s1']);

    // 4. deleteGoal 级联清除 Goal 及直连 Task，不影响 looseTasks
    await adapter.deleteGoal('g1');
    const tree = await adapter.getGoalTree();
    expect(tree.goals).toEqual([]);
    expect(tree.looseTasks.map((n) => n.task.id)).toEqual(['t-loose']);
    expect((await adapter.listScheduleBlocks()).map((b) => b.id)).toEqual(['b-loose']);
  });

  it('排程与计时查询及清理按日期过滤并排序', async () => {
    const adapter = new BrowserStorageAdapter();
    await adapter.upsertTask(makeTask('t1', null, null));
    await adapter.upsertMicroStep(makeStep('ms1', 't1'));
    await adapter.upsertScheduleBlock(makeBlock('b-d2', 't1', '2026-11-22', 0));
    await adapter.upsertScheduleBlock(makeBlock('b-d1', 't1', '2026-11-21', 0));

    await adapter.appendStepSession(makeSession('ss1', 'ms1', '2026-11-21'));
    await adapter.appendStepSession(makeSession('ss2', 'ms1', '2026-11-22'));

    expect((await adapter.listScheduleBlocks('2026-11-21')).map((b) => b.id)).toEqual(['b-d1']);
    expect((await adapter.listScheduleBlocks()).map((b) => b.id)).toEqual(['b-d1', 'b-d2']);
    expect((await adapter.listStepSessions('2026-11-21')).map((s) => s.id)).toEqual(['ss1']);

    await adapter.deleteStepSessionsByStep('ms1');
    expect(await adapter.listStepSessions()).toEqual([]);

    // 验证确定性码点排序（等价 SQLite BINARY：'Z' < 'a'），且 sort_order 优先级保持不变
    const gLowerEarly = { ...makeGoal('g-a', 2), created_at: 'a-time' };
    const gUpper = { ...makeGoal('g-Z', 2), created_at: 'Z-time' };
    const gFirstOrder = { ...makeGoal('g-first', 1), created_at: 'z-late' };
    await adapter.upsertGoal(gLowerEarly);
    await adapter.upsertGoal(gUpper);
    await adapter.upsertGoal(gFirstOrder);
    expect((await adapter.listGoals()).map((g) => g.id)).toEqual(['g-first', 'g-Z', 'g-a']);
  });

  it('SqliteStorageAdapter 所有预留方法均抛出未接通提示错误', async () => {
    const sqlite = new SqliteStorageAdapter();
    expect(sqlite.dbUrl).toBe('sqlite:focusos.db');

    const goal = makeGoal('g1');
    const stage = makeStage('s1', 'g1');
    const task = makeTask('t1', null, null);
    const step = makeStep('ms1', 't1');
    const block = makeBlock('b1', 't1');
    const session = makeSession('ss1', 'ms1');

    const calls: Array<() => Promise<unknown>> = [
      () => sqlite.listGoals(),
      () => sqlite.getGoalTree(),
      () => sqlite.upsertGoal(goal),
      () => sqlite.deleteGoal('g1'),
      () => sqlite.upsertStage(stage),
      () => sqlite.deleteStage('s1'),
      () => sqlite.upsertTask(task),
      () => sqlite.deleteTask('t1'),
      () => sqlite.upsertMicroStep(step),
      () => sqlite.deleteMicroStep('ms1'),
      () => sqlite.commitActionPlan({ tasks: [task], microSteps: [step] }),
      () => sqlite.listScheduleBlocks(),
      () => sqlite.upsertScheduleBlock(block),
      () => sqlite.listStepSessions(),
      () => sqlite.appendStepSession(session),
      () => sqlite.deleteStepSessionsByStep('ms1'),
      () => sqlite.clearBusinessData(),
      () => sqlite.getSettings(),
      () => sqlite.saveSetting('api_key', 'x'),
      () => sqlite.deleteSetting('api_key'),
    ];

    for (const call of calls) {
      await expect(call()).rejects.toThrow(/SqliteStorageAdapter 尚未接通 Tauri 2 运行时/);
    }
  });

  it('src/adapters/ 仅依赖 src/domain/ 且不含禁止导入', () => {
    const adaptersDir = resolve(process.cwd(), 'src/adapters');
    const files = collectTsFiles(adaptersDir);
    expect(files.length).toBeGreaterThanOrEqual(9);

    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      expect(content).not.toMatch(/from\s+['"](react|zustand|zod|@tauri-apps)/);
    }
  });
});
