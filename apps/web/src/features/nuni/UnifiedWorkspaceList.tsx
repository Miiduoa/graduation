'use client';

import type { ReactNode } from 'react';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { useTronClassCoursework } from '@/lib/useTronClassCoursework';
import { WorkspaceList } from './WorkspaceList';

export function UnifiedWorkspaceList({ session, paused, refreshSession, sidebarFooter }: {
  session: { platformAccountId: string; context: string; courseworkRevision?: string };
  paused: boolean;
  refreshSession: () => Promise<unknown>;
  sidebarFooter?: ReactNode;
}) {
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
    session: { accountId: session.platformAccountId, context: session.context },
    schoolId,
    loginRevision: session.courseworkRevision,
    paused,
    overviewContents: true,
    autoRead: true,
    onSessionInvalidated: () => void refreshSession(),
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
