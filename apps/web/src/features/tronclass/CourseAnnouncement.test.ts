import { expect, it } from 'vitest';
import type { TronClassAnnouncement, TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';
import { relatedCoursework } from './CourseAnnouncement';

const item: TronClassAnnouncement = {
  id: 1,
  courseId: 12,
  courseName: '資訊管理',
  title: '期末報告說明',
  content: '請參閱繳交範例，再繳交 Homework 10。',
  publishedAt: null,
  href: '',
  source: 'course',
};
const other = {
  id: 2,
  courseId: 13,
  courseName: '其他',
  title: '期末報告',
  deadline: null,
  deadlineLabel: '',
  description: '',
  submitted: false,
  href: '',
};
const snapshot: TronClassSnapshot = {
  revision: 'a'.repeat(32),
  fetchedAt: '2026-12-10T09:00:00Z',
  partial: false,
  errors: [],
  courses: [
    {
      id: 12,
      name: '資訊管理',
      code: 'IM',
      teachers: [],
      semester: null,
      status: 'ongoing',
      courseRole: 'student',
      href: '',
    },
  ],
  homework: [other, { ...other, id: 3, courseId: 12, title: 'Homework 1' }],
  announcements: [item],
  materials: [
    {
      id: 4,
      courseId: 12,
      courseName: '資訊管理',
      title: '繳交範例',
      type: 'material',
      href: '',
      files: [],
    },
  ],
};
it('only links unique same-course titles, ignoring a numbered prefix and cross-course matches', () => {
  const match = relatedCoursework(item, snapshot);
  expect(match?.homework).toBeUndefined();
  expect(match?.material?.id).toBe(4);
  const duplicate = { ...other, courseId: 12 };
  expect(
    relatedCoursework(item, { ...snapshot, homework: [duplicate, { ...duplicate, id: 5 }] })
      ?.homework,
  ).toBeUndefined();
});
it('withholds suggestions for partial data, unverified roles or teacher snapshots', () => {
  expect(relatedCoursework(item, { ...snapshot, partial: true })).toBeNull();
  expect(relatedCoursework(item, { ...snapshot, courses: [] })).toBeNull();
  expect(
    relatedCoursework(item, {
      ...snapshot,
      courses: [{ ...snapshot.courses[0], courseRole: 'teacher' }],
    }),
  ).toBeNull();
});
