'use client';

import { doc, getDocFromServer, runTransaction, serverTimestamp } from 'firebase/firestore';
import {
  announcementTopicsDocId,
  readAnnouncementTopics,
} from '@campus/shared/src/announcementWatch';
import {
  buildLectureAvailability,
  lectureWatchSchoolId,
  readLectureWatch as readStoredLectureWatch,
  type LectureWatchWindow,
} from '@campus/shared/src/lectureWatch';
import { manualClassRecords } from '@campus/shared/src/timetable/classExceptions';
import { withScopedClassExceptions } from '@campus/shared/src/timetable/scopedClassExceptions';
import { getAuth, getDb } from './firebase';
import { readPersonalImports } from './personalImports';
import { readPersonalTimetableOnDevice } from './timetable/store';

export type LectureScope = { uid: string; schoolId: string };
type Availability = ReturnType<typeof buildLectureAvailability>;
export type SavedLectureWatch = LectureWatchWindow & {
  sourceId: string;
  availability: Availability;
};
export const LECTURE_WATCH_CHANGE = 'campus-lecture-watch-change';

const settingsChanged = '設定已在其他分頁或裝置變更，請重新讀取後再確認。';
function owned(scope: LectureScope, active: () => boolean) {
  if (!active() || getAuth()?.currentUser?.uid !== scope.uid)
    throw new Error('帳號或校園已切換，請重新開啟設定。');
}

function sourceKey(scope: LectureScope) {
  return 'campus.lecture-watch.source.v1:' + JSON.stringify([scope.uid, scope.schoolId]);
}
export function lectureSourceId(scope: LectureScope, create = false): string | null {
  const key = sourceKey(scope);
  let existing: string | null;
  try {
    existing = localStorage.getItem(key);
  } catch {
    if (!create) return null;
    throw new Error('這個瀏覽器無法保存裝置設定。');
  }
  if (existing && /^[a-zA-Z0-9_-]{12,100}$/.test(existing)) return existing;
  if (!create) return null;
  const source = crypto.randomUUID();
  localStorage.setItem(key, source);
  return source;
}
function refs(scope: LectureScope) {
  const school = lectureWatchSchoolId(scope.schoolId);
  const topics = announcementTopicsDocId(scope.schoolId);
  if (!school || !topics) throw new Error('請先選擇校園。');
  const db = getDb();
  return {
    db,
    school,
    rule: doc(db, 'users', scope.uid, 'lectureWatches', school),
    topics: doc(db, 'users', scope.uid, 'settings', topics),
  };
}

function decode(
  data: Record<string, unknown> | undefined,
  school: string,
): SavedLectureWatch | null {
  if (data === undefined) return null;
  const watch = readStoredLectureWatch(data, school);
  if (!watch) throw new Error('暫時讀不到這筆講座提醒。');
  return watch;
}
function sameSetting(a: SavedLectureWatch | null, b: SavedLectureWatch | null) {
  if (!a || !b) return a === b;
  return (
    a.sourceId === b.sourceId &&
    a.weekday === b.weekday &&
    a.startMinute === b.startMinute &&
    a.endMinute === b.endMinute
  );
}
function availabilityEquals(a: Availability, b: Availability) {
  const dates = Object.keys(a.days);
  return (
    a.fromDate === b.fromDate &&
    a.throughDate === b.throughDate &&
    dates.length === Object.keys(b.days).length &&
    dates.every((date) => JSON.stringify(a.days[date]) === JSON.stringify(b.days[date]))
  );
}

export function readDeviceLectureAvailability(
  scope: LectureScope,
  window: LectureWatchWindow,
  now = new Date(),
) {
  const owner = 'school:' + scope.uid;
  const imported = readPersonalImports({ owner, schoolId: scope.schoolId });
  const { timetable, found } = readPersonalTimetableOnDevice(scope.schoolId, owner);
  const records = withScopedClassExceptions(
    [...imported, ...(found ? manualClassRecords(timetable) : [])],
    timetable.classExceptions,
    scope.schoolId,
  );
  return buildLectureAvailability(records, scope.schoolId, window, now);
}
export async function readLectureWatch(scope: LectureScope, active: () => boolean) {
  owned(scope, active);
  const { school, rule, topics } = refs(scope);
  const [snap, interests] = await Promise.all([getDocFromServer(rule), getDocFromServer(topics)]);
  owned(scope, active);
  if (snap.metadata.hasPendingWrites || interests.metadata.hasPendingWrites)
    throw new Error('伺服器尚未確認設定，請重新讀取。');
  return {
    watch: decode(snap.data(), school),
    topics: readAnnouncementTopics(interests.data()?.topics),
  };
}

export async function changeLectureWatch(
  scope: LectureScope,
  previous: SavedLectureWatch | null,
  window: LectureWatchWindow | null,
  active: () => boolean,
) {
  owned(scope, active);
  const { db, school, rule, topics } = refs(scope);
  // Two first-time tabs must choose one installation identity for this exact local ledger.
  const createSource = () => {
    owned(scope, active);
    return lectureSourceId(scope, true);
  };
  const sourceId = window
    ? navigator.locks
      ? await navigator.locks.request(sourceKey(scope), createSource)
      : createSource()
    : null;
  const next = await runTransaction(db, async (tx) => {
    const snap = await tx.get(rule);
    owned(scope, active);
    if (!sameSetting(decode(snap.data(), school), previous)) throw new Error(settingsChanged);
    if (!window || !sourceId) {
      tx.delete(rule);
      return null;
    }
    const interests = await tx.get(topics);
    owned(scope, active);
    if (!readAnnouncementTopics(interests.data()?.topics).length)
      throw new Error('請先新增想關注的公告關鍵字。');
    const availability = readDeviceLectureAvailability(scope, window);
    const saved = { ...window, sourceId, availability };
    tx.set(rule, {
      ...saved,
      version: 1,
      schoolId: school,
      enabled: true,
      updatedAt: serverTimestamp(),
    });
    return saved;
  });
  const result = await readLectureWatch(scope, active);
  if (!sameSetting(next, result.watch) || (next && lectureSourceId(scope) !== next.sourceId))
    throw new Error(settingsChanged);
  globalThis.window.dispatchEvent(new Event(LECTURE_WATCH_CHANGE));
  return result;
}

/** Refresh only the source browser's existing rule. An old or disabled rule is never recreated. */
export async function refreshLectureWatch(scope: LectureScope, active: () => boolean) {
  owned(scope, active);
  const source = lectureSourceId(scope);
  if (!source) return;
  const { db, school, rule } = refs(scope);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(rule);
    owned(scope, active);
    const watch = decode(snap.data(), school);
    if (!watch || watch.sourceId !== source || lectureSourceId(scope) !== source) return;
    const now = new Date();
    let availability: Availability;
    try {
      availability = readDeviceLectureAvailability(scope, watch, now);
    } catch {
      availability = { ...buildLectureAvailability([], scope.schoolId, watch, now), days: {} };
    }
    if (!availabilityEquals(availability, watch.availability))
      tx.update(rule, { availability, updatedAt: serverTimestamp() });
  });
}
