import { describe, expect, it } from 'vitest';
import { readCourseCredit } from '@campus/shared/src/courseCredits';
import {
  classifyTronClassCourse,
  isTronClassCurrentCourse,
  isTronClassNonCourseSpace,
} from '@campus/shared/src/tronClassCourseClassification';
import {
  PU_TRONCLASS_CURRENT_COURSES,
  PU_TRONCLASS_NON_COURSE_SPACES,
  PU_TRONCLASS_ONGOING_MY_COURSES,
} from '@campus/shared/src/tronClassCourseClassification.fixture';

const now = new Date('2026-12-14T04:00:00Z');

describe('classifyTronClassCourse', () => {
  it('keeps current-semester courses with a semester object, credit string and academic year', () => {
    expect(PU_TRONCLASS_CURRENT_COURSES.map((row) => classifyTronClassCourse(row, now))).toEqual(
      Array(9).fill('current-course'),
    );
    expect(PU_TRONCLASS_CURRENT_COURSES.every((row) => isTronClassCurrentCourse(row, now))).toBe(
      true,
    );
    expect(PU_TRONCLASS_CURRENT_COURSES.map((row) => readCourseCredit(row.credit))).toEqual([
      2, 3, 3, 3, 3, 1, 2, 2, 2,
    ]);
  });

  it('drops semester-null spaces even when the name mentions the current term', () => {
    expect(PU_TRONCLASS_NON_COURSE_SPACES.map((row) => classifyTronClassCourse(row, now))).toEqual(
      Array(9).fill('space'),
    );
    expect(PU_TRONCLASS_NON_COURSE_SPACES.every((row) => isTronClassNonCourseSpace(row, now))).toBe(
      true,
    );
    expect(
      PU_TRONCLASS_ONGOING_MY_COURSES.filter((row) => isTronClassCurrentCourse(row, now)),
    ).toHaveLength(9);
  });

  it('does not treat a previous-semester course as current', () => {
    expect(
      classifyTronClassCourse(
        {
          name: '舊課',
          semester: { id: 1, name: '1142', code: '114-2' },
          credit: '3.0',
          academic_year: { code: 114, id: 16 },
        },
        now,
      ),
    ).toBe('other-semester');
  });

  it('classifies a saved snapshot row from flattened semester text and numeric credit', () => {
    expect(
      classifyTronClassCourse(
        {
          name: '資料庫系統實作',
          semester: '1151',
          credit: 3,
          code: 'DB101',
        },
        now,
      ),
    ).toBe('current-course');
    expect(
      classifyTronClassCourse(
        {
          name: '115(1) 學生學習社群',
          semester: null,
        },
        now,
      ),
    ).toBe('space');
  });

  it('keeps a listed directory row that has a semester name but no official code or credit', () => {
    expect(
      classifyTronClassCourse(
        {
          id: 101,
          name: '資料庫管理',
          semester: { name: '115-1' },
        },
        now,
      ),
    ).toBe('listed');
    expect(
      isTronClassNonCourseSpace(
        {
          id: 101,
          name: '資料庫管理',
          semester: { name: '115-1' },
        },
        now,
      ),
    ).toBe(false);
  });
});
