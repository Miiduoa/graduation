'use client';

import type { ReactNode } from 'react';
import { useCallback, useMemo } from 'react';
import { courseMatchKey, type TimetableCourse } from '@campus/shared/src/courseScheduleMatch';
import { importedTimetableCourses } from '@campus/shared/src/importedCourseSchedule';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { usePersonalImportScope, usePersonalImports } from '@/lib/usePersonalImports';
import { useClientNow } from '@/lib/useMaterialClientState';
import { useSchoolTimetable } from '@/lib/useSchoolTimetable';
import { useTronClassCoursework } from '@/lib/useTronClassCoursework';
import { WorkspaceList } from './WorkspaceList';

function sameTimetableCourse(left: TimetableCourse, right: TimetableCourse): boolean {
  const leftCode = courseMatchKey(left.code), rightCode = courseMatchKey(right.code);
  if (leftCode && rightCode) return leftCode === rightCode;
  return courseMatchKey(left.name) === courseMatchKey(right.name);
}

/** Owner-scoped readers supply the directory, agenda, export and workload picker. */
export function UnifiedWorkspaceList({ session, paused, refreshSession, sidebarFooter }: {
  session: { platformAccountId: string; context: string; courseworkRevision?: string };
  paused: boolean;
  refreshSession: () => Promise<unknown>;
  sidebarFooter?: ReactNode;
}) {
  const { scope, loading } = usePersonalImportScope();
  const now = useClientNow();
  const school = useOptionalSelectedSchool();
  const matchesOwner = scope.owner === `platform:${session.platformAccountId}`;
  // Display projection only; saved school rows never enter the personal ledger.
  const imported = usePersonalImports(scope, !loading && matchesOwner);
  const selectedPu = school && !school.loading && school.catalogStatus === 'ready' &&
    isProvidenceSchoolId(school.selectedSchoolId);
  const importPu = isProvidenceSchoolId(scope.schoolId) || scope.schoolId === 'pu';
  const schoolId = selectedPu || importPu ? 'pu' : null;
  const invalidated = useCallback(() => { void refreshSession(); }, [refreshSession]);
  const owner = matchesOwner ? { accountId: session.platformAccountId, context: session.context } : null;
  const loginRevision = session.courseworkRevision ? { loginRevision: session.courseworkRevision } : {};
  const readPaused = paused || loading;
  const timetablePaused = readPaused || !matchesOwner || !importPu || schoolId !== 'pu';
  const schoolTimetable = useSchoolTimetable(schoolId ?? 'personal', timetablePaused);
  const importedTimetable = useMemo(() => {
    if (!matchesOwner || readPaused || now === null) return [];
    const at = new Date(now);
    const personal = importedTimetableCourses(imported.records, { schoolId: scope.schoolId, now: at });
    if (timetablePaused || !schoolTimetable.connected || schoolTimetable.source !== 'pu-ecampus') return personal;
    const automatic = importedTimetableCourses(schoolTimetable.records.filter(row =>
      /^auto-pu-ecampus-[a-f0-9]{64}$/.test(row.id)), { schoolId: 'pu', now: at });
    // An unambiguous personal course takes precedence. Different known codes
    // remain separate even when their names match; ambiguous names replace neither.
    const supplemental = automatic.filter(course => {
      const matching = personal.filter(candidate => sameTimetableCourse(candidate, course));
      return matching.length !== 1 || automatic.filter(candidate => sameTimetableCourse(matching[0], candidate)).length !== 1;
    });
    return [...personal, ...supplemental];
  }, [imported.records, matchesOwner, now, readPaused, scope.schoolId, timetablePaused,
    schoolTimetable.connected, schoolTimetable.source, schoolTimetable.records]);
  // The overview includes homework and materials. A parallel homework-only
  // sync can replace it with an empty material list on entry or refresh.
  const overview = useTronClassCoursework({
    session: owner,
    schoolId,
    ...loginRevision,
    paused: readPaused,
    overviewContents: true,
    autoRead: true,
    onSessionInvalidated: invalidated,
  });
  const directory = useTronClassCoursework({
    session: owner,
    schoolId,
    ...loginRevision,
    timetableOnly: true,
    paused: readPaused || !!overview.view.snapshot,
    onSessionInvalidated: invalidated,
  });
  const index = directory.view.courseIndex;
  const verifiedIndex = index
    && (!session.courseworkRevision || index.revision === session.courseworkRevision)
    && !overview.view.reconnect
    && !directory.view.reconnect
      ? index
      : undefined;
  const view = verifiedIndex && !overview.view.snapshot
    ? {
        ...overview.view,
        connection: overview.view.connection ?? directory.view.connection,
        courseIndex: verifiedIndex,
        phase: overview.view.phase === 'checking' || overview.view.phase === 'disabled'
          ? 'reading' as const
          : overview.view.phase,
      }
    : overview.view;
  // The hook first verifies the existing platform-owned school binding. Replacement,
  // expired and disconnected bindings never reuse the previous account's coursework.
  return <WorkspaceList key={JSON.stringify([session.platformAccountId, session.context, schoolId, scope.schoolId])}
    sidebarFooter={sidebarFooter}
    importedTimetable={importedTimetable}
    schoolCoursework={schoolId && matchesOwner && !paused ? { ...overview, view } : undefined} />;
}
