import { afterEach, expect, it } from 'vitest';
import {
  claimEcampusCourseTimes, ecampusCourseTimesStorageKey, readEcampusCourseTimes, stashEcampusCourseTimes,
} from './ecampusCourseTimes';

const NOW = Date.parse('2026-12-14T12:00:00Z'); // 115 學年第 1 學期
const A = 'pa_11111111-1111-4111-8111-111111111111';
const B = 'pa_22222222-2222-4222-8222-222222222222';
const TIMES = { academicYear: 115, semester: 1, courses: [
  { name: '資料庫系統', code: '1234', slots: [{ dayOfWeek: 5, startTime: '10:10', endTime: '12:00', location: '主顧樓306' }] },
] };

afterEach(() => { sessionStorage.clear(); localStorage.clear(); });

it('keeps the times in this tab until the account that read them claims them once', () => {
  stashEcampusCourseTimes(TIMES, A, NOW);
  expect(localStorage.length).toBe(0);
  claimEcampusCourseTimes(`platform:${A}`, NOW + 1000);
  expect(readEcampusCourseTimes(`platform:${A}`, new Date(NOW))).toEqual(TIMES.courses);
  // Claimed once: another account signing in later in this tab gets nothing.
  claimEcampusCourseTimes(`platform:${B}`, NOW + 2000);
  expect(readEcampusCourseTimes(`platform:${B}`, new Date(NOW))).toEqual([]);
  expect(sessionStorage.length).toBe(0);
});

it('throws the times away when another account is signed in first', () => {
  // A signed in here, then B took over (another tab, or another sign-in method here).
  stashEcampusCourseTimes(TIMES, A, NOW);
  claimEcampusCourseTimes(`platform:${B}`, NOW + 1000);
  expect(localStorage.length).toBe(0);
  expect(sessionStorage.length).toBe(0);
  // Discarded, not kept for later: A coming back gets nothing either.
  claimEcampusCourseTimes(`platform:${A}`, NOW + 2000);
  expect(localStorage.length).toBe(0);
});

it('stores nothing without an account the server confirmed', () => {
  for (const account of [undefined, '', 'pa_1', '411012345', `platform:${A}`]) {
    stashEcampusCourseTimes(TIMES, account, NOW);
    expect(sessionStorage.length).toBe(0);
  }
  // A new sign-in without times clears what an earlier one left.
  stashEcampusCourseTimes(TIMES, A, NOW);
  stashEcampusCourseTimes(undefined, A, NOW + 1000);
  expect(sessionStorage.length).toBe(0);
});

it('does not store malformed, stale or guest times', () => {
  stashEcampusCourseTimes({ ...TIMES, courses: [{ name: 'x', slots: [] }] }, A, NOW);
  claimEcampusCourseTimes(`platform:${A}`, NOW);
  expect(localStorage.getItem(ecampusCourseTimesStorageKey(`platform:${A}`))).toBeNull();

  stashEcampusCourseTimes(TIMES, A, NOW);
  claimEcampusCourseTimes(`platform:${A}`, NOW + 11 * 60_000);
  expect(localStorage.getItem(ecampusCourseTimesStorageKey(`platform:${A}`))).toBeNull();

  stashEcampusCourseTimes(TIMES, A, NOW);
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
