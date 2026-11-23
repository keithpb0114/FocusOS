import { describe, expect, it } from 'vitest';
import {
  GOAL_STATUSES,
  MICRO_STEP_STATUSES,
  SCHEDULE_BLOCK_STATUSES,
  SLOT_TYPES,
  STAGE_STATUSES,
  TASK_STATUSES,
  W1_MODES,
  isGoalStatus,
  isMicroStepStatus,
  isScheduleBlockStatus,
  isSlotType,
  isStageStatus,
  isTaskStatus,
  isW1Mode,
} from '../../src/domain';

describe('domain/enums', () => {
  it('锁定 7 个枚举的精确字面量集合与数量', () => {
    expect(GOAL_STATUSES).toEqual(['active', 'completed', 'paused']);
    expect(STAGE_STATUSES).toEqual(['unexpanded', 'active', 'completed']);
    expect(TASK_STATUSES).toEqual(['pending_split', 'active', 'completed']);
    expect(MICRO_STEP_STATUSES).toEqual(['todo', 'running', 'paused', 'completed']);
    expect(SCHEDULE_BLOCK_STATUSES).toEqual(['scheduled', 'completed']);
    expect(SLOT_TYPES).toEqual(['morning', 'afternoon', 'evening', 'custom']);
    expect(W1_MODES).toEqual(['long_term_goal', 'single_task', 'brain_dump']);
  });

  it('所有类型守卫对合法枚举值返回 true', () => {
    for (const status of GOAL_STATUSES) expect(isGoalStatus(status)).toBe(true);
    for (const status of STAGE_STATUSES) expect(isStageStatus(status)).toBe(true);
    for (const status of TASK_STATUSES) expect(isTaskStatus(status)).toBe(true);
    for (const status of MICRO_STEP_STATUSES) expect(isMicroStepStatus(status)).toBe(true);
    for (const status of SCHEDULE_BLOCK_STATUSES) {
      expect(isScheduleBlockStatus(status)).toBe(true);
    }
    for (const slot of SLOT_TYPES) expect(isSlotType(slot)).toBe(true);
    for (const mode of W1_MODES) expect(isW1Mode(mode)).toBe(true);
  });

  it('所有类型守卫拒绝非法值与旧版归档状态', () => {
    const invalidAndLegacy = [
      null,
      undefined,
      123,
      '',
      'overdue',
      'failed',
      'cancelled',
      'unobserved',
      'suspected_unstarted',
      'backfilled',
      'reminded',
      'ended_unconfirmed',
    ];

    for (const value of invalidAndLegacy) {
      expect(isGoalStatus(value)).toBe(false);
      expect(isStageStatus(value)).toBe(false);
      expect(isTaskStatus(value)).toBe(false);
      expect(isMicroStepStatus(value)).toBe(false);
      expect(isScheduleBlockStatus(value)).toBe(false);
      expect(isSlotType(value)).toBe(false);
      expect(isW1Mode(value)).toBe(false);
    }
  });
});
