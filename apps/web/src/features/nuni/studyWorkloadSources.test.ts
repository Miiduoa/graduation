import { expect, it } from 'vitest';
import type { NuniStudyTask } from '@campus/shared/src/nuniStudyAgenda';
import type { TronClassCourseworkView } from '@/lib/useTronClassCoursework';
import { nuniWorkloadSources, tronClassWorkloadSources, workloadSourceHref, workloadSourceSnapshot } from './studyWorkloadSources';

const now = Date.parse('2026-12-11T09:00:00+08:00');
const revision = 'a'.repeat(32);
function source(): TronClassCourseworkView {
  return {
    phase: 'ready', message: '', reconnect: false,
    connection: { schoolId: 'pu', connected: true, revision, account: 'student', userName: '同學', expiresAt: null },
    snapshot: { revision, fetchedAt: new Date(now).toISOString(), partial: false, errors: [], announcements: [], materials: [],
      courses: [{ id: 7, name: '資料庫', code: 'DB', teachers: [], semester: null, status: 'ongoing', courseRole: 'student',
        studentAuthorized: true, href: 'https://tronclass.pu.edu.tw/course/7/content' }],
      homework: [{ id: 9, courseId: 7, courseName: '資料庫', title: '報告', submitted: false,
        deadline: '2026-12-12T18:00:00+08:00', deadlineLabel: '', description: '作業內容',
        href: 'https://tronclass.pu.edu.tw/course/7/content#/learning-activity/9' }],
    },
  };
}

it('keeps native and school numeric IDs distinct and retains the binding in school selectors', () => {
  const task: NuniStudyTask = { id: '9', courseId: '7', title: '報告', courseTitle: '資料庫', kind: 'assignment',
    dueAt: '2026-12-12T18:00:00+08:00', state: 'open', submittedAt: null, reviewedAt: null, feedback: null };
  const native = nuniWorkloadSources([task])[0];
  const school = tronClassWorkloadSources(source(), 'pu', now).items[0];
  expect(native.key).toBe(JSON.stringify(['7', 'assignment', '9']));
  expect(school.key).toBe(JSON.stringify(['tronclass', revision, 7, 'assignment', 9]));
  expect(school.identity).toEqual({ source: 'tronclass', courseId: 7, homeworkId: 9, revision, kind: 'assignment' });
  expect(workloadSourceHref(school.identity, '')).toBe(`/tronclass?campus=pu&courseId=7&homeworkId=9&revision=${revision}`);
  expect(workloadSourceHref(native.identity, '')).toContain('/classroom/course/7');
});

it.each(['checking', 'reading', 'disconnected', 'error', 'disabled'] as const)(
  'does not use retained school coursework while the source is %s', phase => {
    expect(tronClassWorkloadSources({ ...source(), phase }, 'pu', now).items).toEqual([]);
  },
);

it.each(['school', 'revision', 'expiredBinding', 'oldSnapshot', 'futureSnapshot', 'invalidDate'] as const)(
  'rejects a school source with invalid %s evidence', change => {
    const view = source();
    let school = 'pu';
    if (change === 'school') school = 'nthu';
    if (change === 'revision') view.snapshot!.revision = 'b'.repeat(32);
    if (change === 'expiredBinding') view.connection!.expiresAt = new Date(now).toISOString();
    if (change === 'oldSnapshot') view.snapshot!.fetchedAt = new Date(now - 300_000).toISOString();
    if (change === 'futureSnapshot') view.snapshot!.fetchedAt = new Date(now + 60_001).toISOString();
    if (change === 'invalidDate') view.snapshot!.fetchedAt = 'unknown';
    expect(tronClassWorkloadSources(view, school, now).items).toEqual([]);
  },
);

it.each(['course', 'duplicate', 'id'] as const)('fails closed when school %s identity cannot be checked', change => {
  const view = source();
  if (change === 'course') view.snapshot!.homework[0].courseId = 8;
  if (change === 'duplicate') view.snapshot!.homework.push({ ...view.snapshot!.homework[0] });
  if (change === 'id') view.snapshot!.homework[0].id = 1.5;
  expect(tronClassWorkloadSources(view, 'pu', now)).toMatchObject({ items: [], partial: true });
});

it('does not infer pending work from unknown submissions and retains incomplete coverage', () => {
  const view = source(), original = view.snapshot!.homework[0];
  view.snapshot!.homework.push({ ...original, id: 10, submitted: true }, { ...original, id: 11, submitted: null });
  const result = tronClassWorkloadSources(view, 'pu', now);
  expect(result.items.map(item => item.key)).toEqual([JSON.stringify(['tronclass', revision, 7, 'assignment', 9])]);
  expect(result.partial).toBe(true);
  expect(result.message).toContain('尚未確認');
});

it('changes the selection fingerprint when the school description or fetched snapshot changes', () => {
  const view = source();
  const initial = tronClassWorkloadSources(view, 'pu', now).items;
  view.snapshot!.homework[0].description = '更新後作業內容';
  const updated = tronClassWorkloadSources(view, 'pu', now).items;
  expect(workloadSourceSnapshot(updated, [initial[0].key])).not.toBe(workloadSourceSnapshot(initial, [initial[0].key]));
  view.snapshot!.fetchedAt = new Date(now + 1).toISOString();
  const refreshed = tronClassWorkloadSources(view, 'pu', now).items;
  expect(refreshed[0].fingerprint).not.toBe(updated[0].fingerprint);
});

it.each(['teacher', 'unknown', undefined] as const)('never schedules student work for an unconfirmed student role: %s', role => {
  const view = source();
  view.snapshot!.courses[0].courseRole = role;
  const result = tronClassWorkloadSources(view, 'pu', now);
  expect(result.items).toEqual([]);
  expect(result.partial).toBe(role !== 'teacher');
});
