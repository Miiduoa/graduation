import { describe, expect, it } from 'vitest';
import type { TronClassCourseSummary } from '@campus/shared/src/tronClassCourseIndex';
import {
  compareTronClassHomework,
  tronClassCourseDirectoryAccessName,
  tronClassCourseLabel,
  tronClassCourseMeta,
  tronClassCourseStatusLabel,
  tronClassHomeworkState,
} from '@campus/shared/src/tronClassWorkspacePresentation';

const now = Date.parse('2026-12-02T04:00:00.000Z');
const past = '2026-12-01T04:00:00.000Z';
const future = '2026-12-03T04:00:00.000Z';

function homework(overrides: Partial<{ courseId: number; id: number; submitted: boolean | null; deadline: string | null }> = {}) {
  return { courseId: 10, id: 1, submitted: false, deadline: future, ...overrides };
}

function course(overrides: Partial<TronClassCourseSummary> = {}): TronClassCourseSummary {
  return { id: 101, name: '資料庫管理', semester: '115-1', code: 'CS01',
    teachers: ['林老師'], status: 'ongoing', href: 'https://tronclass.pu.edu.tw/course/101/content', ...overrides };
}

describe('TronClass homework presentation', () => {
  it('keeps unconfirmed submission status unknown even when the deadline has passed', () => {
    expect(tronClassHomeworkState(homework({ submitted: null, deadline: past }), now)).toBe('unknown');
    expect(tronClassHomeworkState(homework({ submitted: null, deadline: future }), now)).toBe('unknown');
    expect(tronClassHomeworkState(homework({ submitted: false, deadline: past }), now)).toBe('overdue');
  });

  it('keeps confirmed submissions submitted regardless of the deadline', () => {
    for (const deadline of [past, future, null, 'invalid']) {
      expect(tronClassHomeworkState(homework({ submitted: true, deadline }), now)).toBe('submitted');
    }
  });

  it('changes only confirmed unsubmitted work at the exact deadline boundary', () => {
    const item = homework({ deadline: '2026-12-02T12:00:00+08:00' });
    expect(tronClassHomeworkState(item, now - 1)).toBe('pending');
    expect(tronClassHomeworkState(item, now)).toBe('overdue');
    expect(tronClassHomeworkState(item, now + 1)).toBe('overdue');
  });

  it.each([null, '', 'not-a-date'])('does not invent a past deadline for %s', (deadline) => {
    expect(tronClassHomeworkState(homework({ deadline }), now)).toBe('pending');
    expect(tronClassHomeworkState(homework({ submitted: null, deadline }), now)).toBe('unknown');
  });

  it('places current and unconfirmed work before past deadlines and completed work', () => {
    const overdue = homework({ id: 3, deadline: past });
    const submitted = homework({ id: 4, submitted: true, deadline: past });
    const pending = homework({ id: 2 });
    const unknown = homework({ id: 1, submitted: null, deadline: past });
    const input = [submitted, overdue, pending, unknown];
    expect([...input].sort((a, b) => compareTronClassHomework(a, b, now))).toEqual([
      pending, unknown, overdue, submitted,
    ]);
    expect(input).toEqual([submitted, overdue, pending, unknown]);
  });

  it('does not bury tomorrow’s confirmed unsubmitted work beneath older unknown statuses', () => {
    const pendingTomorrow = homework({ courseId: 90, id: 50, deadline: future });
    const oldUnknown = homework({ courseId: 10, id: 1, submitted: null, deadline: past });
    expect(compareTronClassHomework(pendingTomorrow, oldUnknown, now)).toBeLessThan(0);
    expect([oldUnknown, pendingTomorrow].sort((a, b) => compareTronClassHomework(a, b, now)))
      .toEqual([pendingTomorrow, oldUnknown]);
    expect(tronClassHomeworkState(oldUnknown, now)).toBe('unknown');
  });

  it('sorts valid dates first within a state group and resolves missing dates without NaN', () => {
    const invalid = homework({ id: 3, deadline: 'invalid' });
    const missing = homework({ id: 2, deadline: null });
    const later = homework({ id: 4, deadline: '2026-12-04T04:00:00Z' });
    const earlier = homework({ id: 1 });
    expect([invalid, missing, later, earlier].sort((a, b) => compareTronClassHomework(a, b, now)))
      .toEqual([earlier, later, missing, invalid]);
    expect(compareTronClassHomework(missing, invalid, now)).toBeLessThan(0);
    expect(compareTronClassHomework(missing, missing, now)).toBe(0);
  });

  it('preserves assignments with equal IDs in different courses and orders ties deterministically', () => {
    const first = homework({ courseId: 10, id: 8 });
    const second = homework({ courseId: 11, id: 8 });
    const third = homework({ courseId: 11, id: 9 });
    expect([third, second, first].sort((a, b) => compareTronClassHomework(a, b, now)))
      .toEqual([first, second, third]);
    expect(compareTronClassHomework(second, first, now)).toBeGreaterThan(0);
  });
});

describe('TronClass course presentation', () => {
  it('distinguishes same-named courses by their source semester and course code', () => {
    const current = course();
    const earlier = course({ id: 102, semester: '114-2' });
    const otherClass = course({ id: 103, code: 'CS02' });
    expect(tronClassCourseLabel(current)).toBe('資料庫管理 · 115-1 · CS01');
    expect(new Set([current, earlier, otherClass].map(tronClassCourseLabel)).size).toBe(3);
  });

  it('uses course identity when metadata is missing without inventing a semester', () => {
    expect(tronClassCourseLabel(course({ semester: null, code: '' }))).toBe('資料庫管理 · 課程 101');
    expect(tronClassCourseLabel(course({ id: 102, semester: null, code: ' ' })))
      .toBe('資料庫管理 · 課程 102');
  });

  it('preserves the reported semester wording and removes blank or repeated teacher names', () => {
    expect(tronClassCourseMeta(course({ semester: ' 2026 Fall ', code: ' CS01 ',
      teachers: [' 林老師 ', '', '林老師', '陳老師', '  '] })))
      .toBe('2026 Fall · CS01 · 林老師、陳老師');
    expect(tronClassCourseMeta(course({ semester: null, code: ' ', teachers: [] }))).toBe('');
  });

  it.each([
    ['ongoing', '進行中'], ['upcoming', '即將開始'], ['completed', '已結束'], ['archived', '已封存'],
    ['', null], ['unknown', null], ['active', null], ['ONGOING', null],
  ])('labels only a recognised course lifecycle value: %s', (status, expected) => {
    expect(tronClassCourseStatusLabel(status!)).toBe(expected);
  });

  it('puts teacher, role and status in the directory action name without repeating the course title', () => {
    expect(tronClassCourseDirectoryAccessName(course())).toBe(
      '開啟 資料庫管理 · 115-1 · CS01 · 林老師 · 課程身分待確認 · 進行中',
    );
    expect(tronClassCourseDirectoryAccessName(course({
      teachers: [' 林老師 ', '', '林老師', '陳老師'],
      courseRole: 'student',
      status: 'archived',
    }))).toBe('開啟 資料庫管理 · 115-1 · CS01 · 林老師、陳老師 · 修課學生 · 已封存');
    expect(tronClassCourseDirectoryAccessName(course({ teachers: [], status: 'mystery' })))
      .toBe('開啟 資料庫管理 · 115-1 · CS01 · 課程身分待確認');
  });
});
