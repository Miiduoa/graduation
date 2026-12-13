'use client';

import {
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  query,
  where,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';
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
import { lectureRuleSchool, readAssignmentWatch } from '@campus/shared/src/assistantWatchRules';
import { manualClassRecords } from '@campus/shared/src/timetable/classExceptions';
import { withScopedClassExceptions } from '@campus/shared/src/timetable/scopedClassExceptions';
import { getAuth, getDb } from './firebase';
import { readPersonalImports } from './personalImports';
import { readPersonalTimetableOnDevice } from './timetable/store';

/** owner is the personal timetable owner; a TronClass sign-in keeps it on the nuni account. */
export type LectureScope = { uid: string; schoolId: string; owner?: string };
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
    lectures: collection(db, 'users', scope.uid, 'lectureWatches'),
    assignment: doc(db, 'users', scope.uid, 'assignmentWatches', school),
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
  const owner = scope.owner ?? 'school:' + scope.uid;
  const imported = readPersonalImports({ owner, schoolId: scope.schoolId });
  const { timetable, found } = readPersonalTimetableOnDevice(scope.schoolId, owner);
  const records = withScopedClassExceptions(
    [...imported, ...(found ? manualClassRecords(timetable) : [])],
    timetable.classExceptions,
    scope.schoolId,
  );
  return buildLectureAvailability(records, scope.schoolId, window, now);
}
export type LectureRuleEntry = { id: string; watch: SavedLectureWatch };
async function listLectures(scope: LectureScope, active: () => boolean) {
  owned(scope, active);
  const { school, lectures } = refs(scope);
  const snap = await getDocsFromServer(query(lectures, where('schoolId', '==', school)));
  owned(scope, active);
  if (snap.metadata.hasPendingWrites) throw new Error('伺服器尚未確認設定，請重新讀取。');
  const rules: LectureRuleEntry[] = [];
  let invalid = 0;
  for (const item of snap.docs) {
    const watch = readStoredLectureWatch(item.data(), school);
    if (lectureRuleSchool(item.id) === school && watch) rules.push({ id: item.id, watch });
    else invalid++;
  }
  rules.sort(
    (a, b) =>
      a.watch.weekday - b.watch.weekday ||
      a.watch.startMinute - b.watch.startMinute ||
      a.id.localeCompare(b.id),
  );
  return { rules, invalid };
}

export async function readLectureWatch(scope: LectureScope, active: () => boolean) {
  owned(scope, active);
  const { topics } = refs(scope);
  const [lectures, interests] = await Promise.all([
    listLectures(scope, active),
    getDocFromServer(topics),
  ]);
  owned(scope, active);
  if (interests.metadata.hasPendingWrites) throw new Error('伺服器尚未確認設定，請重新讀取。');
  return { ...lectures, topics: readAnnouncementTopics(interests.data()?.topics) };
}

export async function changeLectureWatch(
  scope: LectureScope,
  id: string,
  previous: SavedLectureWatch | null,
  window: LectureWatchWindow | null,
  active: () => boolean,
) {
  owned(scope, active);
  const { db, school, lectures, topics } = refs(scope);
  if (lectureRuleSchool(id) !== school) throw new Error(settingsChanged);
  const rule = doc(lectures, id);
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
  if (
    !sameSetting(next, result.rules.find((item) => item.id === id)?.watch ?? null) ||
    (next && lectureSourceId(scope) !== next.sourceId)
  )
    throw new Error(settingsChanged);
  globalThis.window.dispatchEvent(new Event(LECTURE_WATCH_CHANGE));
  return result;
}

/** Refresh only the source browser's existing rule. An old or disabled rule is never recreated. */
export async function refreshLectureWatch(scope: LectureScope, active: () => boolean) {
  owned(scope, active);
  const source = lectureSourceId(scope);
  if (!source) return;
  const { db, school, lectures } = refs(scope);
  const { rules } = await listLectures(scope, active);
  // Each refresh binds to one server ID and re-reads inside its own transaction.
  await Promise.all(
    rules
      .filter((entry) => entry.watch.sourceId === source)
      .map(({ id }) =>
        runTransaction(db, async (tx) => {
          const rule = doc(lectures, id);
          const snap = await tx.get(rule);
          owned(scope, active);
          const watch = decode(snap.data(), school);
          if (!watch || watch.sourceId !== source || lectureSourceId(scope) !== source) return;
          const now = new Date();
          let availability: Availability;
          try {
            availability = readDeviceLectureAvailability(scope, watch, now);
          } catch {
            availability = {
              ...buildLectureAvailability([], scope.schoolId, watch, now),
              days: {},
            };
          }
          if (!availabilityEquals(availability, watch.availability))
            tx.update(rule, { availability, updatedAt: serverTimestamp() });
        }),
      ),
  );
}

export async function readAssignmentRule(scope: LectureScope, active: () => boolean) {
  owned(scope, active);
  const { school, assignment } = refs(scope);
  const snap = await getDocFromServer(assignment);
  owned(scope, active);
  if (snap.metadata.hasPendingWrites) throw new Error('伺服器尚未確認設定，請重新讀取。');
  const data = snap.data();
  if (data !== undefined && !readAssignmentWatch(data, school))
    throw new Error('暫時讀不到作業提醒設定。');
  return data !== undefined;
}

export async function changeAssignmentRule(
  scope: LectureScope,
  enabled: boolean,
  active: () => boolean,
) {
  owned(scope, active);
  const { db, school, assignment } = refs(scope);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(assignment);
    owned(scope, active);
    const data = snap.data();
    if (data !== undefined && !readAssignmentWatch(data, school)) throw new Error(settingsChanged);
    if ((data !== undefined) === enabled) return;
    if (!enabled) tx.delete(assignment);
    else
      tx.set(assignment, {
        version: 1,
        schoolId: school,
        enabled: true,
        kind: 'unsubmitted-due-tomorrow',
        updatedAt: serverTimestamp(),
      });
  });
  if ((await readAssignmentRule(scope, active)) !== enabled) throw new Error(settingsChanged);
  globalThis.window.dispatchEvent(new Event(ASSIGNMENT_WATCH_CHANGE));
  return enabled;
}
export const ASSIGNMENT_WATCH_CHANGE = 'campus-assignment-watch-change';
