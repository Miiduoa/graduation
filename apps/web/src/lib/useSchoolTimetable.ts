'use client';

import { useState, useSyncExternalStore } from 'react';
import type { PersonalImportRecord } from '@campus/shared/src/imports/types';
import { parseTronClassSemester } from '@campus/shared/src/imports/tronClassTimetable';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { currentSemesterCode } from './academicRecords';
import { puTimetableTerm } from './puTimetable';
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

export function useSchoolTimetable(schoolId: string, paused = false) {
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
  // Only a complete current-semester E campus result may replace dated TronClass meetings.
  const completeCurrent = ecampus.connected && !!ecampus.revision && !!snapshot && !snapshot.partial
    && !!term && `${term.academicYear}${term.semester}` === currentSemesterCode(new Date(now));
  const merging = !!snapshot && ecampus.connected && !completeCurrent;
  const supplemental = merging
    ? partialTimetableSupplement(
      ecampus.records, snapshot.semester, tronclass.records, timetable.view.snapshot?.courses ?? [],
    ) : [];
  const fetchedAt = merging && supplemental.length && tronclass.fetchedAt && ecampus.fetchedAt
    && Number.isFinite(Date.parse(tronclass.fetchedAt))
    && Date.parse(tronclass.fetchedAt) < Date.parse(ecampus.fetchedAt)
    ? tronclass.fetchedAt : merging ? ecampus.fetchedAt : tronclass.fetchedAt;
  const selected = completeCurrent ? {
    records: ecampus.records, loading: ecampus.loading, updating: ecampus.updating,
    error: ecampus.error, connected: ecampus.connected, emptySchedule: ecampus.emptySchedule,
    revision: ecampus.revision, fetchedAt: ecampus.fetchedAt, window: undefined,
  } : merging ? {
    ...tronclass,
    records: [...ecampus.records, ...supplemental],
    loading: ecampus.loading && !tronclass.records.length,
    updating: ecampus.updating || (supplemental.length > 0 && !!tronclass.updating),
    error: ecampus.error || tronclass.error,
    connected: tronclass.connected || ecampus.connected,
    emptySchedule: tronclass.emptySchedule && !ecampus.records.length,
    revision: ecampus.revision ?? tronclass.revision,
    fetchedAt,
    window: tronclass.window,
  } : tronclass;
  return {
    ...selected,
    phase: completeCurrent ? ecampus.view.phase : timetable.view.phase,
    view: timetable.view,
    source: completeCurrent ? 'pu-ecampus' as const : 'tronclass' as const,
    ecampus,
    reload: async () => {
      // A completed current-semester E campus schedule, or a partial one that
      // already supplies every displayed meeting, needs no second school scrape.
      if (completeCurrent || (merging && supplemental.length === 0)) await ecampus.reload();
      else await Promise.all([timetable.load(true), ecampus.reload()]);
    },
  };
}
