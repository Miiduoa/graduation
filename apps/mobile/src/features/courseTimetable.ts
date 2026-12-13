import type { TimetableCourse } from '@campus/shared/src/courseScheduleMatch';
import type { ScheduleEvent, WeekSchedule } from '../state/schedule';

/** Class meetings of the personal timetable grouped per course, for the course ↔ timetable join. */
export function timetableCoursesFromSchedule(schedule: WeekSchedule | null | undefined): TimetableCourse[] {
  if (!schedule) return [];
  const byCourse = new Map<string, TimetableCourse & { slots: TimetableCourse['slots'][number][] }>();
  for (let day = 0; day <= 6; day += 1) {
    for (const event of schedule[day] ?? []) {
      if (event.type !== 'class' || !event.title?.trim()) continue;
      const key = event.courseId || event.courseCode || event.title.trim();
      const entry = byCourse.get(key) ?? { name: event.title.trim(), code: event.courseCode, slots: [] };
      entry.slots.push({
        dayOfWeek: event.dayOfWeek,
        startTime: event.startTime,
        endTime: event.endTime,
        location: event.location,
      });
      byCourse.set(key, entry);
    }
  }
  return [...byCourse.values()];
}

export type WeekDay = {
  /** 0 = Sunday … 6 = Saturday. */
  dayOfWeek: number;
  date: Date;
  events: ScheduleEvent[];
};

/**
 * Monday–Friday of the week containing `now`, plus Saturday / Sunday only when the
 * timetable has classes on those days.
 */
export function currentWeekDays(schedule: WeekSchedule | null | undefined, now: Date): WeekDay[] {
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const days: WeekDay[] = [];
  for (let offset = 0; offset < 7; offset += 1) {
    const date = new Date(monday);
    date.setDate(monday.getDate() + offset);
    const dayOfWeek = date.getDay();
    const events = (schedule?.[dayOfWeek] ?? []).filter((event) => event.type === 'class' || event.type === 'personal');
    if (offset >= 5 && events.length === 0) continue;
    days.push({ dayOfWeek, date, events });
  }
  return days;
}

export function hasAnyScheduleEvent(schedule: WeekSchedule | null | undefined): boolean {
  if (!schedule) return false;
  for (let day = 0; day <= 6; day += 1) if ((schedule[day] ?? []).length) return true;
  return false;
}
