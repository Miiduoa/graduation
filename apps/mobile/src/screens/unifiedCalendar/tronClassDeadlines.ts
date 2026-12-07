import { homeworkDeadlineMs } from '@campus/shared/src/puLmsReadonly';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { formatTaipeiDateTime, taipeiDayKey, taipeiParts } from '@campus/shared/src/taipeiTime';
import { tronClassHomeworkState } from '@campus/shared/src/tronClassWorkspacePresentation';
import type { TronClassSnapshot } from '../../services/tronClassIntegrationTypes';

/**
 * A Providence TronClass homework deadline shown on the campus calendar.
 *
 * Derived from the in-memory coursework snapshot at render time only. It is not
 * a nuni/Firestore assignment: it has no in-app assignment id, is never written
 * anywhere, and opens that homework (`courseId` + `homeworkId`) in the TronClass
 * workspace instead of an assignment screen.
 */
export type TronClassCalendarDeadline = {
  key: string;
  courseId: number;
  homeworkId: number;
  title: string;
  courseName: string;
  dueAt: number;
  /** Asia/Taipei calendar day of the deadline, `YYYY-MM-DD`. */
  dayKey: string;
  /** `false`: confirmed not submitted; `null`: the school did not confirm either way. */
  submitted: false | null;
};

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** The calendar day a month-grid cell stands for, in the same `YYYY-MM-DD` form. */
export function calendarDayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** TronClass is Providence-only: the calendar's school and a known profile school must both be PU. */
export function showsTronClassForSchool(
  calendarSchoolId: string | null | undefined,
  profileSchoolId: string | null | undefined,
): boolean {
  return (
    isProvidenceSchoolId(calendarSchoolId) &&
    (!profileSchoolId || isProvidenceSchoolId(profileSchoolId))
  );
}

/** Unsubmitted (or unconfirmed) homework with a valid deadline, ordered by deadline. */
export function tronClassCalendarDeadlines(
  snapshot: TronClassSnapshot | null,
): TronClassCalendarDeadline[] {
  if (!snapshot) return [];
  const seen = new Set<string>();
  const items: TronClassCalendarDeadline[] = [];
  for (const homework of snapshot.homework) {
    if (homework.submitted === true) continue;
    const dueAt = homeworkDeadlineMs(homework.deadline);
    if (dueAt === null) continue;
    const dayKey = taipeiDayKey(dueAt);
    if (!dayKey) continue;
    const key = `tronclass-${homework.courseId}-${homework.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      key,
      courseId: homework.courseId,
      homeworkId: homework.id,
      title: homework.title.trim() || '未命名作業',
      courseName: homework.courseName.trim(),
      dueAt,
      dayKey,
      submitted: homework.submitted === false ? false : null,
    });
  }
  return items.sort(
    (a, b) => a.dueAt - b.dueAt || a.courseId - b.courseId || a.homeworkId - b.homeworkId,
  );
}

export function formatTronClassDeadline(dueAt: number): string {
  return formatTaipeiDateTime(dueAt, { seconds: false });
}

/** Month/day of the deadline in Taiwan time, for compact rows. */
export function formatTronClassDueDay(dueAt: number): string {
  const parts = taipeiParts(dueAt);
  return parts ? `${parts.month}/${parts.day}` : '';
}

/** Timing and confirmation only; a passed deadline says nothing about late-submission rules. */
export function tronClassDeadlineStatus(
  item: TronClassCalendarDeadline,
  now: number,
): string | null {
  const state = tronClassHomeworkState(
    { submitted: item.submitted, deadline: new Date(item.dueAt).toISOString() },
    now,
  );
  if (state === 'overdue') return '已過截止，尚未繳交';
  if (state === 'unknown') return item.dueAt <= now ? '已過截止，繳交狀態待確認' : '繳交狀態待確認';
  return null;
}
