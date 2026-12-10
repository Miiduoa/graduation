'use client';

import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { useTronClassCoursework } from '@/lib/useTronClassCoursework';
import { WorkspaceList } from './WorkspaceList';

export function UnifiedWorkspaceList({ session, paused, refreshSession }: {
  session: { platformAccountId: string; context: string; courseworkRevision?: string };
  paused: boolean;
  refreshSession: () => Promise<unknown>;
}) {
  const school = useOptionalSelectedSchool();
  const schoolId = school && !school.loading && school.catalogStatus === 'ready' && isProvidenceSchoolId(school.selectedSchoolId) ? 'pu' : null;
  const coursework = useTronClassCoursework({
    session: { accountId: session.platformAccountId, context: session.context },
    schoolId,
    loginRevision: session.courseworkRevision,
    paused,
    onSessionInvalidated: () => void refreshSession(),
  });
  const directory = useTronClassCoursework({
    session: { accountId: session.platformAccountId, context: session.context },
    schoolId,
    loginRevision: session.courseworkRevision,
    timetableOnly: true,
    paused: paused || !!coursework.view.snapshot,
    onSessionInvalidated: () => void refreshSession(),
  });
  const index = directory.view.courseIndex;
  const verifiedIndex = index && index.revision === session.courseworkRevision &&
    coursework.view.connection?.revision === index.revision && !coursework.view.reconnect &&
    (coursework.view.phase === 'reading' || coursework.view.phase === 'ready') ? index : undefined;
  const view = verifiedIndex && !coursework.view.snapshot
    ? { ...coursework.view, courseIndex: verifiedIndex } : coursework.view;
  return <WorkspaceList schoolCoursework={schoolId && !paused ? { ...coursework, view } : undefined} />;
}
