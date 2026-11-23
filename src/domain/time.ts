/** 获取当前时刻的 ISO-8601 UTC 字符串 */
export function nowUtcIso(): string {
  return new Date().toISOString();
}

/** 将 Date、毫秒时间戳或时间字符串转换为 ISO-8601 UTC 字符串 */
export function toUtcIso(input: Date | number | string): string {
  const parsed = input instanceof Date ? new Date(input.getTime()) : new Date(input);
  if (Number.isNaN(parsed.getTime())) {
    throw new RangeError(`无效的时间输入: ${String(input)}`);
  }
  return parsed.toISOString();
}

/** 基于本机时区年月日分量拼装 YYYY-MM-DD（禁止使用 UTC toISOString 截断） */
export function getLocalDateString(date: Date = new Date()): string {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new RangeError('无效的 Date 对象');
  }
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** 校验 YYYY-MM-DD 格式及日历真实性 */
export function isValidLocalDateString(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const candidate = new Date(year, month - 1, day);
  return (
    candidate.getFullYear() === year &&
    candidate.getMonth() === month - 1 &&
    candidate.getDate() === day
  );
}

/** 校验 24 小时制 HH:MM 格式 */
export function isValidTimeHm(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** 将非负秒数格式化为向上正计时显示 MM:SS */
export function formatElapsedClock(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    return '00:00';
  }
  const floored = Math.floor(totalSeconds);
  const minutes = Math.floor(floored / 60);
  const seconds = floored % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}
