import {
  isDueWithinHours,
  isSameTaipeiDay,
  isTodoOverdue,
  pickNextAction,
  TODAY_COPY,
  type TodayClass,
  type TodayTodo,
} from '@campus/shared/src/pickNextAction';
import { taipeiDayKey, taipeiParts } from '@campus/shared/src/taipeiTime';
import { personalEventsOnDate } from '@campus/shared/src/imports/monthCalendar';
import {
  PERSONAL_IMPORT_MAX_ID_LENGTH,
  type PersonalImportRecord,
} from '@campus/shared/src/imports/types';
import { validatePersonalImportRow } from '@campus/shared/src/imports/validation';

/** Where a to-do was read from. Classes always come from the personal timetable. */
export type TodayWorkSource = 'nuni' | 'school' | 'tronclass';
export type TodayWorkItem = TodayTodo & {
  source?: TodayWorkSource;
  kind?: 'assignment' | 'quiz';
  acceptsLate?: boolean;
  /** Exact school-work landing; the visible row may still use the native classroom path. */
  planningHref?: string;
};

/** Events share clock ordering with classes, but never feed the class or deadline selectors. */
export type TodayEvent = Pick<TodayClass, 'id' | 'title' | 'location' | 'startAt' | 'endAt'> & {
  allDay: boolean;
  href: string;
};

export function todayEvents(
  records: readonly PersonalImportRecord[],
  schoolId: string,
  now: Date,
): TodayEvent[] {
  const day = taipeiDayKey(now);
  if (!day) return [];
  const scoped = records.filter(
    (row) =>
      row.kind === 'events' &&
      row.schoolId === schoolId &&
      !validatePersonalImportRow(row).some((issue) => issue.severity === 'error') &&
      row.id.length <= PERSONAL_IMPORT_MAX_ID_LENGTH,
  );
  // The calendar handles exclusive all-day end dates and events ending at midnight.
  return personalEventsOnDate(scoped, day).flatMap((row) => {
    const allDay = !!row.allDay;
    const startAt = Date.parse(`${row.date}T${allDay ? '00:00' : row.startTime}:00+08:00`);
    const endAt =
      allDay && !row.endDate
        ? startAt + 86_400_000
        : Date.parse(`${row.endDate || row.date}T${allDay ? '00:00' : row.endTime}:00+08:00`);
    if (endAt <= now.getTime()) return [];
    const query = new URLSearchParams({ campus: schoolId, eventId: row.id });
    return [
      {
        id: row.id,
        title: row.title,
        location: row.location?.trim() || '',
        startAt,
        endAt,
        allDay,
        href: `/calendar?${query}`,
      },
    ];
  });
}

export const TODAY_SOURCE_LABELS = {
  timetable: '課表',
  nuni: 'nuni 課程',
  school: '校園課程',
  tronclass: '學校課程',
} as const;

/** Labels shown next to a class. Web-only copy; TODAY_COPY is shared with the app. */
export const CLASS_STATE_LABELS = {
  ongoing: '上課中',
  ended: '已結束',
  next: TODAY_COPY.nextClass,
  conflict: '時段重疊',
} as const;

export type ClassState = keyof typeof CLASS_STATE_LABELS;

/** Greeting by Taipei wall-clock hour. */
export function todayGreeting(now: Date): string {
  const parts = taipeiParts(now);
  if (!parts) return '';
  const hour = parts.hour24;
  if (hour >= 5 && hour < 11) return '早安';
  if (hour >= 11 && hour < 18) return '午安';
  return '晚安';
}

// A course can contain an assignment and a quiz with the same upstream ID.
// Use their original destination for view identity; keep the legacy ID for
// submission/reminder contracts that still validate it.
export function todoViewKey(todo: TodayTodo): string {
  return JSON.stringify([todo.schoolId ?? null, todo.id, todo.href ?? null]);
}

export function classViewKey(item: TodayClass): string {
  return 'class:' + item.id;
}

export type TodayFocus =
  | { kind: 'class'; key: string; item: TodayClass; label: string; state: ClassState }
  | {
      kind: 'todo';
      key: string;
      item: TodayWorkItem;
      label: string;
      overdue: boolean;
      soon: boolean;
    }
  | { kind: 'none'; finished: boolean };

/**
 * The single "next thing" for the hero card: the next class (with room and
 * time) or the nearest due work. Guests never see work.
 */
export function pickTodayFocus(
  classes: readonly TodayClass[],
  todos: readonly TodayWorkItem[],
  now: Date,
  { includeWork }: { includeWork: boolean },
): TodayFocus {
  const action = pickNextAction(classes, includeWork ? todos : [], now);
  if (action.type === 'class') {
    const ongoing = action.class.startAt <= now.getTime();
    return {
      kind: 'class',
      key: classViewKey(action.class),
      item: action.class,
      state: ongoing ? 'ongoing' : 'next',
      label: ongoing ? CLASS_STATE_LABELS.ongoing : TODAY_COPY.nextClass,
    };
  }
  const todo = 'todo' in action ? action.todo : null;
  if (!todo) return { kind: 'none', finished: action.type === 'allDone' };
  const label =
    action.type === 'overdue'
      ? TODAY_COPY.overdue
      : action.type === 'assignment'
        ? todo.dueAt !== null && isSameTaipeiDay(todo.dueAt, now.getTime())
          ? TODAY_COPY.dueToday
          : '明天截止'
        : TODAY_COPY.nextAssignment;
  return {
    kind: 'todo',
    key: todoViewKey(todo),
    item: todo,
    label,
    overdue: isTodoOverdue(todo, now),
    soon: isDueWithinHours(todo, now, 6),
  };
}
