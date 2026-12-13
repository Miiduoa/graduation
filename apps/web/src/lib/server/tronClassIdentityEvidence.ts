// The caller must obtain profile data through the pinned, authenticated server gateway.
import { canonicalizePuCampusAccount, canonicalizePuStudentId } from './puIdentity';

const LOGIN_FIELDS = ['login_name', 'user_name', 'userName', 'user_no'] as const;

export const TRONCLASS_IDENTITY_ORIGIN = 'https://tronclass.pu.edu.tw';

export type TronClassProfileEvidence = {
  readonly schoolId: 'pu';
  readonly source: 'authenticated-profile';
  readonly issuer: typeof TRONCLASS_IDENTITY_ORIGIN;
  readonly subject: string;
};

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return null;
  return value as Record<string, unknown>;
}

function loginFieldText(value: unknown): string | null {
  if (typeof value === 'string') return value.length <= 128 ? value : null;
  return null;
}

function inspectProfileLogin(
  profile: Record<string, unknown>, nested: Record<string, unknown> | null,
  account: string, canonicalize: (value: string) => string | null,
): { loginFieldPresent: boolean; loginMatched: boolean } {
  // Require at least one explicit login identifier on the profile or nested user.
  // Never infer from email. If additional explicit identifiers are present, they must agree.
  let loginFieldPresent = false;
  let loginMatched = true;
  for (const source of [profile, nested]) {
    if (!source) continue;
    for (const key of LOGIN_FIELDS) {
      if (!Object.hasOwn(source, key)) continue;
      const value = source[key];
      // Some profiles omit the login name and supply user_no instead.
      if (value === null || value === '') continue;
      loginFieldPresent = true;
      const text = loginFieldText(value);
      if (text === null || canonicalize(text) !== account) loginMatched = false;
    }
  }
  return { loginFieldPresent, loginMatched: loginFieldPresent && loginMatched };
}

function matchesProfileLogin(
  profile: Record<string, unknown>, nested: Record<string, unknown> | null,
  account: string, canonicalize: (value: string) => string | null,
): boolean {
  const inspected = inspectProfileLogin(profile, nested, account, canonicalize);
  return inspected.loginFieldPresent && inspected.loginMatched;
}

export type TronClassIdentityEvidenceInspection = {
  hasId: boolean;
  loginFieldPresent: boolean;
  loginMatched: boolean;
};

/** Booleans only: never include profile values, account, or cookies. */
export function inspectTronClassCampusIdentityEvidence(
  body: unknown,
  requestedAccount: string,
): TronClassIdentityEvidenceInspection {
  return inspectIdentityEvidence(body, requestedAccount, canonicalizePuCampusAccount);
}

export function inspectTronClassStudentIdentityEvidence(
  body: unknown,
  requestedAccount: string,
): TronClassIdentityEvidenceInspection {
  return inspectIdentityEvidence(body, requestedAccount, canonicalizePuStudentId);
}

function inspectIdentityEvidence(
  body: unknown,
  requestedAccount: string,
  canonicalize: (value: string) => string | null,
): TronClassIdentityEvidenceInspection {
  const empty = { hasId: false, loginFieldPresent: false, loginMatched: false };
  const profile = record(body);
  if (!profile || typeof requestedAccount !== 'string' || requestedAccount.length > 128) return empty;
  const account = canonicalize(requestedAccount);
  if (!account) return empty;
  const id = Object.hasOwn(profile, 'id') ? profile.id : undefined;
  const hasId = typeof id === 'number' && Number.isSafeInteger(id) && id > 0;
  const nested = Object.hasOwn(profile, 'user') ? record(profile.user) : null;
  if (Object.hasOwn(profile, 'user') && profile.user !== null && !nested) {
    return { hasId, loginFieldPresent: false, loginMatched: false };
  }
  const login = inspectProfileLogin(profile, nested, account, canonicalize);
  return { hasId, loginFieldPresent: login.loginFieldPresent, loginMatched: login.loginMatched };
}

/** The compatibility login may return its numeric ID separately from the profile. */
export function matchesTronClassCampusProfileLogin(profile: Record<string, unknown>, account: string): boolean {
  if (!record(profile) || (Object.hasOwn(profile, 'user') && profile.user !== null && !record(profile.user)))
    return false;
  const wanted = canonicalizePuCampusAccount(account);
  return wanted !== null && matchesProfileLogin(profile, record(profile.user), wanted, canonicalizePuCampusAccount);
}

/**
 * Accept only a positive integer from the authenticated /api/profile response itself.
 * An email, entered student number, HTML fallback, or login response cannot be the subject.
 * This is evidence for contract review, NOT an authorization or a verified campus role.
 * The caller must obtain the body through the pinned school gateway, not client JSON.
 */
function parseIdentityEvidence(
  body: unknown,
  requestedAccount: string,
  canonicalize: (value: string) => string | null,
): TronClassProfileEvidence | null {
  const profile = record(body);
  if (!profile || typeof requestedAccount !== 'string' || requestedAccount.length > 128) return null;
  const account = canonicalize(requestedAccount);
  if (!account || !Object.hasOwn(profile, 'id')) return null;
  const id = profile.id;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return null;

  const nested = Object.hasOwn(profile, 'user') ? record(profile.user) : null;
  if (Object.hasOwn(profile, 'user') && profile.user !== null && !nested) return null;
  for (const source of [profile, nested]) {
    if (!source) continue;
    // Conflicting aliases must not silently choose another subject.
    for (const key of ['id', 'user_id', 'userId']) {
      if (Object.hasOwn(source, key) && source[key] !== id) return null;
    }
  }

  if (!matchesProfileLogin(profile, nested, account, canonicalize)) return null;
  return Object.freeze({
    schoolId: 'pu',
    source: 'authenticated-profile',
    issuer: TRONCLASS_IDENTITY_ORIGIN,
    subject: String(id),
  });
}

export function parseTronClassStudentIdentityEvidence(
  body: unknown,
  requestedAccount: string,
): TronClassProfileEvidence | null {
  return parseIdentityEvidence(body, requestedAccount, canonicalizePuStudentId);
}

/** A supported PU login identifier proves the account holder, never enrollment or staff status. */
export function parseTronClassCampusIdentityEvidence(
  body: unknown,
  requestedAccount: string,
): TronClassProfileEvidence | null {
  return parseIdentityEvidence(body, requestedAccount, canonicalizePuCampusAccount);
}
