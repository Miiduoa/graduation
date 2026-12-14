'use client';

import type { ReactNode } from 'react';
import { useCallback, useMemo } from 'react';
import { importedTimetableCourses } from '@campus/shared/src/importedCourseSchedule';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { usePersonalImportScope, usePersonalImports } from '@/lib/usePersonalImports';
import { useEcampusCourseTimes } from '@/lib/ecampusCourseTimes';
import { useTronClassCoursework } from '@/lib/useTronClassCoursework';
import { WorkspaceList } from './WorkspaceList';

/** Owner-scoped readers supply the directory, agenda, export and workload picker. */
export function UnifiedWorkspaceList({ session, paused, refreshSession, sidebarFooter }: {
  session: { platformAccountId: string; context: string; courseworkRevision?: string };
  paused: boolean;
  refreshSession: () => Promise<unknown>;
  sidebarFooter?: ReactNode;
}) {
  const { scope, loading } = usePersonalImportScope();
  const school = useOptionalSelectedSchool();
  const matchesOwner = scope.owner === `platform:${session.platformAccountId}`;
  // TronClass gives no class times at some schools; the user's own timetable fills them in.
  const imported = usePersonalImports(scope, !loading && matchesOwner);
  const importedTimetable = useMemo(
    () => matchesOwner ? importedTimetableCourses(imported.records, { schoolId: scope.schoolId }) : [],
    [imported.records, matchesOwner, scope.schoolId],
  );
  // 登入時讀一次的 E校園上課時間，只存在這個瀏覽器、這個帳號名下。
  const ecampusTimetable = useEcampusCourseTimes(scope.owner, !loading && matchesOwner);
  const selectedPu = school && !school.loading && school.catalogStatus === 'ready' &&
    isProvidenceSchoolId(school.selectedSchoolId);
  const importPu = isProvidenceSchoolId(scope.schoolId) || scope.schoolId === 'pu';
  const schoolId = selectedPu || importPu ? 'pu' : null;
  const invalidated = useCallback(() => { void refreshSession(); }, [refreshSession]);
  const owner = matchesOwner ? { accountId: session.platformAccountId, context: session.context } : null;
  const loginRevision = session.courseworkRevision ? { loginRevision: session.courseworkRevision } : {};
  const readPaused = paused || loading;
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
    ecampusTimetable={ecampusTimetable}
    schoolCoursework={schoolId && matchesOwner && !paused ? { ...overview, view } : undefined} />;
}
