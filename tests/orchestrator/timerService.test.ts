import { describe, expect, it } from 'vitest';
import type { GoalTree } from '../../src/adapters';
import {
  getLocalDateString,
  type MicroStep,
  type ScheduleBlock,
  type StepSession,
} from '../../src/domain';
import {
  areAllTaskStepsCompleted,
  completeStepWithoutActiveTimer,
  computeSegmentElapsedSeconds,
  computeTodayAchievement,
  createActiveTimer,
  formatTimerClock,
  getTimerDisplaySeconds,
  observeTimerNow,
  settleTimerSegment,
  SLOT_DISPLAY_ORDER,
  sortScheduleBlocks,
  undoStepCompletionState,
} from '../../src/orchestrator';

function makeMicroStep(overrides: Partial<MicroStep> = {}): MicroStep {
  return {
    id: 'step_1',
    task_id: 'task_1',
    title: '打开编辑器新建文件',
    est_minutes: 5,
    status: 'todo',
    elapsed_seconds: 0,
    stuck_count: 0,
    sort_order: 0,
    completed_at: null,
    created_at: '2026-11-22T01:00:00.000Z',
    updated_at: '2026-11-22T01:00:00.000Z',
    ...overrides,
  };
}

function makeScheduleBlock(
  slot_type: ScheduleBlock['slot_type'],
  sort_order = 0,
  created_at = '2026-11-22T01:00:00.000Z',
  schedule_date = '2026-11-22',
): ScheduleBlock {
  return {
    id: `blk_${slot_type}_${sort_order}`,
    task_id: 'task_1',
    schedule_date,
    slot_type,
    start_time: null,
    end_time: null,
    status: 'scheduled',
    sort_order,
    created_at,
    updated_at: created_at,
  };
}

describe('timerService', () => {
  it('继续累计系统时钟回拨后的单调时间，并按同一刻度结算', () => {
    const step = makeMicroStep();
    const start = new Date(2026, 10, 22, 9).getTime();
    const timer = createActiveTimer(step, start, { segmentId: 'segment', monotonicStartedAtMs: 100 });
    const first = observeTimerNow(timer, start, start + 65_000, 65_100);
    const rolledBack = observeTimerNow(timer, first, start + 10_000, 75_100);
    expect(formatTimerClock(timer, rolledBack)).toBe('01:15');
    const result = settleTimerSegment(step, timer, 'paused', rolledBack);
    expect(result.newSessions.map((session) => session.duration_seconds)).toEqual([75]);
  });
  it('sorts schedule blocks strictly by morning -> afternoon -> evening -> custom', () => {
    expect(SLOT_DISPLAY_ORDER).toEqual(['morning', 'afternoon', 'evening', 'custom']);

    const asciiOrderedInput = [
      makeScheduleBlock('afternoon', 0),
      makeScheduleBlock('custom', 0),
      makeScheduleBlock('evening', 0),
      makeScheduleBlock('morning', 1, '2026-11-22T02:00:00.000Z'),
      makeScheduleBlock('morning', 0, '2026-11-22T01:00:00.000Z'),
    ];

    const sorted = sortScheduleBlocks(asciiOrderedInput);
    expect(sorted.map((b) => `${b.slot_type}:${b.sort_order}`)).toEqual([
      'morning:0',
      'morning:1',
      'afternoon:0',
      'evening:0',
      'custom:0',
    ]);
  });

  it('tracks count-up timer accurately from 00:00 using anchor timestamps and settles segment idempotently', () => {
    const t0 = new Date(2026, 10, 22, 9, 0, 0).getTime();
    const step = makeMicroStep();
    const timer = createActiveTimer(step, t0);

    expect(formatTimerClock(timer, t0)).toBe('00:00');
    expect(computeSegmentElapsedSeconds(timer, t0 + 65_000)).toBe(65);
    expect(getTimerDisplaySeconds(timer, t0 + 65_000)).toBe(65);
    expect(formatTimerClock(timer, t0 + 65_000)).toBe('01:05');

    // 暂停结算一次
    const pausedRes = settleTimerSegment(step, timer, 'paused', t0 + 65_000, () => 'sess_1');
    expect(pausedRes.deltaSeconds).toBe(65);
    expect(pausedRes.updatedStep.status).toBe('paused');
    expect(pausedRes.updatedStep.elapsed_seconds).toBe(65);
    expect(pausedRes.updatedStep.completed_at).toBeNull();
    expect(pausedRes.newSession).toEqual({
      id: 'sess_1',
      micro_step_id: 'step_1',
      started_at: new Date(t0).toISOString(),
      ended_at: new Date(t0 + 65_000).toISOString(),
      duration_seconds: 65,
      session_date: getLocalDateString(new Date(t0 + 65_000)),
    });

    // 在已暂停态再次结算必须幂等（不重复累加也不生成空流水）
    const idempotentRes = settleTimerSegment(
      pausedRes.updatedStep,
      pausedRes.updatedTimer,
      'paused',
      t0 + 90_000,
      () => 'sess_dup',
    );
    expect(idempotentRes.deltaSeconds).toBe(0);
    expect(idempotentRes.updatedStep.elapsed_seconds).toBe(65);
    expect(idempotentRes.newSession).toBeNull();

    // 继续计时 60 秒后完成（总计 125 秒）
    const resumedTimer = createActiveTimer(pausedRes.updatedStep, t0 + 100_000);
    expect(formatTimerClock(resumedTimer, t0 + 160_000)).toBe('02:05');

    const completedRes = settleTimerSegment(
      pausedRes.updatedStep,
      resumedTimer,
      'completed',
      t0 + 160_000,
      () => 'sess_2',
    );
    expect(completedRes.deltaSeconds).toBe(60);
    expect(completedRes.updatedStep.status).toBe('completed');
    expect(completedRes.updatedStep.elapsed_seconds).toBe(125);
    expect(completedRes.updatedStep.completed_at).toBe(new Date(t0 + 160_000).toISOString());
    expect(completedRes.newSession?.duration_seconds).toBe(60);
  });

  it('handles 0-second completion safely without NaN, negative values, or empty StepSession', () => {
    const t0 = new Date(2026, 10, 22, 9, 0, 0).getTime();
    const step = makeMicroStep({ elapsed_seconds: 0 });
    const timer = createActiveTimer(step, t0);

    const zeroSettled = settleTimerSegment(step, timer, 'completed', t0, () => 'sess_0');
    expect(zeroSettled.deltaSeconds).toBe(0);
    expect(zeroSettled.updatedStep.status).toBe('completed');
    expect(zeroSettled.updatedStep.elapsed_seconds).toBe(0);
    expect(zeroSettled.newSession).toBeNull();

    const directCompleted = completeStepWithoutActiveTimer(makeMicroStep({ elapsed_seconds: Number.NaN }), t0);
    expect(directCompleted.elapsed_seconds).toBe(0);
    expect(directCompleted.status).toBe('completed');
  });

  it('reverts step status strictly according to elapsed_seconds on undoStepCompletionState', () => {
    const t0 = new Date(2026, 10, 22, 10, 0, 0).getTime();

    const zeroCompleted = makeMicroStep({
      status: 'completed',
      elapsed_seconds: 0,
      completed_at: new Date(t0).toISOString(),
    });
    const revertedZero = undoStepCompletionState(zeroCompleted, t0 + 5_000);
    expect(revertedZero.status).toBe('todo');
    expect(revertedZero.completed_at).toBeNull();
    expect(revertedZero.elapsed_seconds).toBe(0);

    const timedCompleted = makeMicroStep({
      status: 'completed',
      elapsed_seconds: 125,
      completed_at: new Date(t0).toISOString(),
    });
    const revertedTimed = undoStepCompletionState(timedCompleted, t0 + 5_000);
    expect(revertedTimed.status).toBe('paused');
    expect(revertedTimed.completed_at).toBeNull();
    expect(revertedTimed.elapsed_seconds).toBe(125);
  });

  it('aggregates today achievement cleanly, supports undo rollback, and isolates cross-day sessions', () => {
    const todayDate = '2026-11-22';
    const yesterdayDate = '2026-11-21';
    const todayCompletedAt = new Date(2026, 10, 22, 11, 30, 0).toISOString();
    const yesterdayCompletedAt = new Date(2026, 10, 21, 22, 0, 0).toISOString();

    const stepToday = makeMicroStep({
      id: 'step_today',
      task_id: 'task_1',
      title: '完成今日第一步',
      status: 'completed',
      elapsed_seconds: 125,
      completed_at: todayCompletedAt,
    });
    const stepYesterday = makeMicroStep({
      id: 'step_yesterday',
      task_id: 'task_1',
      title: '昨日完成的步骤',
      status: 'completed',
      elapsed_seconds: 300,
      completed_at: yesterdayCompletedAt,
    });
    const stepLoosePaused = makeMicroStep({
      id: 'step_paused',
      task_id: 'task_loose',
      title: '未完成但有暂停记录',
      status: 'paused',
      elapsed_seconds: 180,
      completed_at: null,
    });

    const goalTree: GoalTree = {
      goals: [
        {
          goal: {
            id: 'goal_1',
            title: '长期目标A',
            status: 'active',
            background_summary: '',
            sort_order: 0,
            created_at: todayCompletedAt,
            updated_at: todayCompletedAt,
          },
          stages: [
            {
              stage: {
                id: 'stage_1',
                goal_id: 'goal_1',
                title: '阶段1',
                done_signal: 'done',
                status: 'active',
                sort_order: 0,
                created_at: todayCompletedAt,
                updated_at: todayCompletedAt,
              },
              tasks: [
                {
                  task: {
                    id: 'task_1',
                    goal_id: 'goal_1',
                    stage_id: 'stage_1',
                    title: '任务一',
                    status: 'active',
                    background_summary: '',
                    sort_order: 0,
                    created_at: todayCompletedAt,
                    updated_at: todayCompletedAt,
                  },
                  microSteps: [stepToday, stepYesterday],
                },
              ],
            },
          ],
          directTasks: [],
        },
      ],
      looseTasks: [
        {
          task: {
            id: 'task_loose',
            goal_id: null,
            stage_id: null,
            title: '零散任务',
            status: 'active',
            background_summary: '',
            sort_order: 0,
            created_at: todayCompletedAt,
            updated_at: todayCompletedAt,
          },
          microSteps: [stepLoosePaused],
        },
      ],
    };

    const sessions: StepSession[] = [
      {
        id: 's_today_1',
        micro_step_id: 'step_today',
        started_at: todayCompletedAt,
        ended_at: todayCompletedAt,
        duration_seconds: 125,
        session_date: todayDate,
      },
      {
        id: 's_yesterday',
        micro_step_id: 'step_yesterday',
        started_at: yesterdayCompletedAt,
        ended_at: yesterdayCompletedAt,
        duration_seconds: 300,
        session_date: yesterdayDate,
      },
      {
        id: 's_paused_today',
        micro_step_id: 'step_paused',
        started_at: todayCompletedAt,
        ended_at: todayCompletedAt,
        duration_seconds: 180,
        session_date: todayDate,
      },
    ];

    const achievement = computeTodayAchievement(todayDate, goalTree, sessions);
    expect(achievement.completedStepCount).toBe(1);
    expect(achievement.totalSeconds).toBe(125);
    expect(achievement.totalMinutes).toBe(2);
    expect(achievement.completedSteps).toEqual([
      {
        stepId: 'step_today',
        stepTitle: '完成今日第一步',
        taskId: 'task_1',
        taskTitle: '任务一',
        goalId: 'goal_1',
        goalTitle: '长期目标A',
        elapsedSeconds: 125,
        todaySeconds: 125,
        completedAt: todayCompletedAt,
      },
    ]);

    // 撤销完成后今日成就立即回退到 0 步 0 分钟（尽管历史 session 保留）
    const revertedStep = undoStepCompletionState(stepToday);
    const treeAfterUndo: GoalTree = {
      ...goalTree,
      goals: [
        {
          ...goalTree.goals[0],
          stages: [
            {
              ...goalTree.goals[0].stages[0],
              tasks: [
                {
                  ...goalTree.goals[0].stages[0].tasks[0],
                  microSteps: [revertedStep, stepYesterday],
                },
              ],
            },
          ],
        },
      ],
    };
    const afterUndo = computeTodayAchievement(todayDate, treeAfterUndo, sessions);
    expect(afterUndo.completedStepCount).toBe(0);
    expect(afterUndo.totalSeconds).toBe(0);
    expect(afterUndo.totalMinutes).toBe(0);
    expect(afterUndo.completedSteps).toEqual([]);

    // 次日视图完全隔离
    const nextDay = computeTodayAchievement('2026-11-23', goalTree, sessions);
    expect(nextDay.completedStepCount).toBe(0);
    expect(nextDay.totalMinutes).toBe(0);

    // areAllTaskStepsCompleted
    expect(areAllTaskStepsCompleted(goalTree.goals[0].stages[0].tasks[0])).toBe(true);
    expect(areAllTaskStepsCompleted(treeAfterUndo.goals[0].stages[0].tasks[0])).toBe(false);
    expect(
      areAllTaskStepsCompleted({
        task: goalTree.looseTasks[0].task,
        microSteps: [],
      }),
    ).toBe(false);
  });

  it('guards against explicit non-finite nowMs and corrupted startedAtMs without producing NaN or fake jumps', () => {
    const t0 = 1_700_000_000_000;
    const step = makeMicroStep({ elapsed_seconds: 15 });
    const timer = createActiveTimer(step, t0);

    // PROBE-1: 显式传入 nowMs = NaN / Infinity 时不回退 Date.now() 产生数百万秒伪增量
    expect(computeSegmentElapsedSeconds(timer, Number.NaN)).toBe(0);
    expect(computeSegmentElapsedSeconds(timer, Number.POSITIVE_INFINITY)).toBe(0);
    expect(getTimerDisplaySeconds(timer, Number.NaN)).toBe(15);
    expect(formatTimerClock(timer, Number.NaN)).toBe('00:15');

    const settledWithNanNow = settleTimerSegment(step, timer, 'paused', Number.NaN, () => 'sess_nan_now');
    expect(settledWithNanNow.deltaSeconds).toBe(0);
    expect(settledWithNanNow.updatedStep.elapsed_seconds).toBe(15);
    expect(settledWithNanNow.newSession).toBeNull();
    expect(settledWithNanNow.updatedTimer.startedAtMs).toBe(t0);

    // PROBE-2: 损坏的 startedAtMs: NaN 不泄漏 NaN 到秒数或步状态
    const corruptedTimer = { ...timer, startedAtMs: Number.NaN };
    expect(computeSegmentElapsedSeconds(corruptedTimer, t0 + 5_000)).toBe(0);
    expect(getTimerDisplaySeconds(corruptedTimer, t0 + 5_000)).toBe(15);
    expect(formatTimerClock(corruptedTimer, t0 + 5_000)).toBe('00:15');

    const settledCorrupted = settleTimerSegment(
      step,
      corruptedTimer,
      'paused',
      t0 + 5_000,
      () => 'sess_corrupted',
    );
    expect(settledCorrupted.deltaSeconds).toBe(0);
    expect(settledCorrupted.updatedStep.elapsed_seconds).toBe(15);
    expect(Number.isFinite(settledCorrupted.updatedStep.elapsed_seconds)).toBe(true);
    expect(Number.isFinite(settledCorrupted.updatedTimer.startedAtMs)).toBe(true);
    expect(settledCorrupted.newSession).toBeNull();
  });

  it('splits cross-midnight timer segment by local date so next-day achievement only counts next-day seconds', () => {
    const startMs = new Date(2026, 10, 22, 23, 59, 0).getTime();
    const endMs = new Date(2026, 10, 23, 0, 1, 0).getTime();
    const step = makeMicroStep({ id: 'step_midnight', task_id: 'task_1', elapsed_seconds: 0 });
    const timer = createActiveTimer(step, startMs);

    let seq = 0;
    const settled = settleTimerSegment(step, timer, 'completed', endMs, () => `mid_${++seq}`);
    expect(settled.deltaSeconds).toBe(120);
    expect(settled.updatedStep.elapsed_seconds).toBe(120);
    expect(settled.newSessions).toHaveLength(2);
    expect(settled.newSessions[0]).toMatchObject({
      session_date: '2026-11-22',
      duration_seconds: 60,
    });
    expect(settled.newSessions[1]).toMatchObject({
      session_date: '2026-11-23',
      duration_seconds: 60,
    });

    const tree: GoalTree = {
      goals: [],
      looseTasks: [
        {
          task: {
            id: 'task_1',
            goal_id: null,
            stage_id: null,
            title: '跨午夜任务',
            status: 'active',
            background_summary: '摘要',
            sort_order: 0,
            created_at: settled.updatedStep.created_at,
            updated_at: settled.updatedStep.updated_at,
          },
          microSteps: [settled.updatedStep],
        },
      ],
    };

    const nextDayAchievement = computeTodayAchievement('2026-11-23', tree, settled.newSessions);
    expect(nextDayAchievement.completedStepCount).toBe(1);
    expect(nextDayAchievement.totalSeconds).toBe(60);
    expect(nextDayAchievement.totalMinutes).toBe(1);
  });
});
