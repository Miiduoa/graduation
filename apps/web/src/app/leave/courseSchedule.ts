import { periodEnd, periodProfileForSchool, periodStart, type PersonalCourse } from '@campus/shared';

/** No clock times can be inferred from another school's timetable. */
export function courseSchedule(course: PersonalCourse, schoolId: string) {
  if (!course.day || !course.start || !course.end) return '時間待定';
  const profile = periodProfileForSchool(schoolId);
  const start = profile && periodStart(course.start, profile);
  const end = profile && periodEnd(course.end, profile);
  return start && end ? `${start}–${end}` : `第 ${course.start}–${course.end} 節`;
}
