import { listTronClassLoginSchools } from './tronClassLoginSchools';

/** Server-side admission for school sessions derived from a verified TronClass account. */
export const TRONCLASS_SCHOOL_GRANTS = '_tronClassSchoolGrants';
// Older grants did not prove the canonical platform owner. Never let a renewed
// mirror make an old signed token or saved student-card presentation valid again.
export const TRONCLASS_SCHOOL_AUTHORITY_VERSION = '2';
export const TRONCLASS_SCHOOL_IDENTITY_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const TRONCLASS_SCHOOL_SESSION_REAUTH_REQUIRED = 'SCHOOL_SESSION_REAUTH_REQUIRED';

type Data = Record<string, unknown>;
// 只有學校清單上的學校能拿到 TronClass 身分；Firestore／Storage 規則也列同一份清單。
const LOGIN_SCHOOL_IDS = new Set(listTronClassLoginSchools().map(school => school.schoolId));

/** 學生證號：靜宜沿用 7 到 10 位數字，其他學校是 TronClass 回傳的學號（小寫英數 4 到 20 字）。 */
export function isTronClassCampusCardStudentId(schoolId: string, value: unknown): value is string {
  return typeof value === 'string' && (schoolId === 'pu' ? /^[0-9]{7,10}$/ : /^[a-z0-9]{4,20}$/).test(value);
}
const OWNED_CLAIMS = ['schoolIdentitySource', 'schoolIdentityAuthorityVersion', 'tronClassOwnerKey', 'tronClassGrantId', 'bindingRevision', 'schoolIdentityExpiresAt'];

function record(value: unknown): Data | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Data : null;
}

function hasControlCharacter(value: string): boolean {
  return [...value].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
}

/** A partial or unknown bridge marker must not fall back to ordinary school authentication. */
export function hasTronClassSchoolSessionClaims(value: unknown): boolean {
  const data = record(value);
  return !!data && OWNED_CLAIMS.some(key => Object.prototype.hasOwnProperty.call(data, key));
}

export type TronClassSchoolSessionClaims = {
  uid: string;
  schoolIdentitySource: 'tronclass';
  schoolIdentityAuthorityVersion: typeof TRONCLASS_SCHOOL_AUTHORITY_VERSION;
  tronClassOwnerKey: string;
  tronClassGrantId: string;
  bindingRevision: string;
  /** 學校清單上的學校代號，例如 `pu`。 */
  schoolId: string;
  schoolIdentityExpiresAt: string;
  role: string;
  campusCardStudentId?: string;
};

export type TronClassSchoolSessionScope = Omit<TronClassSchoolSessionClaims, 'campusCardStudentId'>;

function readScope(value: unknown): TronClassSchoolSessionScope | null {
  const data = record(value);
  if (!data || data.schoolIdentitySource !== 'tronclass' ||
      data.schoolIdentityAuthorityVersion !== TRONCLASS_SCHOOL_AUTHORITY_VERSION ||
      typeof data.uid !== 'string' || !/^[^\s/]{1,128}$/.test(data.uid) || hasControlCharacter(data.uid) ||
      typeof data.tronClassOwnerKey !== 'string' || data.tronClassOwnerKey.length > 200 ||
      !/^(?:platform:pa_[A-Za-z0-9_-]+|firebase:[^\s/]{1,128})$/.test(data.tronClassOwnerKey) || hasControlCharacter(data.tronClassOwnerKey) ||
      typeof data.tronClassGrantId !== 'string' || !/^[0-9a-f]{64}$/.test(data.tronClassGrantId) ||
      typeof data.bindingRevision !== 'string' || !/^[0-9a-f]{32}$/.test(data.bindingRevision) ||
      typeof data.schoolIdentityExpiresAt !== 'string' || !/^[1-9][0-9]{0,15}$/.test(data.schoolIdentityExpiresAt) ||
      !Number.isSafeInteger(Number(data.schoolIdentityExpiresAt)) ||
      typeof data.schoolId !== 'string' || !LOGIN_SCHOOL_IDS.has(data.schoolId) || typeof data.role !== 'string' || !/^[a-z][a-z_-]{0,63}$/.test(data.role)) return null;
  return data as TronClassSchoolSessionScope;
}

export function readTronClassSchoolSessionClaims(value: unknown): TronClassSchoolSessionClaims | null {
  const data = record(value);
  const firebase = record(data?.firebase);
  if (!data || !readScope(data) || firebase?.sign_in_provider !== 'custom' ||
      (data.role === 'student'
        ? !isTronClassCampusCardStudentId(data.schoolId as string, data.campusCardStudentId)
        : data.campusCardStudentId !== undefined)) return null;
  return data as TronClassSchoolSessionClaims;
}

function milliseconds(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  const timestamp = record(value);
  if (timestamp && typeof timestamp.toMillis === 'function') {
    try { return (timestamp.toMillis as () => number)(); } catch { return NaN; }
  }
  return NaN;
}

/**
 * Reuses a server-owned profile/member mirror without extra database reads.
 * Presentations can keep this scope without storing an unmasked student number;
 * their caller must separately compare the displayed number with mirror.studentId.
 */
export function isTronClassSchoolGrantMirrorValid(
  value: unknown,
  expectedUid: string,
  mirrorValue: unknown,
  now: number,
): boolean {
  const scope = readScope(value);
  const mirror = record(mirrorValue);
  if (!scope || scope.uid !== expectedUid || !mirror || !Number.isFinite(now)) return false;
  const expiresAt = milliseconds(mirror.expiresAt);
  const tokenExpiresAt = Number(scope.schoolIdentityExpiresAt);
  return mirror.authorityVersion === TRONCLASS_SCHOOL_AUTHORITY_VERSION &&
    mirror.ownerKey === scope.tronClassOwnerKey && mirror.bindingRevision === scope.bindingRevision &&
    mirror.role === scope.role && Number.isFinite(expiresAt) && now < expiresAt &&
    now < tokenExpiresAt && tokenExpiresAt <= expiresAt;
}

export function isTronClassSchoolSessionGrantCurrent(
  identity: TronClassSchoolSessionClaims,
  grantValue: unknown,
  bindingValue: unknown,
  now: number,
): boolean {
  const grant = record(grantValue);
  const binding = record(bindingValue);
  if (!grant || (bindingValue != null && !binding) || !Number.isFinite(now)) return false;
  const verifiedAt = milliseconds(grant.verifiedAt);
  const expiresAt = milliseconds(grant.expiresAt);
  const tokenExpiresAt = Number(identity.schoolIdentityExpiresAt);
  return identity.schoolIdentityAuthorityVersion === TRONCLASS_SCHOOL_AUTHORITY_VERSION &&
    grant.authorityVersion === TRONCLASS_SCHOOL_AUTHORITY_VERSION && grant.state === 'active' && grant.uid === identity.uid &&
    grant.ownerKey === identity.tronClassOwnerKey && grant.schoolId === identity.schoolId &&
    grant.role === identity.role && grant.bindingRevision === identity.bindingRevision &&
    Number.isSafeInteger(grant.sourceUserId) && Number(grant.sourceUserId) > 0 &&
    (identity.role !== 'student' || grant.studentId === identity.campusCardStudentId) &&
    Number.isFinite(verifiedAt) && Number.isFinite(expiresAt) && verifiedAt <= now && now < expiresAt &&
    now < tokenExpiresAt && tokenExpiresAt <= expiresAt && tokenExpiresAt > verifiedAt &&
    expiresAt > verifiedAt && expiresAt - verifiedAt <= TRONCLASS_SCHOOL_IDENTITY_MAX_AGE_MS &&
    (!binding || (binding.state === 'connected' && binding.schoolId === identity.schoolId &&
    binding.ownerKey === identity.tronClassOwnerKey && binding.revision === identity.bindingRevision &&
    binding.userId === grant.sourceUserId));
  // Coursework cookie expiry/retention is not an identity revocation. Explicit
  // unlink, source replacement and closure revoke the grant in their transaction.
}

export type TronClassSchoolGrantReader = (path: string) => Promise<unknown>;

/** Both paths are derived from signed claims; request JSON never selects a grant or owner. */
export async function assertTronClassSchoolSessionGrant(
  value: unknown,
  read: TronClassSchoolGrantReader,
  now: () => number = Date.now,
): Promise<void> {
  if (!hasTronClassSchoolSessionClaims(value)) return;
  const claims = readTronClassSchoolSessionClaims(value);
  const failure = () => new Error(TRONCLASS_SCHOOL_SESSION_REAUTH_REQUIRED);
  if (!claims) throw failure();
  const [grant, binding] = await Promise.all([
    read(`${TRONCLASS_SCHOOL_GRANTS}/${claims.tronClassGrantId}`),
    read(`_tronClassBindings/${claims.tronClassGrantId}`),
  ]);
  if (!isTronClassSchoolSessionGrantCurrent(claims, grant, binding, now())) throw failure();
}
