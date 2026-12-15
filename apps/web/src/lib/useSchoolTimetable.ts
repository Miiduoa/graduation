'use client';

import { useState, useSyncExternalStore } from 'react';
import type { PersonalImportRecord } from '@campus/shared/src/imports/types';
import { parseTronClassSemester } from '@campus/shared/src/imports/tronClassTimetable';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { currentSemesterCode } from './academicRecords';
import { PU_TIMETABLE_PARTIAL, PU_TIMETABLE_UNKNOWN_TERM, puTimetableTerm } from './puTimetable';
import { automaticSchoolCourseId, savedSchoolTimetableRecords } from './schoolTimetableRecords';
import type { SavedTronClassTimetable } from './tronClassTimetableSnapshot';
import { useTronClassTimetable } from './useTronClassTimetable';
import { usePuEcampusTimetable } from './usePuEcampusTimetable';

const courseText = (value?: string) => (value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ');

function sameCourse(left: PersonalImportRecord, right: PersonalImportRecord): boolean {
  const leftCode = courseText(left.courseCode), rightCode = courseText(right.courseCode);
  if (leftCode && rightCode) return leftCode === rightCode;
  return !!courseText(left.title) && courseText(left.title) === courseText(right.title);
}

/** A partial source cannot remove another source's confirmed class meetings. */
function partialTimetableSupplement(
  ecampus: readonly PersonalImportRecord[],
  semester: string | null,
  tronclass: readonly PersonalImportRecord[],
  courses: SavedTronClassTimetable['courses'],
): PersonalImportRecord[] {
  const term = puTimetableTerm(semester);
  // The calendar projection falls back to today's term when TronClass omits it.
  // Only the original course semester can confirm a cross-source match.
  const courseTerms = new Map(courses.map(course => [course.id, parseTronClassSemester(course.semester)]));
  return tronclass.filter(row => {
    const courseId = automaticSchoolCourseId(row.id);
    const courseTerm = courseId === null ? null : courseTerms.get(courseId);
    if (!courseTerm || !row.startTime || !row.endTime || !row.dayOfWeek || row.schoolId !== 'pu' ||
      row.academicYear !== courseTerm.academicYear || row.semester !== courseTerm.semester) return false;
    if (term && (courseTerm.academicYear !== term.academicYear || courseTerm.semester !== term.semester)) return false;
    // Unknown E campus terms remain separate. A known weekly E campus meeting
    // already covers the equivalent dated occurrence, without turning any
    // other TronClass date into a recurring lesson.
    return !term || !ecampus.some(other => sameCourse(other, row) &&
      other.dayOfWeek === row.dayOfWeek && other.startTime === row.startTime && other.endTime === row.endTime);
  });
}

function createClock() {
  let now = Date.now();
  return {
    getSnapshot: () => now,
    getServerSnapshot: () => 0,
    subscribe(notify: () => void) {
      const update = () => {
        const next = Date.now();
        if (next !== now) { now = next; notify(); }
      };
      const timer = window.setInterval(update, 30_000);
      window.addEventListener('focus', update);
      document.addEventListener('visibilitychange', update);
      update();
      return () => {
        window.clearInterval(timer);
        window.removeEventListener('focus', update);
        document.removeEventListener('visibilitychange', update);
      };
    },
  };
}

type SchoolTimetableSource = ReturnType<typeof useSchoolTimetableSource>;
export type SchoolTimetable = SchoolTimetableSource;

export function useSchoolTimetable(schoolId: string, paused = false): SchoolTimetable {
  return useSchoolTimetableSource(schoolId, paused);
}

function useSchoolTimetableSource(schoolId: string, paused: boolean) {
  const enabled = useTronClassConnectEnabled();
  const nuni = useOptionalNuniSession();
  const [clock] = useState(createClock);
  const now = useSyncExternalStore(clock.subscribe, clock.getSnapshot, clock.getServerSnapshot);
  const session = nuni?.session && !nuni.loading && !nuni.error && !nuni.pendingLogout
    ? { accountId: nuni.session.platformAccountId, context: nuni.session.context }
    : null;
  const timetable = useTronClassTimetable({
    session,
    schoolId,
    paused: !enabled || paused || !!nuni?.loading || !!nuni?.error,
    loginRevision: nuni?.session?.courseworkRevision,
  });
  const ecampus = usePuEcampusTimetable(schoolId, paused);
  const tronclass = savedSchoolTimetableRecords(timetable.view, schoolId, now);
  const snapshot = ecampus.view.snapshot;
  const term = snapshot ? puTimetableTerm(snapshot.semester) : null;
  const currentSemester = currentSemesterCode(new Date(now));
  const hasEcampus = ecampus.connected && !!ecampus.revision && !!snapshot;
  const outsideCurrentSemester = hasEcampus && !!term && `${term.academicYear}${term.semester}` !== currentSemester;
  const useEcampus = hasEcampus && !outsideCurrentSemester;
  // Today falls back to the latest available term. Keep other E campus terms
  // in their saved source, so their weekly rows cannot become today's classes.
  const currentCourseIds = outsideCurrentSemester ? new Set((timetable.view.snapshot?.courses ?? [])
    .filter(course => {
      const originalTerm = parseTronClassSemester(course.semester);
      return originalTerm && `${originalTerm.academicYear}${originalTerm.semester}` === currentSemester;
    }).map(course => course.id)) : null;
  const currentTronclassRecords = currentCourseIds ? tronclass.records.filter(row =>
    currentCourseIds.has(automaticSchoolCourseId(row.id) ?? -1) &&
    `${row.academicYear}${row.semester}` === currentSemester) : tronclass.records;
  const hasCurrentTronclass = tronclass.connected && !!tronclass.revision && !!currentCourseIds?.size;
  const supplemental = useEcampus && snapshot?.partial
    ? partialTimetableSupplement(
      ecampus.records, snapshot.semester, tronclass.records, timetable.view.snapshot?.courses ?? [],
    ) : [];
  const fetchedAt = supplemental.length && tronclass.fetchedAt && ecampus.fetchedAt
    && Number.isFinite(Date.parse(tronclass.fetchedAt))
    && Date.parse(tronclass.fetchedAt) < Date.parse(ecampus.fetchedAt)
    ? tronclass.fetchedAt : ecampus.fetchedAt;
  const ecampusError = ecampus.error || (snapshot?.partial
    ? term ? PU_TIMETABLE_PARTIAL : PU_TIMETABLE_UNKNOWN_TERM : '');
  const selected = useEcampus ? {
    records: supplemental.length ? [...ecampus.records, ...supplemental] : ecampus.records,
    loading: ecampus.loading,
    updating: ecampus.updating || (supplemental.length > 0 && !!tronclass.updating),
    error: ecampusError, connected: ecampus.connected,
    emptySchedule: !snapshot?.partial && !ecampusError && ecampus.emptySchedule,
    revision: ecampus.revision, fetchedAt, window: undefined,
  } : outsideCurrentSemester ? {
    ...tronclass, records: currentTronclassRecords,
    error: tronclass.error || (!hasCurrentTronclass && !tronclass.loading ? '尚未取得本學期課表，請手動更新。' : ''),
    emptySchedule: hasCurrentTronclass && tronclass.emptySchedule,
  } : tronclass;
  return {
    ...selected,
    phase: useEcampus ? ecampus.view.phase : timetable.view.phase,
    view: timetable.view,
    source: useEcampus ? 'pu-ecampus' as const : 'tronclass' as const,
    ecampus,
    loginImport: ecampus.loginImport,
    reload: async (options?: { includeTronClass?: boolean }) => {
      // Credits can use TronClass courses with no meetings. Explicit enrollment
      // updates retry that source while the E campus selection is incomplete.
      const refreshEnrollment = options?.includeTronClass && snapshot?.partial;
      if (useEcampus && supplemental.length === 0 && !refreshEnrollment) await ecampus.reload();
      else await Promise.all([timetable.load(true), ecampus.reload()]);
    },
  };
}
