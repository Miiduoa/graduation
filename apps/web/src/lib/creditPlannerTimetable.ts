import type { PersonalImportRecord } from '@campus/shared';
import type { TimetablePlannerSource } from '@campus/shared/src/creditPlannerTimetable';
import type { StoredTimetable } from './timetable/store';

export * from '@campus/shared/src/creditPlannerTimetable';

function importIdOf(courseId: string): string {
  return courseId.startsWith('import:') ? courseId.slice('import:'.length) : '';
}

/** 個人課表與 kind=timetable 匯入列，供學分規劃讀取本學期課程。 */
export function personalTimetablePlannerSources(
  timetable: StoredTimetable | null,
  imports: readonly PersonalImportRecord[],
  schoolId: string,
): TimetablePlannerSource[] {
  const sources: TimetablePlannerSource[] = [];
  const rows = imports.filter((row) => row.kind === 'timetable' && row.schoolId === schoolId);
  const byId = new Map(rows.map((row) => [row.id, row]));
  if (timetable) {
    for (const course of timetable.courses) {
      const imported = byId.get(importIdOf(course.id)) ??
        rows.find((row) => row.title.trim() === course.name.trim());
      sources.push({
        name: course.name,
        academicYear: imported?.academicYear || timetable.meta.year,
        semester: imported?.semester || timetable.meta.semester,
        credits: imported?.credits,
      });
    }
  }
  for (const row of rows) {
    sources.push({
      name: row.title,
      academicYear: row.academicYear,
      semester: row.semester,
      credits: row.credits,
    });
  }
  return sources;
}
