import { buildPersonalToday, type PersonalTodayEntry } from './imports/today';
import type { PersonalImportRecord } from './imports/types';
import { classDate } from './timetable/classExceptions';
import { isCurrentPriorityTerm } from './todayPriority';

const DAY = 86_400_000;
const WEEKDAY = ['週一', '週二', '週三', '週四', '週五', '週六', '週日'];

export type NextTimetableDay = {
  date: string;
  dayLabel: string;
  entries: PersonalTodayEntry[];
};

/** Preview the next teaching day of the displayed weekly timetable once today is over. */
export function nextTimetableDay(
  records: readonly PersonalImportRecord[],
  { schoolId, now }: { schoolId: string; now: Date },
  today: ReturnType<typeof buildPersonalToday>,
): NextTimetableDay | null {
  if (!today.termKey || today.unplacedCount || today.nextId !== null) return null;
  const rows = records.filter((row) =>
    row.kind === 'timetable' && row.schoolId === schoolId &&
    `${row.academicYear}|${row.semester}` === today.termKey,
  );
  if (!rows.length) return null;
  // A private weekly timetable can be entered by hand without a semester.
  const undatedManual = today.termKey === '未填|未填' && rows.every((row) => row.id.startsWith('manual:'));
  if (!undatedManual && !isCurrentPriorityTerm(today.termKey, now)) return null;

  const midnight = Date.parse(`${classDate(now)}T00:00:00+08:00`);
  for (let offset = 1; offset <= 7; offset++) {
    const start = new Date(midnight + offset * DAY);
    if (!undatedManual && !isCurrentPriorityTerm(today.termKey, start)) break;
    const plan = buildPersonalToday(rows, { schoolId, now: start, termKey: today.termKey });
    if (plan.today.length) {
      const date = classDate(start);
      const label = offset === 1 ? '明天' : `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`;
      return { date, dayLabel: `${label}（${WEEKDAY[plan.weekday - 1]}）`, entries: plan.today };
    }
  }
  return null;
}
