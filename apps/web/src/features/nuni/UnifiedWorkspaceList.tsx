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
  const schoolId = school && !school.loading && school.catalogStatus === 'ready' &&
    isProvidenceSchoolId(school.selectedSchoolId) ? 'pu' : null;
  const coursework = useTronClassCoursework({
    session: { accountId: session.platformAccountId, context: session.context },
    schoolId,
    loginRevision: session.courseworkRevision,
    paused,
    autoRead: true,
    onSessionInvalidated: () => void refreshSession(),
  });
  const overview = useTronClassCoursework({
    session: owner,
    schoolId,
    loginRevision: session.courseworkRevision,
    paused,
    overviewContents: true,
    autoRead: true,
    onSessionInvalidated: invalidated,
  });
  const homework = coursework.view.snapshot ? coursework : overview.view.snapshot ? overview : coursework;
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
  return <WorkspaceList sidebarFooter={sidebarFooter}
    schoolCoursework={schoolId && !paused ? { ...homework, view } : undefined} />;
}
