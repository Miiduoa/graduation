import { expect, it } from 'vitest';
import { workspaceChoices, workspaceForPath, workspaceLinks } from './desktopWorkspaces';

it.each([
  ['/', 'student'],
  ['/timetable', 'student'],
  ['/teacher', 'teacher'],
  ['/teacher/course/cs101/attendance', 'teacher'],
  ['/merchant/workspace', 'merchant'],
  ['/merchant/apply', 'student'],
  ['/school/admin', 'school'],
  ['/admin/announcements', 'school'],
  ['/admin/course-verifications', 'school'],
  ['/admin', 'platform'],
  ['/admin/login', 'student'],
  ['/staff/dorm', 'dorm'],
  ['/lms-admin/members', 'lms'],
] as const)('places %s in the %s space', (pathname, expected) => {
  expect(workspaceForPath(pathname)).toBe(expected);
});

it('offers the five teaching areas and keeps the open course tool marked', () => {
  const links = workspaceLinks('teacher', { pathname: '/teacher' });
  expect(links.map((link) => [link.label, link.href])).toEqual([
    ['授課總覽', '/teacher'],
    ['課程內容', '/teacher/content'],
    ['批改與成績', '/teacher/grading'],
    ['點名', '/teacher/attendance'],
    ['申請審核', '/teacher/requests'],
  ]);
  expect(links.find((link) => link.current)?.label).toBe('授課總覽');
  const course = workspaceLinks('teacher', { pathname: '/teacher/course/c1/attendance' });
  expect(course.find((link) => link.current)?.label).toBe('點名');
  const grading = workspaceLinks('teacher', { pathname: '/teacher/grading' });
  expect(grading.filter((link) => link.current).map((link) => link.label)).toEqual(['批改與成績']);
});

it('links platform sections through the workbench hash and marks the open one', () => {
  const links = workspaceLinks('platform', { pathname: '/admin', hash: '#reports' });
  expect(links.map((link) => link.href)).toEqual([
    '/admin#overview',
    '/admin#school-review',
    '/admin#schools',
    '/admin#reports',
    '/admin#audit',
  ]);
  expect(links.filter((link) => link.current).map((link) => link.id)).toEqual(['reports']);
});

it('keeps the selected store when switching between orders and the store', () => {
  const search = new URLSearchParams('tenant=pu&location=main&section=orders');
  const links = workspaceLinks('merchant', { pathname: '/merchant/workspace', search });
  expect(links[0].current).toBe(true);
  expect(links[0].href).toBe('/merchant/workspace?tenant=pu&location=main&section=orders');
  expect(links[1].href).toBe('/merchant/workspace?tenant=pu&location=main');
  search.set('section', 'menu');
  const menu = workspaceLinks('merchant', { pathname: '/merchant/workspace', search });
  expect(menu.filter((link) => link.current).map((link) => link.id)).toEqual(['store']);
});

it('only offers role spaces the session confirmed', () => {
  expect(
    workspaceChoices({ current: 'student', hasSchoolRole: false, isPlatformOperator: false }),
  ).toEqual([{ id: 'student', label: '個人空間', href: '/' }]);
  expect(
    workspaceChoices({ current: 'teacher', hasSchoolRole: true, isPlatformOperator: true }).map(
      (choice) => choice.id,
    ),
  ).toEqual(['student', 'teacher', 'school', 'platform']);
});

it('school sidebar offers no dead teaching-admin entry and no duplicate link ids', () => {
  const links = workspaceLinks('school', { pathname: '/school/admin' });
  expect(links.some((link) => link.href.startsWith('/lms-admin'))).toBe(false);
  expect(new Set(links.map((link) => link.id)).size).toBe(links.length);
});

it('teaching-admin space points at work that opens instead of dead sub-pages', () => {
  const links = workspaceLinks('lms', { pathname: '/lms-admin/members' });
  expect(links.map((link) => [link.label, link.href])).toEqual([
    ['授課課程', '/classroom'],
    ['課務申訴審核', '/teacher/appeals'],
  ]);
});
