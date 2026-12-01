import { formatClock, isSameTaipeiDay, type TodayClass } from '@campus/shared/src/pickNextAction';

/**
 * 課表直欄順序：週一～週六，最後為週日（與校內紙本／多數課表排版一致）
 */
export const SCHEDULE_COLUMN_DAY_ORDER: readonly number[] = [1, 2, 3, 4, 5, 6, 0];

/**
 * 依使用者實際有課的星期顯示欄位（含週六、週日）。
 * 無任何課程列時預設週一至五（示範／空白課表）。
 */
export function deriveScheduleDisplayDays(slots: { dayOfWeek: number }[]): number[] {
  const used = new Set<number>();
  for (const s of slots) {
    const d = Number(s.dayOfWeek);
    if (Number.isInteger(d) && d >= 0 && d <= 6) used.add(d);
  }
  if (used.size === 0) return [1, 2, 3, 4, 5];
  return SCHEDULE_COLUMN_DAY_ORDER.filter((d) => used.has(d));
}

/** Same identity as web `todayClassFromMeeting` id: course, original date, and clock. */
export function todayClassRowKey(item: Pick<TodayClass, 'id' | 'startAt' | 'endAt' | 'originalDate'>) {
  return JSON.stringify([item.id, item.originalDate, item.startAt, item.endAt]);
}

/** A saved overnight meeting can occupy today even when its start or end is on another date. */
export function todayClassTimeLabels({ startAt, endAt }: TodayClass, now: Date) {
  const start = formatClock(startAt);
  const end = formatClock(endAt);
  if (isSameTaipeiDay(startAt, endAt)) return { start, end };
  return isSameTaipeiDay(startAt, now.getTime())
    ? { start, end: `明天 ${end}` }
    : { start: `昨天 ${start}`, end: `今天 ${end}` };
}
