import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';

/** Navigation carries an entry intent only; school courses are verified in the workspace. */
export type TronClassWorkspaceParams = {
  tab?: 'attendance';
  timetableEntry?: string;
  courseId?: number | string;
  homeworkId?: number | string;
  view?: 'materials' | 'announcements' | 'exams' | 'school';
  campus?: string;
  schoolId?: string;
  school?: string;
} | undefined;

export type TronClassWorkspaceEntryTab = 'attendance' | 'homework' | 'announcements' | 'materials' | 'exams' | 'activities';

/**
 * A verified-later destination. `course` and `homework` are candidates only: the
 * workspace opens them after the bound course directory confirms the course.
 */
export type TronClassWorkspaceEntry = {
  tab: TronClassWorkspaceEntryTab;
  timetableToken?: string;
  /** Null opens the cross-course homework overview. */
  course?: number | null;
  homework?: number;
};

/** Embedded entry used by screens that host the workspace for an already resolved course. */
export type TronClassWorkspaceEntryProps = {
  initialCourse?: number | null;
  initialHomework?: number;
  initialTab?: Exclude<TronClassWorkspaceEntryTab, 'attendance'>;
};

export function tronClassWorkspaceEntryTab(params: unknown): 'attendance' | 'homework' {
  return params !== null && typeof params === 'object' && !Array.isArray(params) &&
    'tab' in params && params.tab === 'attendance'
    ? 'attendance'
    : 'homework';
}

function routeId(raw: unknown): number | undefined {
  const id = typeof raw === 'string' && /^[1-9]\d{0,15}$/.test(raw) ? Number(raw) : raw;
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

/** Parses a workspace link. Null rejects another campus or a malformed course destination. */
export function tronClassWorkspaceEntry(params: unknown, fallback: TronClassWorkspaceEntryProps = {}): TronClassWorkspaceEntry | null {
  const tab = tronClassWorkspaceEntryTab(params);
  const record = params !== null && typeof params === 'object' && !Array.isArray(params)
    ? params as Record<string, unknown> : {};
  const { courseId, homeworkId, view, campus, schoolId, school } = record;
  if ([campus, schoolId, school].some(id =>
    id !== undefined && (typeof id !== 'string' || !isProvidenceSchoolId(id.toLowerCase())))) return null;
  if (record.timetableEntry !== undefined) {
    // A token cannot be combined with a competing, unverified course destination.
    if (typeof record.timetableEntry !== 'string' || !record.timetableEntry || record.timetableEntry.length > 128 ||
        courseId !== undefined || homeworkId !== undefined || view !== undefined || record.tab !== undefined ||
        fallback.initialCourse !== undefined) return null;
    return { tab: 'homework', timetableToken: record.timetableEntry };
  }
  if (courseId === undefined && homeworkId === undefined && view === undefined) {
    if (tab === 'attendance' || fallback.initialCourse === undefined) return { tab };
    const course = fallback.initialCourse === null ? null : routeId(fallback.initialCourse);
    if (course === undefined) return null;
    return {
      tab: fallback.initialHomework === undefined ? fallback.initialTab ?? 'homework' : 'homework',
      course,
      ...(course !== null && fallback.initialHomework !== undefined && { homework: fallback.initialHomework }),
    };
  }
  const course = routeId(courseId);
  const homework = routeId(homeworkId);
  if (course === undefined || (homeworkId !== undefined && homework === undefined)) return null;
  if (view === undefined) return { tab: homework === undefined ? tab : 'homework', course, ...(homework !== undefined && { homework }) };
  if (homework !== undefined) return null;
  if (view === 'announcements' || view === 'materials' || view === 'exams') return { tab: view, course };
  // The former combined school view lists the course's other activities.
  if (view === 'school') return { tab: 'activities', course };
  return null;
}

export function tronClassWorkspaceReturnPath(tab: unknown): string {
  return tab === 'attendance' ? '/tronclass?tab=attendance' : '/tronclass';
}
