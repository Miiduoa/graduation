import { describe, expect, it } from 'vitest';
import {
  classifyTronClassCourse,
  tronClassCourseScopeInputFromUnknown,
  tronClassCourseScopeSignals,
} from '@campus/shared/src/tronClassCourseScope';

const DEC_2026 = new Date('2026-12-15T04:00:00Z'); // 115-1 in Taipei
const AUG_1 = new Date('2026-07-31T16:00:00Z'); // 115-1 starts
const JUL_31 = new Date('2026-07-31T15:59:00Z'); // still 114-2
const FEB_1 = new Date('2027-01-31T16:00:00Z'); // 115-2 starts
const JAN_31 = new Date('2027-01-31T15:59:00Z'); // still 115-1

const enrolled1151 = {
  academicYear: '115',
  credit: '3.0',
  semester: '1151',
  semesterCode: '115-1',
  startDate: '2026-09-14',
  endDate: '2027-01-03',
};

describe('classifyTronClassCourse', () => {
  it('treats current 115-1 enrolled courses as current', () => {
    expect(
      classifyTronClassCourse(
        {
          name: '統計學(一)',
          code: '1151234A1R000001',
          ...enrolled1151,
        },
        DEC_2026,
      ),
    ).toBe('current');
    expect(
      classifyTronClassCourse(
        {
          name: '專案實作(二)',
          code: '1155678B1R000002',
          academicYear: '115',
          credit: '2.0',
          semester: '1151',
          semesterCode: '115-1',
        },
        DEC_2026,
      ),
    ).toBe('current');
    expect(
      classifyTronClassCourse(
        {
          name: '藝術經典與美學素養',
          code: '1159999C1R000003',
          academicYear: 115,
          credit: '2.0',
          semester: '1151',
          semesterCode: '115-1',
        },
        DEC_2026,
      ),
    ).toBe('current');
  });

  it('normalises 1151 and 115-1 to the same term', () => {
    expect(
      classifyTronClassCourse(
        {
          name: '資料庫系統實作',
          code: 'CS01',
          academicYear: '115',
          credit: 3,
          semester: '1151',
        },
        DEC_2026,
      ),
    ).toBe('current');
    expect(
      classifyTronClassCourse(
        {
          name: '資料庫系統實作',
          code: 'CS01',
          academicYear: '115',
          credit: '3.0',
          semesterCode: '115-1',
        },
        DEC_2026,
      ),
    ).toBe('current');
  });

  it('skips 112 and 109 shared spaces when semester is null', () => {
    expect(
      classifyTronClassCourse(
        {
          name: '112-2 英文(二)重要通知',
          code: '',
          startDate: '2023-02-01',
        },
        DEC_2026,
      ),
    ).toBe('non_course');
    expect(
      classifyTronClassCourse(
        {
          name: '112學年度教學影片',
          code: '',
          startDate: '2023-08-01',
        },
        DEC_2026,
      ),
    ).toBe('non_course');
    expect(
      classifyTronClassCourse(
        {
          name: 'ICDL 教學影片',
          code: '',
        },
        DEC_2026,
      ),
    ).toBe('non_course');
    expect(
      classifyTronClassCourse(
        {
          name: '大一英文分級測驗',
          code: '',
        },
        DEC_2026,
      ),
    ).toBe('non_course');
    expect(
      classifyTronClassCourse(
        {
          name: '109(1)營養代謝',
          code: '',
          startDate: '2020-09-01',
        },
        DEC_2026,
      ),
    ).toBe('non_course');
    expect(
      classifyTronClassCourse(
        {
          name: '109 教師研習',
          code: '',
        },
        DEC_2026,
      ),
    ).toBe('non_course');
  });

  it('skips current-term spaces that have no semester object or credit', () => {
    expect(
      classifyTronClassCourse(
        {
          name: '115(1) 學生學習社群',
          code: '',
          startDate: '2026-08-20',
        },
        DEC_2026,
      ),
    ).toBe('non_course');
    expect(
      classifyTronClassCourse(
        {
          name: '115-1 旅遊英語與文化 文化認知前後測',
          code: '',
          startDate: '2026-08-31',
        },
        DEC_2026,
      ),
    ).toBe('non_course');
  });

  it('does not use course_type to drop an enrolled course', () => {
    expect(
      classifyTronClassCourse(
        {
          name: '統計學(一)',
          code: 'CS01',
          courseType: 2,
          ...enrolled1151,
        },
        DEC_2026,
      ),
    ).toBe('current');
    expect(
      classifyTronClassCourse(
        {
          name: '教學影片空間',
          code: '',
          courseType: 1,
        },
        DEC_2026,
      ),
    ).toBe('non_course');
  });

  it('does not treat missing semester and dates as a current course', () => {
    const signals = tronClassCourseScopeSignals(
      {
        name: '統計學(一)',
        code: 'CS01',
      },
      DEC_2026,
    );
    expect(signals.scope).toBe('non_course');
    expect(signals.missingTerm).toBe(true);
  });

  it('keeps other-semester enrolled courses as past', () => {
    expect(
      classifyTronClassCourse(
        {
          name: '舊課',
          code: 'CS01',
          academicYear: '114',
          credit: '3.0',
          semesterCode: '114-2',
          startDate: '2026-02-01',
          endDate: '2026-06-15',
        },
        DEC_2026,
      ),
    ).toBe('past');
  });

  it('counts a future enrolled term as current so the overview is not empty before school starts', () => {
    expect(
      classifyTronClassCourse(
        {
          name: '下學期課程',
          code: 'CS01',
          academicYear: '115',
          credit: '2.0',
          semesterCode: '115-2',
          status: 'upcoming',
          startDate: '2027-02-20',
        },
        DEC_2026,
      ),
    ).toBe('current');
  });

  it('treats summer 115-3 as current when it is not a parseable older 1/2 term', () => {
    expect(
      classifyTronClassCourse(
        {
          name: '暑期實習',
          code: 'SU01',
          academicYear: '115',
          credit: '1.0',
          semester: '1153',
          semesterCode: '115-3',
        },
        DEC_2026,
      ),
    ).toBe('current');
  });

  it('treats year-long courses without a 1/2 semester as current', () => {
    expect(
      classifyTronClassCourse(
        {
          name: '專題(全學年)',
          code: 'YR01',
          academicYear: '115',
          credit: '2.0',
          semester: '115學年度',
        },
        DEC_2026,
      ),
    ).toBe('current');
  });

  it('treats semester-null enrolled rows as current when credit or academic_year is present', () => {
    expect(
      classifyTronClassCourse(
        {
          name: '微積分',
          code: 'MA01',
          credit: '3.0',
        },
        DEC_2026,
      ),
    ).toBe('current');
    expect(
      classifyTronClassCourse(
        {
          name: '微積分',
          code: 'MA01',
          academicYear: '115',
        },
        DEC_2026,
      ),
    ).toBe('current');
  });

  it('treats a non-PU semester format as current instead of skipping it', () => {
    expect(
      classifyTronClassCourse(
        {
          name: '資料結構',
          code: 'CS101',
          academicYear: '2025',
          credit: '3.0',
          semester: '2025-Fall',
          semesterCode: '2025-Fall',
        },
        DEC_2026,
      ),
    ).toBe('current');
  });

  it('flips the current term on 1 Aug and 1 Feb in Taipei', () => {
    const course1151 = {
      name: '上學期',
      code: 'CS01',
      academicYear: '115',
      credit: '2.0',
      semesterCode: '115-1',
    };
    const course1142 = {
      name: '上個學期',
      code: 'CS01',
      academicYear: '114',
      credit: '2.0',
      semesterCode: '114-2',
    };
    const course1152 = {
      name: '下學期',
      code: 'CS01',
      academicYear: '115',
      credit: '2.0',
      semesterCode: '115-2',
    };
    expect(classifyTronClassCourse(course1142, JUL_31)).toBe('current');
    expect(classifyTronClassCourse(course1151, JUL_31)).toBe('current');
    expect(classifyTronClassCourse(course1142, AUG_1)).toBe('past');
    expect(classifyTronClassCourse(course1151, AUG_1)).toBe('current');
    expect(classifyTronClassCourse(course1152, JAN_31)).toBe('current');
    expect(classifyTronClassCourse(course1152, FEB_1)).toBe('current');
    expect(classifyTronClassCourse(course1151, FEB_1)).toBe('past');
  });
});

describe('tronClassCourseScopeInputFromUnknown', () => {
  it('maps nested school semester and academic_year objects onto the shared input', () => {
    expect(
      classifyTronClassCourse(
        tronClassCourseScopeInputFromUnknown({
          name: '資料庫系統實作',
          semester: { id: 68, name: '1151', code: '115-1' },
          credit: '3.0',
          academic_year: { code: 115, id: 17 },
        }),
        DEC_2026,
      ),
    ).toBe('current');
    expect(
      classifyTronClassCourse(
        tronClassCourseScopeInputFromUnknown({
          name: '舊課',
          semester: { id: 1, name: '1142', code: '114-2' },
          credit: '3.0',
          academic_year: { code: 114, id: 16 },
        }),
        DEC_2026,
      ),
    ).toBe('past');
    expect(
      classifyTronClassCourse(
        tronClassCourseScopeInputFromUnknown({
          name: '115(1) 學生學習社群',
          semester: null,
          academic_year: null,
        }),
        DEC_2026,
      ),
    ).toBe('non_course');
  });
});
