import { expect, it } from 'vitest';
import {
  courseReviewTarget,
  teacherReviewHref,
  teacherReviewReceiptHref,
} from './teacherReviewNavigation';
import type { TeacherReviewRow } from './teacherReviewQueue';

const row: TeacherReviewRow = {
  key: 'row',
  workspaceId: 'cw_11111111-1111-4111-8111-111111111111',
  courseTitle: '資料庫',
  kind: 'assignment',
  activityId: 'cwa_22222222-2222-4222-8222-222222222222',
  activityTitle: '期末作業',
  dueAt: null,
  displayName: '林同學',
  platformAccountId: 'pa_33333333-3333-4333-8333-333333333333',
  submittedAt: '2026-12-11T08:00:00Z',
  reviewedAt: null,
  teacherFeedback: null,
};

it.each(['assignment', 'quiz'] as const)(
  'preserves campus context and lands on the exact %s recipient',
  (kind) => {
    const current = { ...row, kind };
    const href = teacherReviewReceiptHref(
      current,
      'campus=pu&schoolId=pu&courses=teaching&review=other&secret=no',
    );
    const url = new URL(href, 'https://campus.local');
    expect(url.pathname).toBe(`/classroom/course/${row.workspaceId}`);
    expect(url.searchParams.get('campus')).toBe('pu');
    expect(url.searchParams.get('schoolId')).toBe('pu');
    expect(url.searchParams.get('secret')).toBeNull();
    expect(courseReviewTarget(href, kind, row.activityId)).toBe(row.platformAccountId);
    expect(courseReviewTarget(href, kind, 'another-activity')).toBeNull();
    expect(
      courseReviewTarget(href, kind === 'quiz' ? 'assignment' : 'quiz', row.activityId),
    ).toBeNull();
  },
);

it('does not treat malformed recipient identifiers or unrelated hashes as feedback targets', () => {
  expect(
    courseReviewTarget(
      `?review=../other#assignment-${row.activityId}`,
      'assignment',
      row.activityId,
    ),
  ).toBeNull();
  expect(
    courseReviewTarget(`?review=${row.platformAccountId}#members`, 'assignment', row.activityId),
  ).toBeNull();
  expect(teacherReviewHref('campus=pu&workspace=tasks&courses=studying')).toBe(
    '/classroom/review?campus=pu&courses=teaching',
  );
});
