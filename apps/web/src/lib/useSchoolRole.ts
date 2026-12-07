'use client';

import { useCallback, useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { activeSchoolMembershipRole } from '@campus/shared/src/schoolMembership';
import { getDb, isFirebaseConfigured } from '@/lib/firebase';

export type SchoolRole = 'student' | 'teacher' | 'admin' | 'editor' | 'vendor' | string;

type RoleResult =
  | { status: 'loading' | 'error'; role: null }
  | { status: 'ready'; role: SchoolRole | null };

export type SchoolRoleState = RoleResult & { retry: () => void };

/** Loading, unavailable and confirmed non-membership have different recovery paths. */
export function useSchoolRoleState(
  uid: string | null | undefined,
  schoolId: string | null | undefined,
): SchoolRoleState {
  const key = uid && schoolId ? JSON.stringify([schoolId, uid]) : '';
  const [state, setState] = useState<RoleResult & { key: string; request: number }>(() => ({
    key,
    request: 0,
    status: key ? 'loading' : 'ready',
    role: null,
  }));
  // Record every scope transition, including A -> B -> A before B responds.
  // A previous role must not reappear before the new subscription confirms it.
  if (state.key !== key)
    setState({ key, request: state.request + 1, status: key ? 'loading' : 'ready', role: null });
  const request = state.request;
  const retry = useCallback(() => {
    if (!key) return;
    setState((current) =>
      current.key === key && current.request === request
        ? { key, request: request + 1, status: 'loading', role: null }
        : current,
    );
  }, [key, request]);

  useEffect(() => {
    if (!key || !uid || !schoolId) return;
    let alive = true;
    const update = (result: RoleResult) => {
      if (alive)
        setState((current) =>
          current.key === key && current.request === request
            ? { key, request, ...result }
            : current,
        );
    };
    let unsubscribe: (() => void) | undefined;
    try {
      if (!isFirebaseConfigured()) throw new Error('School membership unavailable');
      unsubscribe = onSnapshot(
        doc(getDb(), 'schools', schoolId, 'members', uid),
        { includeMetadataChanges: true },
        (snapshot) => {
          if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
            update({ status: 'loading', role: null });
            return;
          }
          const member = snapshot.exists() ? snapshot.data() : null;
          // 與 Firestore 規則、functions、App 同一條規則：沒有 status 的舊資料也視為無效。
          update({ status: 'ready', role: activeSchoolMembershipRole(member, schoolId) });
        },
        () => update({ status: 'error', role: null }),
      );
    } catch {
      void Promise.resolve().then(() => update({ status: 'error', role: null }));
    }
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, [key, uid, schoolId, request]);

  if (state.key !== key) return { status: key ? 'loading' : 'ready', role: null, retry };
  return state.status === 'ready'
    ? { status: 'ready', role: state.role, retry }
    : { status: state.status, role: null, retry };
}

/** Display only the current account's active, server-confirmed school membership. */
export function useSchoolRole(
  uid: string | null | undefined,
  schoolId: string | null | undefined,
): SchoolRole | null {
  return useSchoolRoleState(uid, schoolId).role;
}

export function isTeacherRole(role: SchoolRole | null) {
  return role === 'teacher' || role === 'admin' || role === 'editor';
}

/**
 * 課務申訴由伺服器以「本校管理員」或「courseTeachers 指派」授權（teacherAppeals.js），
 * membership 角色 editor／member 本身不代表有申訴要處理。這裡只查有沒有任何一筆指派；
 * Firestore 規則允許老師列出含自己的指派。查詢失敗或尚未確認時回傳 false（不顯示入口），
 * 管理員不必查詢。
 */
export function useAppealReviewAssignment(
  uid: string | null | undefined,
  schoolId: string | null | undefined,
  schoolRole: SchoolRole | null,
): boolean {
  return useAppealReviewAssignmentState(uid, schoolId, schoolRole).assigned;
}

/** 同上，另外說明查詢是否還沒有結果；還沒有結果時 assigned 一律是 false。 */
export function useAppealReviewAssignmentState(
  uid: string | null | undefined,
  schoolId: string | null | undefined,
  schoolRole: SchoolRole | null,
): { assigned: boolean; pending: boolean } {
  const key =
    uid && schoolId && schoolRole && schoolRole !== 'admin' ? JSON.stringify([schoolId, uid]) : '';
  const [result, setResult] = useState<{ key: string; assigned: boolean } | null>(null);
  useEffect(() => {
    if (!key || !uid || !schoolId || !isFirebaseConfigured()) return;
    let alive = true;
    void (async () => {
      try {
        const { collection, getDocs, limit, query, where } = await import('firebase/firestore');
        const snapshot = await getDocs(
          query(
            collection(getDb(), 'schools', schoolId, 'courseTeachers'),
            where('teacherUids', 'array-contains', uid),
            limit(1),
          ),
        );
        if (alive) setResult({ key, assigned: !snapshot.empty });
      } catch {
        if (alive) setResult({ key, assigned: false });
      }
    })();
    return () => {
      alive = false;
    };
  }, [key, uid, schoolId]);
  const settled = result?.key === key;
  return {
    assigned: Boolean(key) && settled && Boolean(result?.assigned),
    pending: Boolean(key) && !settled && isFirebaseConfigured(),
  };
}
