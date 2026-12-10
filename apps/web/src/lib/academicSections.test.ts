import { expect, it } from 'vitest';
import {
  STUDENT_ACADEMIC_SECTIONS,
  studentAcademicSectionLabels,
} from '@campus/shared/src/academicSections';
import {
  ACADEMIC_LMS_SECTIONS,
  ACADEMIC_SECTIONS,
  ACADEMIC_TRONCLASS_SECTION,
  TRONCLASS_SECTION,
  academicLmsSections,
  academicNavigationPath,
} from './academicSections';

it('keeps a stable academic secondary-nav vocabulary', () => {
  expect(ACADEMIC_SECTIONS.map((section) => section.label)).toEqual([
    '課表',
    '課程與作業',
    '成績',
    '學分規劃',
    '行事曆',
  ]);
  expect(ACADEMIC_LMS_SECTIONS.map((section) => section.label)).toEqual([
    '校方課程',
    '校方作業與教材',
  ]);
  expect(ACADEMIC_TRONCLASS_SECTION).toEqual({ path: '/tronclass', label: '玩課雲課務' });
  expect(TRONCLASS_SECTION).toEqual({ path: '/tronclass', label: '連接 TronClass' });
});

it('derives student section labels and order from shared academicSections', () => {
  expect(ACADEMIC_SECTIONS.map((section) => section.label)).toEqual(studentAcademicSectionLabels());
  expect(ACADEMIC_SECTIONS.map((section) => section.path)).toEqual(
    STUDENT_ACADEMIC_SECTIONS.map((section) => section.webPath),
  );
});

it.each([
  ['/timetable', '/timetable'],
  ['/classroom', '/classroom'],
  ['/classroom/course/cs101', '/classroom'],
  ['/classroom/material-bookmarks', '/classroom'],
  ['/grades', '/grades'],
  ['/credit-planner', '/credit-planner'],
  ['/credit-planner/review', '/credit-planner'],
  ['/calendar', '/calendar'],
  ['/school-courses', '/school-courses'],
  ['/tronclass', '/tronclass'],
  ['/tronclass/homework', '/tronclass'],
  ['/school-lms', '/school-lms'],
  ['/school-lms/homework/1/2', '/school-lms'],
  ['/import', '/import'],
] as const)('maps %s onto academic navigation path %s', (pathname, expected) => {
  expect(academicNavigationPath(pathname)).toBe(expected);
});

it.each([
  '/classroom/grades', '/classroom/account', '/classroom/login',
  '/course/cs101', '/course/cs101/attendance', '/teacher/course/cs101',
  '/teacher/course/cs101/assignments', '/groups', '/groups/course-team',
  '/groups/music/club', '/life', '/teacher', null,
])(
  'does not treat %s as an academic navigation surface',
  (pathname) => {
    expect(academicNavigationPath(pathname)).toBeNull();
  },
);

const lmsLabels = (options: Parameters<typeof academicLmsSections>[0]) =>
  academicLmsSections(options).map((section) => section.label);

it('gives school coursework one entrance: the workspace replaces the read-only page', () => {
  expect(lmsLabels({ pathname: '/grades', tronClassEnabled: true, schoolLmsEnabled: true, campus: 'pu' }))
    .toEqual(['玩課雲課務', '校方課程']);
  expect(lmsLabels({ pathname: '/grades', tronClassEnabled: false, schoolLmsEnabled: true, campus: 'pu' }))
    .toEqual(['校方課程', '校方作業與教材']);
  expect(lmsLabels({ pathname: '/grades', tronClassEnabled: false, schoolLmsEnabled: false, campus: 'pu' }))
    .toEqual(['校方課程']);
});

it('offers the PU workspace only where it applies, and never drops the current page', () => {
  expect(lmsLabels({ pathname: '/grades', tronClassEnabled: true, schoolLmsEnabled: false, campus: 'ntu' }))
    .toEqual(['校方課程']);
  expect(lmsLabels({ pathname: '/grades', tronClassEnabled: true, schoolLmsEnabled: false, campus: 'all' }))
    .toEqual(['玩課雲課務', '校方課程']);
  expect(lmsLabels({ pathname: '/grades', tronClassEnabled: true, schoolLmsEnabled: false, campus: null }))
    .toEqual(['玩課雲課務', '校方課程']);
  // A direct link stays in the strip even when the flag is off or another campus is selected.
  expect(lmsLabels({ pathname: '/tronclass', tronClassEnabled: false, schoolLmsEnabled: false, campus: 'ntu' }))
    .toEqual(['玩課雲課務', '校方課程']);
  expect(lmsLabels({ pathname: '/school-lms', tronClassEnabled: true, schoolLmsEnabled: true, campus: 'pu' }))
    .toEqual(['玩課雲課務', '校方課程', '校方作業與教材']);
});
