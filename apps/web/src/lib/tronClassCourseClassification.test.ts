import { describe, expect, it } from 'vitest';
import { readCourseCredit } from '@campus/shared/src/courseCredits';
import {
  classifyTronClassCourse,
  tronClassCourseScopeInputFromUnknown,
} from '@campus/shared/src/tronClassCourseScope';
import {
  PU_TRONCLASS_CURRENT_COURSES,
  PU_TRONCLASS_NON_COURSE_SPACES,
  PU_TRONCLASS_ONGOING_MY_COURSES,
} from '@campus/shared/src/tronClassCourseClassification.fixture';

const now = new Date('2026-12-14T04:00:00Z');

function classify(row: unknown) {
  return classifyTronClassCourse(tronClassCourseScopeInputFromUnknown(row), now);
}

function isCurrentEnrolled(row: unknown) {
  const input = tronClassCourseScopeInputFromUnknown(row);
  return classifyTronClassCourse(input, now) === 'current' && readCourseCredit(input.credit) !== null;
}

describe('classifyTronClassCourse via shared tronClassCourseScope', () => {
  it('keeps current-semester courses with a semester object, credit string and academic year', () => {
    expect(PU_TRONCLASS_CURRENT_COURSES.map((row) => classify(row))).toEqual(Array(9).fill('current'));
    expect(PU_TRONCLASS_CURRENT_COURSES.every((row) => isCurrentEnrolled(row))).toBe(true);
    expect(PU_TRONCLASS_CURRENT_COURSES.map((row) => readCourseCredit(row.credit))).toEqual([
      2, 3, 3, 3, 3, 1, 2, 2, 2,
    ]);
  });

  it('drops semester-null spaces even when the name mentions the current term', () => {
    expect(PU_TRONCLASS_NON_COURSE_SPACES.map((row) => classify(row))).toEqual(Array(9).fill('non_course'));
    expect(PU_TRONCLASS_ONGOING_MY_COURSES.filter((row) => isCurrentEnrolled(row))).toHaveLength(9);
  });

  it('does not treat a previous-semester course as current', () => {
    expect(
      classify({
        name: '舊課',
        semester: { id: 1, name: '1142', code: '114-2' },
        credit: '3.0',
        academic_year: { code: 114, id: 16 },
      }),
    ).toBe('past');
  });

  it('classifies a saved snapshot row from flattened semester text and numeric credit', () => {
    expect(
      classify({
        name: '資料庫系統實作',
        semester: '1151',
        credit: 3,
        code: 'DB101',
      }),
    ).toBe('current');
    expect(
      classify({
        name: '115(1) 學生學習社群',
        semester: null,
      }),
    ).toBe('non_course');
  });

  it('still classifies a listed directory row that has a semester name but no official code or credit', () => {
    const listed = {
      id: 101,
      name: '資料庫管理',
      semester: { name: '115-1' },
    };
    expect(classify(listed)).toBe('current');
    expect(isCurrentEnrolled(listed)).toBe(false);
  });
});
