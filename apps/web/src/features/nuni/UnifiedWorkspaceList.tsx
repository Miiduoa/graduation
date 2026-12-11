'use client';

import Link from 'next/link';
import { useCallback } from 'react';
import { CampusIcon } from '@/components/CampusIcon';
import { usePersonalImportScope } from '@/lib/usePersonalImports';
import { useTronClassCoursework } from '@/lib/useTronClassCoursework';
import { WorkspaceList } from './WorkspaceList';
import shared from './NuniApp.module.css';
import styles from './StudyWorkspace.module.css';

/** One owner-scoped reader supplies the directory, agenda, export and workload picker. */
export function UnifiedWorkspaceList({ session, paused, refreshSession }: {
  session: { platformAccountId: string; context: string };
  paused: boolean;
  refreshSession: () => Promise<unknown>;
}) {
  const { scope, loading } = usePersonalImportScope();
  const matchesOwner = scope.owner === `platform:${session.platformAccountId}`;
  const invalidated = useCallback(() => { void refreshSession(); }, [refreshSession]);
  const schoolCoursework = useTronClassCoursework({
    session: matchesOwner ? { accountId: session.platformAccountId, context: session.context } : null,
    schoolId: scope.schoolId,
    paused: paused || loading,
    onSessionInvalidated: invalidated,
  });
  const schoolEnabled = scope.schoolId === 'pu';
  return <WorkspaceList key={JSON.stringify([session.platformAccountId, session.context, scope.schoolId])}
    schoolCoursework={schoolEnabled ? schoolCoursework : undefined}
    sidebarFooter={schoolEnabled && schoolCoursework.view.phase !== 'disabled' ? (
      <section className={styles.sidePanel}>
        <div className={styles.sideTitle}><CampusIcon name="course" size={20} /><h2>玩課雲</h2></div>
        <Link className={`${shared.button} ${shared.secondary}`} href="/tronclass?campus=pu">
          {schoolCoursework.view.connection?.connected ? '管理玩課雲連接' : '連接玩課雲'}
          <CampusIcon name="arrow" size={16} />
        </Link>
      </section>
    ) : undefined} />;
}
