/**
 * 「有效的學校 membership」唯一的判斷規則，Web、functions 與 App 共用。
 *
 * 規則與 Firestore 規則的 isSchoolMember() 一致：`schools/{schoolId}/members/{uid}`
 * 的 status 必須明確為 'active'。沒有 status 欄位一律視為無效（fail closed），
 * 不再當成舊資料而放行；舊資料請用 backend/functions/backfillSchoolMembershipStatus.js
 * 檢視後補上 status。
 *
 * 若文件本身帶有 schoolId，必須與路徑上的學校相同；目前沒有寫入路徑會寫這個欄位，
 * 只是避免錯置的文件被當成另一間學校的成員。
 *
 * 本檔不可 import 其他模組：functions 透過 tsconfig.cjs.json 另外編譯。
 */
export const ACTIVE_SCHOOL_MEMBERSHIP_STATUS = 'active' as const;

export type SchoolMembershipRecord = {
  status?: unknown;
  schoolId?: unknown;
  role?: unknown;
  [key: string]: unknown;
};

export function isActiveSchoolMembership(
  membership: unknown,
  schoolId?: string | null,
): membership is SchoolMembershipRecord & { status: typeof ACTIVE_SCHOOL_MEMBERSHIP_STATUS } {
  if (!membership || typeof membership !== 'object' || Array.isArray(membership)) return false;
  const record = membership as SchoolMembershipRecord;
  if (record.status !== ACTIVE_SCHOOL_MEMBERSHIP_STATUS) return false;
  if (schoolId != null && record.schoolId != null && record.schoolId !== schoolId) return false;
  return true;
}

/** 有效 membership 的角色；無效或角色不是字串時回傳 null。 */
export function activeSchoolMembershipRole(
  membership: unknown,
  schoolId?: string | null,
): string | null {
  if (!isActiveSchoolMembership(membership, schoolId)) return null;
  return typeof membership.role === 'string' && membership.role ? membership.role : null;
}
