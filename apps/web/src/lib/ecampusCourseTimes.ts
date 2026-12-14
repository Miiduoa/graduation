'use client';

import { useEffect, useState } from 'react';
import { currentSemesterStartUtc, rocSchoolYear } from '@campus/shared/src/campusAnnouncementQuality';
import type { TimetableCourse } from '@campus/shared/src/courseScheduleMatch';
import { parseEcampusCourseTimes, type EcampusCourseTimes } from '@campus/shared/src/ecampusCourseTimes';

/**
 * 登入時讀到的 E校園上課時間，只存在這個瀏覽器。
 * 登入頁還沒有帳號的工作階段，所以先放在這個分頁，連同伺服器確認讀到它的平台帳號；
 * 等帳號載入後，只有目前登入的正是那個帳號才收下，否則直接作廢。
 */
const PENDING_KEY = 'campus.ecampus-course-times.pending.v1';
const PENDING_TTL_MS = 10 * 60_000;
const PLATFORM_ACCOUNT = /^pa_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const ECAMPUS_COURSE_TIMES_CHANGE = 'campus-ecampus-course-times-change';

export function ecampusCourseTimesStorageKey(owner: string): string {
  return `campus.ecampus-course-times.v1:${encodeURIComponent(owner)}`;
}

/** 登入成功後呼叫；不合格的資料或沒有伺服器確認的帳號，直接不存。 */
export function stashEcampusCourseTimes(value: unknown, account: unknown, now = Date.now()): void {
  const courseTimes = parseEcampusCourseTimes(value);
  try {
    if (!courseTimes || typeof account !== 'string' || !PLATFORM_ACCOUNT.test(account)) {
      sessionStorage.removeItem(PENDING_KEY);
      return;
    }
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ savedAt: now, owner: `platform:${account}`, courseTimes }));
  } catch { /* 存不了就沒有時間，不影響登入 */ }
}

/** 把這個分頁剛登入時讀到的上課時間交給讀到它的平台帳號；只交一次，帳號不同就作廢。 */
export function claimEcampusCourseTimes(owner: string, now = Date.now()): void {
  if (!owner.startsWith('platform:')) return;
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    if (raw === null) return;
    sessionStorage.removeItem(PENDING_KEY);
    const pending = JSON.parse(raw) as { savedAt?: unknown; owner?: unknown; courseTimes?: unknown };
    const courseTimes = parseEcampusCourseTimes(pending?.courseTimes);
    if (!courseTimes || pending.owner !== owner || typeof pending.savedAt !== 'number' ||
        now - pending.savedAt > PENDING_TTL_MS || now < pending.savedAt) return;
    localStorage.setItem(ecampusCourseTimesStorageKey(owner), JSON.stringify(courseTimes));
    window.dispatchEvent(new Event(ECAMPUS_COURSE_TIMES_CHANGE));
  } catch { /* 讀不到就當沒有 */ }
}

/** 這個帳號在本學期的 E校園上課時間；別的學期的不用，避免把舊時段套到新學期的課。 */
export function readEcampusCourseTimes(owner: string, now = new Date()): TimetableCourse[] {
  try {
    const stored: EcampusCourseTimes | null = parseEcampusCourseTimes(
      JSON.parse(localStorage.getItem(ecampusCourseTimesStorageKey(owner)) ?? 'null'),
    );
    const semester = currentSemesterStartUtc(now).getUTCMonth() === 7 ? 1 : 2;
    return stored && stored.academicYear === rocSchoolYear(now) && stored.semester === semester
      ? stored.courses : [];
  } catch {
    return [];
  }
}

export function useEcampusCourseTimes(owner: string, enabled: boolean): readonly TimetableCourse[] {
  const [state, setState] = useState<{ owner: string; courses: TimetableCourse[] } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    claimEcampusCourseTimes(owner);
    const refresh = () => setState({ owner, courses: readEcampusCourseTimes(owner) });
    refresh();
    window.addEventListener('storage', refresh);
    window.addEventListener(ECAMPUS_COURSE_TIMES_CHANGE, refresh);
    return () => {
      window.removeEventListener('storage', refresh);
      window.removeEventListener(ECAMPUS_COURSE_TIMES_CHANGE, refresh);
    };
  }, [owner, enabled]);
  return enabled && state?.owner === owner ? state.courses : EMPTY;
}

const EMPTY: readonly TimetableCourse[] = [];
