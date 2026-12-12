import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';
import { parseTronClassCourseRole } from '@campus/shared/src/tronClassCourseRole';
import { decodeTronClassCourseIndex } from '@campus/shared/src/tronClassCourseIndex';
import { parseTronClassResult } from './tronClassIntegrationClient';

const { normalizeTcCourse } = createRequire(import.meta.url)(
  '../../../../backend/functions/tronClassScraper.js',
) as { normalizeTcCourse: (course: Record<string, unknown>, status: string) => Record<string, unknown> };

const course = { id: 12, name: '資料結構', code: 'CS301', teachers: ['測試老師'],
  semester: '115-1', status: 'ongoing', href: 'https://tronclass.pu.edu.tw/course/12/content' };
const index = { kind: 'course-index', revision: 'a'.repeat(32), fetchedAt: '2026-12-11T00:00:00.000Z',
  courses: [course], errors: [], partial: false };

describe('authenticated course role context', () => {
  it.each([
    [{ role: 'student' }, 'student'], [{ enroll_role: 'student' }, 'student'],
    [{ role: 'teacher', enroll_role: 'teacher' }, 'teacher'],
    [{}, 'unknown'], [{ role: 'unknown' }, 'unknown'], [{ role: 'student', enroll_role: 'teacher' }, 'unknown'],
    [{ role: 'student', enroll_role: null }, 'unknown'], [{ role: 'assistant' }, 'unknown'],
    [{ account: 's1234567', studentId: '1234567', teachers: [] }, 'unknown'],
  ])('does not infer or upgrade course context from %j', (value, expected) => {
    expect(parseTronClassCourseRole(value)).toBe(expected);
  });

  it.each([
    [{ role: 'student' }, 'student'], [{ enroll_role: 'teacher' }, 'teacher'],
    [{ role: 'teacher', enroll_role: 'teacher' }, 'teacher'],
    [{}, 'unknown'], [{ role: 'unknown' }, 'unknown'], [{ role: 'student', enroll_role: 'teacher' }, 'unknown'],
    [{ role: 'student', enroll_role: null }, 'unknown'], [{ role: 'assistant' }, 'unknown'],
    [{ account: 's1234567', studentId: '1234567', teachers: [] }, 'unknown'],
  ])('keeps unknown after scraper normalize for missing or conflicting %j', (value, expected) => {
    const row = value as Record<string, unknown>;
    const normalized = normalizeTcCourse({ id: 12, name: '資料結構', ...row }, 'ongoing');
    expect(parseTronClassCourseRole(normalized)).toBe(expected);
    if (!Object.hasOwn(row, 'role') && !Object.hasOwn(row, 'enroll_role')) {
      expect(normalized).not.toHaveProperty('role');
      expect(normalized).not.toHaveProperty('enroll_role');
    }
    if (Object.hasOwn(row, 'enroll_role')) expect(normalized.enroll_role).toBe(row.enroll_role);
  });

  it('does not execute accessors or trust inherited role evidence', () => {
    const getter = vi.fn(() => 'student');
    expect(parseTronClassCourseRole(Object.defineProperty({}, 'role', { get: getter }))).toBe('unknown');
    expect(getter).not.toHaveBeenCalled();
    expect(parseTronClassCourseRole(Object.create({ role: 'student' }))).toBe('unknown');
  });

  it.each(['student', 'teacher', 'unknown'] as const)('keeps verified %s context in index and snapshot decoders', role => {
    const row = { ...course, courseRole: role, schedule: '每週三下午，教室另行公告' };
    const decoded = decodeTronClassCourseIndex({ ...index, courses: [row] });
    expect(decoded?.courses).toEqual([row]);
    const snapshot = { revision: index.revision, fetchedAt: index.fetchedAt, courses: [row],
      homework: [], announcements: [], materials: [], errors: [], partial: false };
    expect(parseTronClassResult('sync', snapshot, { revision: index.revision })).toEqual(snapshot);
  });

  it('preserves older source shape without inventing student status or schedule', () => {
    expect(decodeTronClassCourseIndex(index)).toEqual(index);
    expect(decodeTronClassCourseIndex(index)?.courses[0]).not.toHaveProperty('courseRole');
  });

  it.each([{ courseRole: 'admin' }, { courseRole: 1 }, { courseRole: null },
    { schedule: 123 }, { schedule: 'x'.repeat(501) }])('rejects malformed course context %j', patch => {
    const courses = [{ ...course, ...patch }];
    expect(decodeTronClassCourseIndex({ ...index, courses })).toBeNull();
    expect(() => parseTronClassResult('sync', { revision: index.revision, fetchedAt: index.fetchedAt,
      courses, homework: [], announcements: [], materials: [], errors: [], partial: false }, {})).toThrow();
  });
});
