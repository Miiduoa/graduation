import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  query,
  where,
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
import { lectureRuleId, lectureRuleSchool } from '@campus/shared/src/assistantWatchRules';
import { getDb } from '../firebase';
import {
  assertWatchScope,
  WatchRuleError as LectureWatchError,
  type WatchScope as LectureScope,
} from './watchScope';
export { WatchRuleError as LectureWatchError } from './watchScope';
import { subscribeTodayTimetableSources } from '../hooks/subscribeTodayTimetableSources';
import { mutatePersonalImportLedger, snapshotPersonalImports } from '../services/personalImports';
import {
  loadOfflinePersonalTimetable,
  scopedPersonalTimetableRecords,
} from '../services/personalTimetable';
import { privateFileNonce } from '../services/privateFileNonce';

export type MobileLectureRule = StoredLectureWatch & { id: string };

function watchRef(scope: LectureScope, id: string) {
  const school = assertWatchScope(scope);
  if (lectureRuleSchool(id) !== school) throw new LectureWatchError('規則不屬於目前校園。');
  return doc(getDb(), 'users', scope.uid, 'lectureWatches', id);
}
export function newLectureId(scope: LectureScope) {
  assertWatchScope(scope);
  return lectureRuleId(scope.schoolId, privateFileNonce());
}
function watchesQuery(scope: LectureScope) {
  const school = assertWatchScope(scope);
  return query(
    collection(getDb(), 'users', scope.uid, 'lectureWatches'),
    where('schoolId', '==', school),
  );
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
  assertWatchScope(scope);
  const key =
    'nuni.lecture-watch.provider.v1:' +
    encodeURIComponent(scope.uid) +
    ':' +
    encodeURIComponent(scope.schoolId);
  const existing = await AsyncStorage.getItem(key);
  assertWatchScope(scope);
  if (existing && /^[A-Za-z0-9_-]{1,128}$/.test(existing)) return existing;
  if (!create) return null;
  let pending = creating.get(key);
  if (!pending) {
    pending = (async () => {
      const stored = await AsyncStorage.getItem(key);
      assertWatchScope(scope);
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
  assertWatchScope(scope);
  return id;
}

function ruleFromSnapshot(
  scope: LectureScope,
  snapshot: { id: string; exists: () => boolean; data: () => unknown },
) {
  assertWatchScope(scope);
  if (!snapshot.exists()) return null;
  const rule = readLectureWatch(snapshot.data(), scope.schoolId);
  if (!rule || lectureRuleSchool(snapshot.id) !== rule.schoolId)
    throw new LectureWatchError('目前無法核對已儲存的規則，請重新讀取。');
  return { ...rule, id: snapshot.id };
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
  receive: (rules: MobileLectureRule[], unreadable: number) => void,
  failed: () => void,
  interests: (topics: string[] | null) => void,
) {
  const stopRule = onSnapshot(
    watchesQuery(scope),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!scope.isCurrent()) return;
      if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
        failed();
        return;
      }
      try {
        const rules = snapshot.docs.flatMap((row) => {
          const rule = readLectureWatch(row.data(), scope.schoolId);
          return rule && lectureRuleSchool(row.id) === rule.schoolId
            ? [{ ...rule, id: row.id }]
            : [];
        });
        receive(rules, snapshot.docs.length - rules.length);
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
async function confirmedRule(scope: LectureScope, id: string) {
  const snapshot = await getDocFromServer(watchRef(scope, id));
  if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites)
    throw new LectureWatchError('伺服器尚未確認規則，請連線後重新讀取。');
  return ruleFromSnapshot(scope, snapshot);
}

async function sourceRecords(scope: LectureScope) {
  const school = lectureWatchSchoolId(scope.schoolId)!;
  try {
    const [ledger, timetable] = await Promise.all([
      snapshotPersonalImports(ownedImports(scope), scope.isCurrent, true),
      loadOfflinePersonalTimetable(scope.uid, scope.schoolId),
    ]);
    assertWatchScope(scope);
    if (timetable && lectureWatchSchoolId(timetable.schoolId) !== school)
      throw new Error('campus changed');
    return scopedPersonalTimetableRecords(timetable, ledger.records, school);
  } catch {
    assertWatchScope(scope);
    // A failed source read must withdraw any previously published free slots.
    return [];
  }
}

export async function changeLectureWatch(
  scope: LectureScope,
  previous: MobileLectureRule | null,
  window: LectureWatchWindow | null,
  id = previous?.id ?? newLectureId(scope),
) {
  const ref = watchRef(scope, id);
  if (previous && previous.id !== id) throw new LectureWatchError('請重新選擇要修改的規則。');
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
          assertWatchScope(scope);
          return true;
        },
        (ledger) => ({ ledger, result: undefined }),
        'local',
        { initializeMissing: true, allowNativePrimaryOnly: true },
      );
      assertWatchScope(scope);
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
        availability: buildLectureAvailability(
          await sourceRecords(scope),
          school,
          window,
          new Date(),
        ),
      };
    }
    await runTransaction(getDb(), async (tx) => {
      const current = ruleFromSnapshot(scope, await tx.get(ref));
      if (!previous && current && next && sameRule(next, current)) return;
      if (!sameRule(previous, current))
        throw new LectureWatchError('規則已在其他裝置變更，請重新核對。');
      if (next) {
        const interests = await tx.get(interestsRef(scope));
        assertWatchScope(scope);
        if (!readAnnouncementTopics(interests.data()?.topics).length)
          throw new LectureWatchError('請先新增想關注的公告關鍵字。');
      }
      if (changed) throw new LectureWatchError('課表或行事曆剛剛變更，請再確認一次。');
      if (next) tx.set(ref, { ...next, updatedAt: serverTimestamp() });
      else tx.delete(ref);
    });
    const confirmed = await confirmedRule(scope, id);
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
  const list = await getDocsFromServer(watchesQuery(scope));
  assertWatchScope(scope);
  if (list.metadata.fromCache || list.metadata.hasPendingWrites) return;
  const owned = list.docs.flatMap((row) => {
    const rule = readLectureWatch(row.data(), scope.schoolId);
    return rule?.sourceId === sourceId && lectureRuleSchool(row.id) === rule.schoolId
      ? [{ ...rule, id: row.id }]
      : [];
  });
  if (!owned.length) return;
  const records = await sourceRecords(scope);
  const now = new Date();
  let failure: unknown;
  for (const current of owned) {
    assertWatchScope(scope);
    const ref = watchRef(scope, current.id);
    const availability = buildLectureAvailability(records, current.schoolId, current, now);
    try {
      await runTransaction(getDb(), async (tx) => {
        const latest = ruleFromSnapshot(scope, await tx.get(ref));
        if (!latest || !sameRule(latest, current)) return;
        if (JSON.stringify(latest.availability) !== JSON.stringify(availability))
          tx.update(ref, { availability, updatedAt: serverTimestamp() });
      });
    } catch (error) {
      assertWatchScope(scope);
      failure = error;
    }
  }
  if (failure) throw failure;
}
