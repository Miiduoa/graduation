'use client';

import type { ReactNode } from 'react';
import { useCallback } from 'react';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { usePersonalImportScope } from '@/lib/usePersonalImports';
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
    loginRevision: session.courseworkRevision,
    paused,
    autoRead: true,
    onSessionInvalidated: () => void refreshSession(),
  });
  const overview = useTronClassCoursework({
    session: { accountId: session.platformAccountId, context: session.context },
    schoolId,
    loginRevision: session.courseworkRevision,
    paused,
    overviewContents: true,
    autoRead: true,
    onSessionInvalidated: invalidated,
  });
  const homework = coursework.view.snapshot ? coursework : overview.view.snapshot ? overview : coursework;
  const directory = useTronClassCoursework({
    session: { accountId: session.platformAccountId, context: session.context },
    schoolId,
    loginRevision: session.courseworkRevision,
    timetableOnly: true,
    paused: paused || !!homework.view.snapshot,
    onSessionInvalidated: () => void refreshSession(),
  });
  const index = directory.view.courseIndex;
  const verifiedIndex = index
    && (!session.courseworkRevision || index.revision === session.courseworkRevision)
    && !homework.view.reconnect
    && !directory.view.reconnect
      ? index
      : undefined;
  const view = verifiedIndex && !homework.view.snapshot
    ? {
        ...homework.view,
        connection: homework.view.connection ?? directory.view.connection,
        courseIndex: verifiedIndex,
        phase: homework.view.phase === 'checking' || homework.view.phase === 'disabled'
          ? 'reading' as const
          : homework.view.phase,
      }
    : homework.view;
  // The hook first verifies the existing platform-owned school binding. Replacement,
  // expired and disconnected bindings never reuse the previous account's coursework.
  return <WorkspaceList sidebarFooter={sidebarFooter}
    schoolCoursework={schoolId && !paused ? { ...homework, view } : undefined} />;
}
