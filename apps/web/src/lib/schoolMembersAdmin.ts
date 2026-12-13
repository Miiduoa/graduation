import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocsFromServer,
  limit,
  orderBy,
  query,
  startAfter,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { getDb, getFunctionsInstance, isFirebaseConfigured } from '@/lib/firebase';

export type SchoolMemberRole = 'admin' | 'editor' | 'member';

export type SchoolMemberRow = {
  uid: string;
  role: SchoolMemberRole;
  displayName: string;
  department: string | null;
};

export const SCHOOL_MEMBER_PAGE_SIZE = 50;

export const SCHOOL_MEMBER_ROLE_LABELS: Record<SchoolMemberRole, string> = {
  admin: '管理員',
  editor: '內容編輯',
  member: '一般成員',
};

export function normalizeSchoolMemberRole(value: unknown): SchoolMemberRole {
  return value === 'admin' || value === 'editor' ? value : 'member';
}

/** Search only within loaded rows: name, department, UID and role label. */
export function filterLoadedMembers(rows: readonly SchoolMemberRow[], keyword: string): SchoolMemberRow[] {
  const needle = keyword.trim().toLocaleLowerCase('zh-TW');
  if (!needle) return [...rows];
  return rows.filter((row) =>
    [row.displayName, row.department ?? '', row.uid, row.role, SCHOOL_MEMBER_ROLE_LABELS[row.role]]
      .join(' ')
      .toLocaleLowerCase('zh-TW')
      .includes(needle),
  );
}

/** One page of schools/{schoolId}/members in document-ID order, with directory names. */
export async function listSchoolMembersPage(
  schoolId: string,
  after?: string | null,
): Promise<{ rows: SchoolMemberRow[]; nextCursor: string | null }> {
  if (!schoolId.trim()) throw new Error('Missing schoolId');
  if (!isFirebaseConfigured()) throw new Error('Member source unavailable');
  const db = getDb();
  const base = collection(db, 'schools', schoolId, 'members');
  const snapshot = await getDocsFromServer(
    after
      ? query(base, orderBy(documentId()), startAfter(after), limit(SCHOOL_MEMBER_PAGE_SIZE))
      : query(base, orderBy(documentId()), limit(SCHOOL_MEMBER_PAGE_SIZE)),
  );
  const rows = await Promise.all(
    snapshot.docs.map(async (member) => {
      let displayName = member.id.slice(0, 8);
      let department: string | null = null;
      try {
        const profile = await getDoc(doc(db, 'schools', schoolId, 'directory', member.id));
        if (profile.exists()) {
          const data = profile.data() as Record<string, unknown>;
          if (typeof data.displayName === 'string' && data.displayName.trim()) displayName = data.displayName;
          if (typeof data.department === 'string') department = data.department;
        }
      } catch {
        // A missing directory profile keeps the short UID; it never blocks the list.
      }
      return {
        uid: member.id,
        role: normalizeSchoolMemberRole((member.data() as Record<string, unknown>).role),
        displayName,
        department,
      } satisfies SchoolMemberRow;
    }),
  );
  const last = snapshot.docs[snapshot.docs.length - 1];
  return {
    rows,
    nextCursor: snapshot.docs.length === SCHOOL_MEMBER_PAGE_SIZE && last ? last.id : null,
  };
}

/** Same callable as the mobile admin dashboard. Resolves true only with `success: true`. */
export async function updateSchoolMemberRole(input: {
  schoolId: string;
  targetUid: string;
  role: SchoolMemberRole;
}): Promise<boolean> {
  if (!isFirebaseConfigured()) throw new Error('Functions unavailable');
  const callable = httpsCallable<typeof input, { success?: boolean }>(
    getFunctionsInstance(),
    'updateSchoolMemberRole',
  );
  const result = await callable(input);
  return result.data?.success === true;
}
