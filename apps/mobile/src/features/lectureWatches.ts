import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  doc,
  getDocFromServer,
  onSnapshot,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';
import {
  buildLectureAvailability,
  lectureWatchSchoolId,
  readLectureWatch,
  type LectureWatchWindow,
  type StoredLectureWatch,
} from '@campus/shared/src/lectureWatch';
import {
  announcementTopicsDocId,
  readAnnouncementTopics,
} from '@campus/shared/src/announcementWatch';
import { getAuthInstance, getDb, isFirebaseMockMode } from '../firebase';
import { subscribeTodayTimetableSources } from '../hooks/subscribeTodayTimetableSources';
import { mutatePersonalImportLedger, snapshotPersonalImports } from '../services/personalImports';
import {
  loadOfflinePersonalTimetable,
  scopedPersonalTimetableRecords,
} from '../services/personalTimetable';
import { privateFileNonce } from '../services/privateFileNonce';

export type LectureScope = { uid: string; schoolId: string; isCurrent: () => boolean };
export class LectureWatchError extends Error {}

function assertCurrent(scope: LectureScope) {
  if (
    !scope.isCurrent() ||
    isFirebaseMockMode() ||
    getAuthInstance().currentUser?.uid !== scope.uid
  )
    throw new LectureWatchError('學校帳號或校園已變更，請重新讀取。');
}
function watchRef(scope: LectureScope) {
  assertCurrent(scope);
  const school = lectureWatchSchoolId(scope.schoolId);
  if (!school || !scope.uid || scope.uid.includes('/'))
    throw new LectureWatchError('請先登入學校帳號並選擇校園。');
  return doc(getDb(), 'users', scope.uid, 'lectureWatches', school);
}
function interestsRef(scope: LectureScope) {
  return doc(getDb(), 'users', scope.uid, 'settings', announcementTopicsDocId(scope.schoolId)!);
}
function ownedImports(scope: LectureScope) {
  return { owner: 'firebase:' + scope.uid, schoolId: scope.schoolId };
}

const settingsListeners = new Set<(scope: LectureScope) => void>();
export function subscribeLectureWatchSettings(listener: (scope: LectureScope) => void) {
  settingsListeners.add(listener);
  return () => {
    settingsListeners.delete(listener);
  };
}
const creating = new Map<string, Promise<string>>();
export async function localLectureSource(
  scope: LectureScope,
  create = false,
): Promise<string | null> {
  assertCurrent(scope);
  const key =
    'nuni.lecture-watch.provider.v1:' +
    encodeURIComponent(scope.uid) +
    ':' +
    encodeURIComponent(scope.schoolId);
  const existing = await AsyncStorage.getItem(key);
  assertCurrent(scope);
  if (existing && /^[A-Za-z0-9_-]{1,128}$/.test(existing)) return existing;
  if (!create) return null;
  let pending = creating.get(key);
  if (!pending) {
    pending = (async () => {
      const stored = await AsyncStorage.getItem(key);
      assertCurrent(scope);
      if (stored && /^[A-Za-z0-9_-]{1,128}$/.test(stored)) return stored;
      const id = privateFileNonce();
      await AsyncStorage.setItem(key, id);
      if ((await AsyncStorage.getItem(key)) !== id)
        throw new LectureWatchError('無法確認這台手機的同步設定。');
      return id;
    })().finally(() => creating.delete(key));
    creating.set(key, pending);
  }
  const id = await pending;
  assertCurrent(scope);
  return id;
}

function ruleFromSnapshot(
  scope: LectureScope,
  snapshot: { exists: () => boolean; data: () => unknown },
) {
  assertCurrent(scope);
  if (!snapshot.exists()) return null;
  const rule = readLectureWatch(snapshot.data(), scope.schoolId);
  if (!rule) throw new LectureWatchError('目前無法核對已儲存的規則，請重新讀取。');
  return rule;
}
function sameRule(left: StoredLectureWatch | null, right: StoredLectureWatch | null) {
  if (!left || !right) return left === right;
  return (
    left.sourceId === right.sourceId &&
    left.weekday === right.weekday &&
    left.startMinute === right.startMinute &&
    left.endMinute === right.endMinute
  );
}
export function observeLectureWatch(
  scope: LectureScope,
  receive: (rule: StoredLectureWatch | null) => void,
  failed: () => void,
  interests: (topics: string[] | null) => void,
) {
  const ref = watchRef(scope);
  const stopRule = onSnapshot(
    ref,
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!scope.isCurrent()) return;
      if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
        failed();
        return;
      }
      try {
        receive(ruleFromSnapshot(scope, snapshot));
      } catch {
        failed();
      }
    },
    failed,
  );
  const stopTopics = onSnapshot(
    interestsRef(scope),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (scope.isCurrent())
        interests(
          snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites
            ? null
            : readAnnouncementTopics(snapshot.data()?.topics),
        );
    },
    () => {
      if (scope.isCurrent()) interests(null);
    },
  );
  return () => {
    stopRule();
    stopTopics();
  };
}
async function confirmedRule(scope: LectureScope) {
  const snapshot = await getDocFromServer(watchRef(scope));
  if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites)
    throw new LectureWatchError('伺服器尚未確認規則，請連線後重新讀取。');
  return ruleFromSnapshot(scope, snapshot);
}

async function projection(scope: LectureScope, window: LectureWatchWindow) {
  const school = lectureWatchSchoolId(scope.schoolId)!;
  try {
    const [ledger, timetable] = await Promise.all([
      snapshotPersonalImports(ownedImports(scope), scope.isCurrent, true),
      loadOfflinePersonalTimetable(scope.uid, scope.schoolId),
    ]);
    assertCurrent(scope);
    if (timetable && lectureWatchSchoolId(timetable.schoolId) !== school)
      throw new Error('campus changed');
    return buildLectureAvailability(
      scopedPersonalTimetableRecords(timetable, ledger.records, school),
      school,
      window,
      new Date(),
    );
  } catch {
    assertCurrent(scope);
    // A failed source read must withdraw any previously published free slots.
    return buildLectureAvailability([], school, window, new Date());
  }
}

export async function changeLectureWatch(
  scope: LectureScope,
  previous: StoredLectureWatch | null,
  window: LectureWatchWindow | null,
) {
  const ref = watchRef(scope);
  const school = lectureWatchSchoolId(scope.schoolId)!;
  let next: StoredLectureWatch | null = null;
  let changed = false;
  let unsubscribe = () => {};
  try {
    if (window) {
      const sourceId = await localLectureSource(scope, true);
      if (!sourceId) throw new LectureWatchError('無法確認這台手機的同步設定。');
      // Explicit enrollment confirms an empty local calendar if it has never been saved.
      // The scoped ledger lock preserves another edit that won the race.
      await mutatePersonalImportLedger(
        ownedImports(scope),
        () => {
          assertCurrent(scope);
          return true;
        },
        (ledger) => ({ ledger, result: undefined }),
        'local',
        { initializeMissing: true, allowNativePrimaryOnly: true },
      );
      assertCurrent(scope);
      unsubscribe = subscribeTodayTimetableSources(ownedImports(scope), () => {
        changed = true;
      });
      next = {
        version: 1,
        enabled: true,
        schoolId: school,
        sourceId,
        weekday: window.weekday,
        startMinute: window.startMinute,
        endMinute: window.endMinute,
        availability: await projection(scope, window),
      };
    }
    await runTransaction(getDb(), async (tx) => {
      const current = ruleFromSnapshot(scope, await tx.get(ref));
      if (!sameRule(previous, current))
        throw new LectureWatchError('規則已在其他裝置變更，請重新核對。');
      if (next) {
        const interests = await tx.get(interestsRef(scope));
        assertCurrent(scope);
        if (!readAnnouncementTopics(interests.data()?.topics).length)
          throw new LectureWatchError('請先新增想關注的公告關鍵字。');
      }
      if (changed) throw new LectureWatchError('課表或行事曆剛剛變更，請再確認一次。');
      if (next) tx.set(ref, { ...next, updatedAt: serverTimestamp() });
      else tx.delete(ref);
    });
    const confirmed = await confirmedRule(scope);
    if (!sameRule(next, confirmed))
      throw new LectureWatchError('規則已在其他裝置變更，請重新核對。');
    // Recheck any source edit that arrived between transaction validation and its acknowledgment.
    for (const notify of settingsListeners) notify(scope);
    return confirmed;
  } finally {
    unsubscribe();
  }
}

/** Only the explicitly selected device may refresh an existing standing rule. */
export async function refreshLectureWatch(scope: LectureScope) {
  const sourceId = await localLectureSource(scope);
  if (!sourceId) return;
  const ref = watchRef(scope);
  const current = await confirmedRule(scope);
  if (!current || current.sourceId !== sourceId) return;
  const availability = await projection(scope, current);
  await runTransaction(getDb(), async (tx) => {
    const latest = ruleFromSnapshot(scope, await tx.get(ref));
    if (!latest || !sameRule(latest, current)) return;
    // All free intervals are replaced, including when the new projection is empty.
    if (JSON.stringify(latest.availability) !== JSON.stringify(availability))
      tx.update(ref, { availability, updatedAt: serverTimestamp() });
  });
}
