import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { getDb, isFirebaseMockMode } from '../firebase';
import { useAuth } from '../state/auth';
import { isDemoUid } from '../services/demoSession';
import type { MerchantAssignment } from '../data/types';

export type MerchantAssignmentsStatus = 'checking' | 'error' | 'ready';

export type MerchantAssignmentsState = {
  /** checking：還在確認（不能顯示「沒有門市」，也不能操作）；error：無法確認；ready：已確認。 */
  status: MerchantAssignmentsStatus;
  /** 已確認且仍有效的門市指派；不是 ready 時一律是空陣列。 */
  assignments: MerchantAssignment[];
  /** 這個帳號在畫面開著時被停用或移除、因此已停止操作的門市。 */
  revoked: MerchantAssignment[];
  error: string | null;
  retry: () => void;
};

const WATCH_FAILED = '目前無法確認門市指派是否仍有效，請重新載入。';
const NO_KEYS: string[] = [];
const NO_ASSIGNMENTS: MerchantAssignment[] = [];

const assignmentKey = (assignment: MerchantAssignment) =>
  `${assignment.schoolId}:${assignment.cafeteriaId}`;

type Revocation = {
  /** 這次結果屬於哪一份門市指派清單；重新讀取換成新清單後作廢。 */
  source: MerchantAssignment[] | undefined;
  keys: string[];
  failed: boolean;
};

/**
 * 學校門市（merchantAssignments）的確認狀態與即時撤銷。
 * - 個人資料或門市指派還在讀取時是 checking，不會先顯示「沒有門市」或開放操作。
 * - 已確認的門市會監聽自己的 operators/{uid} 文件；文件被移除或改成 inactive 時，
 *   立刻從可操作清單拿掉並重新讀取個人資料。實際授權仍由 Firestore 規則與 callable 決定。
 * `watch: false` 給已經由外層監聽、只需要同一份結果的畫面使用。
 */
export function useMerchantAssignments({
  watch = true,
}: { watch?: boolean } = {}): MerchantAssignmentsState {
  const auth = useAuth();
  const { refreshProfile } = auth;
  const uid = auth.user?.uid ?? null;
  const profile = auth.profile && uid && auth.profile.uid === uid ? auth.profile : null;
  const stored = profile?.merchantAssignments;
  const active = useMemo(
    () => (stored ?? []).filter((assignment) => assignment.status === 'active'),
    [stored],
  );
  const [revocation, setRevocation] = useState<Revocation>({
    source: undefined,
    keys: [],
    failed: false,
  });
  const [revokedLog, setRevokedLog] = useState<{ uid: string | null; items: MerchantAssignment[] }>(
    { uid: null, items: [] },
  );
  const refreshed = useRef<{ uid: string | null; keys: Set<string> }>({
    uid: null,
    keys: new Set(),
  });

  // demo／mock 帳號的門市是本機資料（merchantAssignmentsLoading 未設定），Firestore 上沒有 operators 文件。
  const watchable =
    watch &&
    !!uid &&
    !!profile &&
    profile.merchantAssignmentsLoading !== undefined &&
    !isDemoUid(uid) &&
    !isFirebaseMockMode();
  const watchKey = watchable ? active.map(assignmentKey).join('|') : '';

  useEffect(() => {
    if (!watchKey || !uid) return;
    const source = stored;
    if (refreshed.current.uid !== uid) refreshed.current = { uid, keys: new Set() };
    const update = (change: (value: Revocation) => Revocation) =>
      setRevocation((value) =>
        change(value.source === source ? value : { source, keys: [], failed: false }),
      );
    const revoke = (assignment: MerchantAssignment) => {
      const key = assignmentKey(assignment);
      update((value) => (value.keys.includes(key) ? value : { ...value, keys: [...value.keys, key] }));
      setRevokedLog((log) => {
        const items = log.uid === uid ? log.items : [];
        return items.some((item) => assignmentKey(item) === key)
          ? { uid, items }
          : { uid, items: [...items, assignment] };
      });
      // 同一間門市只主動重讀一次，避免快取與即時資料不一致時反覆重讀。
      if (!refreshed.current.keys.has(key)) {
        refreshed.current.keys.add(key);
        void refreshProfile();
      }
    };
    // 讀不到不等於被移除；先停止操作，讓使用者重新載入確認。
    const fail = () => update((value) => (value.failed ? value : { ...value, failed: true }));
    const stops = active.map((assignment) => {
      try {
        return onSnapshot(
          doc(
            getDb(),
            'schools',
            assignment.schoolId,
            'cafeterias',
            assignment.cafeteriaId,
            'operators',
            uid,
          ),
          (snapshot) => {
            const data = snapshot.exists() ? (snapshot.data() as Record<string, unknown>) : null;
            if (!data || data.status === 'inactive') revoke(assignment);
          },
          fail,
        );
      } catch {
        fail();
        return undefined;
      }
    });
    return () => {
      for (const stop of stops) if (typeof stop === 'function') stop();
    };
    // watchKey 涵蓋 uid 與每間門市；stored 換成新清單時重新監聽，結果才會記在目前這份清單上。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watchKey, uid, stored, refreshProfile]);

  const retry = useCallback(() => {
    void refreshProfile();
  }, [refreshProfile]);

  const current = revocation.source === stored ? revocation : null;
  const revokedKeys = current?.keys ?? NO_KEYS;
  const visible = useMemo(
    () => active.filter((assignment) => !revokedKeys.includes(assignmentKey(assignment))),
    [active, revokedKeys],
  );
  const storedError = profile ? profile.merchantAssignmentsError || auth.error : null;
  const status: MerchantAssignmentsStatus =
    auth.loading || auth.profileLoading || !profile
      ? 'checking'
      : storedError || current?.failed
        ? 'error'
        : profile.merchantAssignmentsLoading === true && visible.length === 0
          ? 'checking'
          : 'ready';
  const assignments = status === 'ready' ? visible : NO_ASSIGNMENTS;
  const revoked = (revokedLog.uid === uid ? revokedLog.items : []).filter(
    (item) => !assignments.some((assignment) => assignmentKey(assignment) === assignmentKey(item)),
  );
  return {
    status,
    assignments,
    revoked,
    error: status === 'error' ? storedError || WATCH_FAILED : null,
    retry,
  };
}
