export const PROVIDENCE_SCHOOL_ID = 'pu';

/** 學號（9–10 碼）或靜宜帳號去掉 s 後的數字（7–8 碼）。 */
const STUDENT_DIGITS = /^[0-9]{7,10}$/;
const STUDENT_S_PREFIX = /^[sS]([0-9]{7,10})$/;
const STUDENT_EMAIL = /^([0-9]{7,10})@pu\.edu\.tw$/i;
const STUDENT_S_EMAIL = /^[sS]([0-9]{7,10})@pu\.edu\.tw$/i;
const CAMPUS_ACCOUNT_DIGITS = /^[0-9]{7,8}$/;
const STUDENT_NUMBER_DIGITS = /^[0-9]{9,10}$/;
const TEACHER_ACCOUNT = /^[A-Za-z][A-Za-z0-9._-]{1,31}$/;

export function normalizePuAccount(value: unknown): string {
  return String(value || '').trim();
}

export function normalizePuStudentId(value: unknown): string {
  return String(value || '')
    .trim()
    .toUpperCase();
}

export function canonicalizePuStudentId(value: unknown): string | null {
  const raw = normalizePuAccount(value);
  const digits =
    STUDENT_DIGITS.exec(raw)?.[0] ||
    STUDENT_S_PREFIX.exec(raw)?.[1] ||
    STUDENT_EMAIL.exec(raw)?.[1] ||
    STUDENT_S_EMAIL.exec(raw)?.[1] ||
    null;
  return digits;
}

export function isPuStudentId(studentId: string): boolean {
  return STUDENT_DIGITS.test(studentId);
}

export function isPuTeacherAccount(account: string): boolean {
  if (canonicalizePuStudentId(account)) return false;
  return TEACHER_ACCOUNT.test(account);
}

/** Compare supported PU login identifiers; the account spelling grants no campus role. */
export function canonicalizePuCampusAccount(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 128) return null;
  const account = value.trim().toLowerCase();
  const student = canonicalizePuStudentId(account);
  if (student) return student;
  const local = account.replace(/@pu\.edu\.tw$/, '');
  return !local.includes('@') && isPuTeacherAccount(local) ? local : null;
}

/**
 * 靜宜帳號（去 s 後 7–8 碼）與學號（9–10 碼）是兩種識別，不是同一串數字。
 * 學號去頭去尾即帳號數字：9 碼→7 碼、10 碼→8 碼。
 * 依據：本檔註解的長度；資訊處把學號與校園資訊服務帳號分開，信箱為帳號@pu.edu.tw、
 * 官方範例 s123456@pu.edu.tw；公開說明「帳號是學號去頭/去尾+s」，新生啟用後取得
 * s(學號數字去頭去尾)@pu.edu.tw。中間數字相同的學號可有多組頭尾，故此規則只確認
 * 同一人的兩種寫法，主體仍是已驗證 session 回傳的 profile id。
 */
export function puStudentNumberAgreesWithCampusAccount(
  studentNumber: string, campusAccountDigits: string,
): boolean {
  return STUDENT_NUMBER_DIGITS.test(studentNumber) &&
    CAMPUS_ACCOUNT_DIGITS.test(campusAccountDigits) &&
    studentNumber.length === campusAccountDigits.length + 2 &&
    studentNumber.slice(1, -1) === campusAccountDigits;
}

/** Same-form equality, or 學號↔靜宜帳號去頭去尾. Teacher locals only match themselves. */
export function puLoginIdentifiersAgree(account: string, loginCanonical: string): boolean {
  if (account === loginCanonical) return true;
  return puStudentNumberAgreesWithCampusAccount(account, loginCanonical) ||
    puStudentNumberAgreesWithCampusAccount(loginCanonical, account);
}

export function puStudentNumberDigits(canonical: string): string | null {
  return STUDENT_NUMBER_DIGITS.test(canonical) ? canonical : null;
}

/** Distinct 9–10 digit 學號 values. Two full numbers can share a middle and both fit one s-account. */
export function puDistinctStudentNumberCount(canonicals: readonly string[]): number {
  return new Set(canonicals.filter((value) => STUDENT_NUMBER_DIGITS.test(value))).size;
}

/**
 * e 校園登入表單的 uid 沒有 maxlength 或 pattern，官方說明帳號欄只填靜宜帳號、不要加
 * @pu.edu.tw。有 s 前綴時先送小寫 s＋數字；否則先送數字。帳密錯誤時可再試另一種一次。
 */
export function providenceAlcatUidCandidates(rawAccount: string): string[] {
  const digits = canonicalizePuStudentId(rawAccount);
  if (!digits) return [];
  const local = normalizePuAccount(rawAccount).split('@')[0] ?? '';
  const withS = `s${digits}`;
  const withoutS = digits;
  return /^s/i.test(local) ? [withS, withoutS] : [withoutS, withS];
}

export function buildPuStudentUid(studentId: string): string {
  return `pu-${studentId.toLowerCase()}`;
}

export function buildPuTeacherUid(account: string): string {
  return `pu-t-${account.toLowerCase()}`;
}

export function buildPuStudentEmail(studentId: string): string {
  return `${studentId.toLowerCase()}@pu.edu.tw`;
}

export function buildPuTeacherEmail(account: string): string {
  if (account.includes('@')) return account.toLowerCase();
  return `${account.toLowerCase()}@pu.edu.tw`;
}

export function assertOnlyProvidence(schoolId: unknown): void {
  if (schoolId === undefined || schoolId === null || schoolId === '') return;
  if (String(schoolId).trim().toLowerCase() !== PROVIDENCE_SCHOOL_ID) {
    throw new Error('only-pu');
  }
}
