'use client';

import type { ReactNode } from 'react';
import { useCallback } from 'react';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { usePersonalImportScope } from '@/lib/usePersonalImports';
import { useTronClassCoursework } from '@/lib/useTronClassCoursework';
import { WorkspaceList } from './WorkspaceList';

/** One owner-scoped reader supplies the directory, agenda, export and workload picker. */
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
  const schoolCoursework = useTronClassCoursework({
    session: matchesOwner ? { accountId: session.platformAccountId, context: session.context } : null,
    schoolId,
    ...(session.courseworkRevision ? { loginRevision: session.courseworkRevision } : {}),
    paused: paused || loading,
    overviewContents: true,
    autoRead: true,
    onSessionInvalidated: invalidated,
  });
  // The hook first verifies the existing platform-owned school binding. Replacement,
  // expired and disconnected bindings never reuse the previous account's coursework.
  return <WorkspaceList key={JSON.stringify([session.platformAccountId, session.context, schoolId, scope.schoolId])}
    sidebarFooter={sidebarFooter}
    schoolCoursework={schoolId && matchesOwner && !paused ? schoolCoursework : undefined} />;
}
