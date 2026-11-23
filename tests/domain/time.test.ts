import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  formatElapsedClock,
  getLocalDateString,
  isValidLocalDateString,
  isValidTimeHm,
  nowUtcIso,
  toUtcIso,
} from '../../src/domain';

describe('domain/time', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('nowUtcIso 返回合法 ISO-8601 UTC 字符串且接近当前时刻', () => {
    const before = Date.now();
    const iso = nowUtcIso();
    const after = Date.now();

    expect(iso).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    const parsed = Date.parse(iso);
    expect(parsed).toBeGreaterThanOrEqual(before - 10);
    expect(parsed).toBeLessThanOrEqual(after + 10);
  });

  it('toUtcIso 正确转换 Date、毫秒时间戳与带偏移 ISO 字符串，并拒绝非法输入', () => {
    expect(toUtcIso(new Date('2026-11-21T08:00:00.000Z'))).toBe('2026-11-21T08:00:00.000Z');
    expect(toUtcIso(Date.UTC(2026, 10, 21, 8, 0, 0))).toBe('2026-11-21T08:00:00.000Z');
    expect(toUtcIso('2026-11-21T00:30:00+08:00')).toBe('2026-11-20T16:30:00.000Z');

    expect(() => toUtcIso('not-a-date')).toThrow(RangeError);
    expect(() => toUtcIso(Number.NaN)).toThrow(RangeError);
    expect(() => toUtcIso(new Date(Number.NaN))).toThrow(RangeError);
  });

  it('getLocalDateString 严格使用本机年月日分量并支持补零，不受 UTC 跨日偏移影响', () => {
    expect(getLocalDateString(new Date(2026, 0, 5, 12, 0, 0))).toBe('2026-01-05');

    const localMidnightDate = new Date(2026, 10, 21, 0, 30, 0);
    vi.spyOn(localMidnightDate, 'toISOString').mockReturnValue('2026-11-20T16:30:00.000Z');
    expect(getLocalDateString(localMidnightDate)).toBe('2026-11-21');

    expect(() => getLocalDateString(new Date(Number.NaN))).toThrow(RangeError);
  });

  it('isValidLocalDateString 校验日期格式与真实日历边界', () => {
    expect(isValidLocalDateString('2026-11-21')).toBe(true);
    expect(isValidLocalDateString('2024-02-29')).toBe(true);
    expect(isValidLocalDateString('2026-02-29')).toBe(false);
    expect(isValidLocalDateString('2026-02-30')).toBe(false);
    expect(isValidLocalDateString('2026-13-01')).toBe(false);
    expect(isValidLocalDateString('2026/11/21')).toBe(false);
  });

  it('isValidTimeHm 与 formatElapsedClock 符合预期', () => {
    expect(isValidTimeHm('00:00')).toBe(true);
    expect(isValidTimeHm('23:59')).toBe(true);
    expect(isValidTimeHm('24:00')).toBe(false);
    expect(isValidTimeHm('9:30')).toBe(false);

    expect(formatElapsedClock(0)).toBe('00:00');
    expect(formatElapsedClock(65)).toBe('01:05');
    expect(formatElapsedClock(3600)).toBe('60:00');
    expect(formatElapsedClock(-12)).toBe('00:00');
    expect(formatElapsedClock(Number.NaN)).toBe('00:00');
  });
});
