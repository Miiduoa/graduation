import { describe, expect, it } from 'vitest';
import {
  compareTronClassCoursework,
  tronClassCourseRoleLabel,
  tronClassCourseworkState,
} from '@campus/shared/src/tronClassWorkspacePresentation';
import type { TronClassCourseRole } from '@campus/shared/src/tronClassCourseRole';

const now = Date.parse('2026-12-04T05:00:00Z');
const homework = { id: 1, courseId: 12, submitted: false, deadline: '2026-12-03T05:00:00Z' };

describe('course-scoped coursework presentation', () => {
  it('does not label a teaching assignment as a personal missed submission', () => {
    expect(tronClassCourseworkState(homework, now, 'teacher')).toBe('teaching');
    expect(tronClassCourseworkState({ ...homework, submitted: true }, now, 'teacher')).toBe('teaching');
    expect(tronClassCourseworkState(homework, now, 'student')).toBe('overdue');
  });

  it.each([undefined, 'unknown'] as const)('keeps an unverified or older course role unknown: %s', role => {
    expect(tronClassCourseworkState(homework, now, role)).toBe('unknown');
    expect(tronClassCourseworkState({ ...homework, submitted: true }, now, role)).toBe('unknown');
    expect(tronClassCourseRoleLabel(role)).toBe('課程身分待確認');
  });

  it('sorts mixed-role work without turning another course teacher into a student', () => {
    const roles = new Map<number, TronClassCourseRole>([[12, 'teacher'], [13, 'student'], [14, 'unknown']]);
    const rows = [homework,
      { ...homework, id: 2, courseId: 14 },
      { ...homework, id: 3, courseId: 13, deadline: '2026-12-05T05:00:00Z' }];
    expect([...rows].sort((a, b) => compareTronClassCoursework(a, b, now, roles)).map(row => row.courseId))
      .toEqual([13, 14, 12]);
    expect(rows[0].submitted).toBe(false);
  });
});
