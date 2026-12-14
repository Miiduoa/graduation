import { afterEach, expect, it } from 'vitest';
import {
  claimEcampusCourseTimes, ecampusCourseTimesStorageKey, readEcampusCourseTimes, stashEcampusCourseTimes,
} from './ecampusCourseTimes';

const NOW = Date.parse('2026-12-14T12:00:00Z'); // 115 學年第 1 學期
const TIMES = { academicYear: 115, semester: 1, courses: [
  { name: '資料庫系統', code: '1234', slots: [{ dayOfWeek: 5, startTime: '10:10', endTime: '12:00', location: '主顧樓306' }] },
] };

afterEach(() => { sessionStorage.clear(); localStorage.clear(); });

it('keeps the times in this tab until the signed-in account claims them once', () => {
  stashEcampusCourseTimes(TIMES, NOW);
  expect(localStorage.length).toBe(0);
  claimEcampusCourseTimes('platform:pa_1', NOW + 1000);
  expect(readEcampusCourseTimes('platform:pa_1', new Date(NOW))).toEqual(TIMES.courses);
  // Claimed once: another account signing in later in this tab gets nothing.
  claimEcampusCourseTimes('platform:pa_2', NOW + 2000);
  expect(readEcampusCourseTimes('platform:pa_2', new Date(NOW))).toEqual([]);
  expect(sessionStorage.length).toBe(0);
});

it('does not store malformed, stale or guest times', () => {
  stashEcampusCourseTimes({ ...TIMES, courses: [{ name: 'x', slots: [] }] }, NOW);
  claimEcampusCourseTimes('platform:pa_1', NOW);
  expect(localStorage.getItem(ecampusCourseTimesStorageKey('platform:pa_1'))).toBeNull();

  stashEcampusCourseTimes(TIMES, NOW);
  claimEcampusCourseTimes('platform:pa_1', NOW + 11 * 60_000);
  expect(localStorage.getItem(ecampusCourseTimesStorageKey('platform:pa_1'))).toBeNull();

  stashEcampusCourseTimes(TIMES, NOW);
  claimEcampusCourseTimes('guest', NOW);
  expect(localStorage.length).toBe(0);
});

it('uses only the times of the current term', () => {
  localStorage.setItem(ecampusCourseTimesStorageKey('platform:pa_1'), JSON.stringify(TIMES));
  expect(readEcampusCourseTimes('platform:pa_1', new Date(NOW))).toHaveLength(1);
  // February 2027 is semester 2 of year 115: last term's times no longer apply.
  expect(readEcampusCourseTimes('platform:pa_1', new Date('2027-02-20T00:00:00Z'))).toEqual([]);
  expect(readEcampusCourseTimes('platform:pa_2', new Date(NOW))).toEqual([]);
});
