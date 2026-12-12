'use client';

import { useSyncExternalStore } from 'react';
import { parseCourseWorkHash } from '@/lib/courseWorkLanding';
import { classroomContext, classroomCourseHref } from './studyNavigation';
import { subscribeCourseLocation } from './useCoursePanel';
import type { ReviewKind, TeacherReviewRow } from './teacherReviewQueue';

const ACCOUNT_ID = /^pa_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function teacherReviewHref(context: string) {
  const params = classroomContext(new URLSearchParams(context));
  params.set('courses', 'teaching');
  params.delete('workspace');
  return `/classroom/review?${params.toString()}`;
}

export function teacherReviewReceiptHref(row: TeacherReviewRow, context: string) {
  const url = new URL(
    classroomCourseHref(row.workspaceId, context, { kind: row.kind, id: row.activityId }),
    'https://campus.local',
  );
  url.searchParams.set('review', row.platformAccountId);
  return `${url.pathname}${url.search}${url.hash}`;
}

export function courseReviewTarget(location: string, kind: ReviewKind, activityId: string) {
  const url = new URL(location || '/', 'https://campus.local');
  const target = parseCourseWorkHash(url.hash);
  const account = url.searchParams.get('review');
  return target?.kind === kind && target.id === activityId && account && ACCOUNT_ID.test(account)
    ? account
    : null;
}

export function useCourseReviewTarget(kind: ReviewKind, activityId: string) {
  const location = useSyncExternalStore(
    subscribeCourseLocation,
    () => `${window.location.search}${window.location.hash}`,
    () => '',
  );
  return courseReviewTarget(location, kind, activityId);
}

/** A late activity-frame landing must not steal focus from its already-open recipient. */
export function linkedReviewHasFocus(workspaceId: string, kind: ReviewKind, activityId: string) {
  const account = courseReviewTarget(
    `${window.location.search}${window.location.hash}`,
    kind,
    activityId,
  );
  if (!account) return false;
  const receipt = document.getElementById(
    `${kind}-receipt-${workspaceId}-${activityId}-${account}`,
  );
  return !!receipt?.contains(document.activeElement);
}
