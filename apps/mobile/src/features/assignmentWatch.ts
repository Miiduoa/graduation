import {
  doc,
  getDocFromServer,
  onSnapshot,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';
import { readAssignmentWatch } from '@campus/shared/src/assistantWatchRules';
import { lectureWatchSchoolId } from '@campus/shared/src/lectureWatchWindow';
import { getDb } from '../firebase';
import { assertWatchScope, WatchRuleError, type WatchScope } from './watchScope';

function reference(scope: WatchScope) {
  const school = assertWatchScope(scope);
  return doc(getDb(), 'users', scope.uid, 'assignmentWatches', school);
}
function enabled(scope: WatchScope, snapshot: { exists: () => boolean; data: () => unknown }) {
  assertWatchScope(scope);
  if (!snapshot.exists()) return false;
  if (!readAssignmentWatch(snapshot.data(), scope.schoolId))
    throw new WatchRuleError('無法核對這項作業提醒。');
  return true;
}
export function observeAssignmentWatch(
  scope: WatchScope,
  confirmed: (value: boolean | null) => void,
) {
  return onSnapshot(
    reference(scope),
    { includeMetadataChanges: true },
    (snap) => {
      if (!scope.isCurrent()) return;
      try {
        confirmed(
          snap.metadata.fromCache || snap.metadata.hasPendingWrites ? null : enabled(scope, snap),
        );
      } catch {
        confirmed(null);
      }
    },
    () => {
      if (scope.isCurrent()) confirmed(null);
    },
  );
}
export async function changeAssignmentWatch(scope: WatchScope, previous: boolean, next: boolean) {
  const ref = reference(scope);
  await runTransaction(getDb(), async (tx) => {
    const current = enabled(scope, await tx.get(ref));
    if (current === next) return;
    if (current !== previous) throw new WatchRuleError('作業提醒已在其他裝置變更，請重新核對。');
    if (next)
      tx.set(ref, {
        version: 1,
        enabled: true,
        kind: 'unsubmitted-due-tomorrow',
        schoolId: lectureWatchSchoolId(scope.schoolId),
        updatedAt: serverTimestamp(),
      });
    else tx.delete(ref);
  });
  const stored = await getDocFromServer(ref);
  if (
    stored.metadata.fromCache ||
    stored.metadata.hasPendingWrites ||
    enabled(scope, stored) !== next
  )
    throw new WatchRuleError('伺服器尚未確認作業提醒，請重新讀取。');
}
