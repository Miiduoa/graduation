'use client';

import { useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { schoolCourseHref, type SchoolCourseDestination } from '@/lib/schoolCourseRoutes';
import type { TronClassCourseTarget } from '@/lib/tronClassWorkspaceLink';
import { TronClassWorkspace } from './TronClassWorkspace';

export function SchoolCourseWorkspace({ destination, campusLoginAvailable = false }: {
  destination: SchoolCourseDestination;
  campusLoginAvailable?: boolean;
}) {
  const router = useRouter();
  const navigate = useCallback((target: TronClassCourseTarget | null, exitDirectory = false) => {
    if (!target) {
      // A permission or session recheck may retire the visible course while retaining
      // same-owner drafts. Only an explicit directory action leaves the workspace.
      if (exitDirectory) router.push('/classroom?campus=pu');
      return;
    }
    router.replace(schoolCourseHref(target.courseId, {
      tab: target.view === 'school'
        ? (destination.tab === 'grades' ? 'grades' : 'activities')
        : target.view ?? 'homework',
      homeworkId: target.homeworkId,
      revision: destination.revision,
    }), { scroll: false });
  }, [router, destination.revision, destination.tab]);
  const view = destination.tab === 'homework' ? undefined
    : destination.tab === 'activities' || destination.tab === 'grades' ? 'school' : destination.tab;
  const workLanding = destination.revision
    ? { campus: 'pu' as const, ...destination }
    : null;
  return (
    <TronClassWorkspace
      key={`${destination.courseId}:${destination.tab}:${destination.homeworkId ?? ''}`}
      fixedDestination
      campusLoginAvailable={campusLoginAvailable}
      onNavigate={navigate}
      destination={{ courseId: destination.courseId, homeworkId: destination.homeworkId, view }}
      workLanding={workLanding}
      courseTab={destination.tab === 'activities' ? 'school' : destination.tab}
    />
  );
}
