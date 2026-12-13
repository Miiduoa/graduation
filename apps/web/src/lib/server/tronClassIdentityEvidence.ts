// The caller must obtain profile data through the pinned, authenticated server gateway.
import {
  canonicalizePuCampusAccount, canonicalizePuStudentId, isPuTeacherAccount,
  puDistinctStudentNumberCount, puLoginIdentifiersAgree,
} from './puIdentity';

const LOGIN_FIELDS = ['login_name', 'user_name', 'userName', 'user_no'] as const;
/** user_name/userName may carry a display name, so only the explicit login column reads a bare word as a staff account. */
const EXPLICIT_LOGIN_FIELDS: ReadonlySet<string> = new Set(['login_name']);
const PU_ADDRESS = /@(?:o365st\.)?pu\.edu\.tw$/;
/**
 * The school-issued mailbox only (never o365st or another domain). On real PU profiles the
 * TronClass user_no is the 9-digit student number while the school sign-in account is the
 * mailbox's local part (an older 7-digit s-number), so the two legitimately differ.
 */
const SCHOOL_MAILBOX = /^([^@\s]+)@pu\.edu\.tw$/;
/**
 * Only the school's student-number column may differ from the sign-in account, and only when it is
 * a different numbering (another length). A same-length number naming someone else still rejects.
 */
const STUDENT_NUMBER_FIELDS: ReadonlySet<string> = new Set(['user_no', 'user.user_no']);

export const TRONCLASS_IDENTITY_ORIGIN = 'https://tronclass.pu.edu.tw';

export type TronClassProfileEvidence = {
  readonly schoolId: 'pu';
  readonly source: 'authenticated-profile';
  readonly issuer: typeof TRONCLASS_IDENTITY_ORIGIN;
  readonly subject: string;
};

export type TronClassLoginValueType = 'string' | 'number' | 'other';

export type TronClassIdentityWouldMatchIf = {
  stringifyInt: boolean;
  skipNonCanonical: boolean;
  stripS: boolean;
  stripPuEduTw: boolean;
  nfkc: boolean;
  o365st: boolean;
  studentNoStripEnds: boolean;
};

export type TronClassIdentityLoginShape = {
  loginKeys: string[];
  loginValueTypes: Record<string, TronClassLoginValueType>;
  loginValueLengths: Record<string, number>;
  nestedUserPresent: boolean;
  loginAliasPresent: boolean;
  canonicalizableCount: number;
  matchingCount: number;
  conflictCount: number;
  alternateConflictCount: number;
  skippedNonCanonicalCount: number;
  unreadableCount: number;
  wouldMatchIf: TronClassIdentityWouldMatchIf;
  typedLength: number;
  typedCanonicalLength: number;
  schoolMailboxPresent: boolean;
  schoolMailboxMatched: boolean;
  matchedBySchoolMailbox: boolean;
  typedDigitsAreSuffix: boolean;
  typedDigitsArePrefix: boolean;
  typedDigitsAreSubstring: boolean;
  typedDigitsAreStudentNoStripEnds: boolean;
  distinctStudentNumberCount: number;
};

export type TronClassIdentityEvidenceInspection = {
  hasId: boolean;
  loginFieldPresent: boolean;
  loginMatched: boolean;
} & TronClassIdentityLoginShape;

type CollectedLoginField = {
  key: string;
  value: unknown;
};

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return null;
  return value as Record<string, unknown>;
}

function loginFieldText(value: unknown): string | null {
  if (typeof value === 'string') return value.length <= 128 ? value : null;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    const text = String(value);
    return text.length <= 128 ? text : null;
  }
  return null;
}

function stringLoginFieldText(value: unknown): string | null {
  if (typeof value === 'string') return value.length <= 128 ? value : null;
  return null;
}

function loginValueType(value: unknown): TronClassLoginValueType {
  if (typeof value === 'string') return 'string';
  if (typeof value === 'number') return 'number';
  return 'other';
}

function loginValueLength(value: unknown): number {
  if (typeof value === 'string') return value.length;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value).length;
  return 0;
}

function emptyWouldMatchIf(): TronClassIdentityWouldMatchIf {
  return {
    stringifyInt: false,
    skipNonCanonical: false,
    stripS: false,
    stripPuEduTw: false,
    nfkc: false,
    o365st: false,
    studentNoStripEnds: false,
  };
}

function emptyShape(requestedAccount: string, typedCanonicalLength = 0): TronClassIdentityLoginShape {
  return {
    loginKeys: [],
    loginValueTypes: {},
    loginValueLengths: {},
    nestedUserPresent: false,
    loginAliasPresent: false,
    canonicalizableCount: 0,
    matchingCount: 0,
    conflictCount: 0,
    alternateConflictCount: 0,
    skippedNonCanonicalCount: 0,
    unreadableCount: 0,
    wouldMatchIf: emptyWouldMatchIf(),
    typedLength: typeof requestedAccount === 'string' ? requestedAccount.length : 0,
    typedCanonicalLength,
    schoolMailboxPresent: false,
    schoolMailboxMatched: false,
    matchedBySchoolMailbox: false,
    typedDigitsAreSuffix: false,
    typedDigitsArePrefix: false,
    typedDigitsAreSubstring: false,
    typedDigitsAreStudentNoStripEnds: false,
    distinctStudentNumberCount: 0,
  };
}

/**
 * Reads only the exact school mailbox. It can add a match for the sign-in account.
 * Exact login fields (canonical === typed account) still stand on their own.
 * An inferred 學號↔短帳號 match does not override a present school mailbox.
 */
function inspectSchoolMailbox(
  profile: Record<string, unknown>, nested: Record<string, unknown> | null,
  account: string, canonicalize: (value: string) => string | null,
): { present: boolean; matched: boolean; conflict: boolean } {
  let present = false;
  let matched = false;
  let conflict = false;
  for (const source of [profile, nested]) {
    if (!source || !Object.hasOwn(source, 'email')) continue;
    const value = source.email;
    if (typeof value !== 'string' || value.length > 128) continue;
    const mailbox = SCHOOL_MAILBOX.exec(value.trim().toLowerCase());
    if (!mailbox) continue;
    const canonical = canonicalize(mailbox[1]!);
    if (canonical === null) continue;
    present = true;
    if (canonical === account) matched = true;
    else conflict = true;
  }
  return { present, matched, conflict };
}

function hasNonEmptyLoginAlias(
  profile: Record<string, unknown>, nested: Record<string, unknown> | null,
): boolean {
  for (const source of [profile, nested]) {
    if (!source || !Object.hasOwn(source, 'login')) continue;
    const value = source.login;
    if (value !== null && value !== '') return true;
  }
  return false;
}

function collectLoginFields(
  profile: Record<string, unknown>, nested: Record<string, unknown> | null,
): CollectedLoginField[] {
  const fields: CollectedLoginField[] = [];
  const sources: Array<{ source: Record<string, unknown>; prefix: string }> = [
    { source: profile, prefix: '' },
  ];
  if (nested) sources.push({ source: nested, prefix: 'user.' });
  for (const { source, prefix } of sources) {
    for (const name of LOGIN_FIELDS) {
      if (!Object.hasOwn(source, name)) continue;
      const value = source[name];
      if (value === null || value === '') continue;
      fields.push({ key: `${prefix}${name}`, value });
    }
  }
  return fields;
}

/**
 * A spelling the path's canonicalizer cannot read (an o365st address, or a staff account on the
 * student path) may still name another PU person. It can only reveal that conflict: it never
 * counts as a match, so it cannot stand in for the login identifier.
 */
function conflictsAsAlternateIdentity(key: string, text: string, account: string): boolean {
  const lowered = text.trim().toLowerCase();
  const schoolAddress = PU_ADDRESS.test(lowered);
  const local = lowered.replace(PU_ADDRESS, '');
  if (!local || local.includes('@')) return false;
  const student = canonicalizePuStudentId(local);
  if (student) return !puLoginIdentifiersAgree(account, student);
  const field = key.startsWith('user.') ? key.slice('user.'.length) : key;
  if (!schoolAddress && !EXPLICIT_LOGIN_FIELDS.has(field)) return false;
  return isPuTeacherAccount(local) && local !== account;
}

function failClosedMatch(
  fields: CollectedLoginField[],
  account: string,
  canonicalize: (value: string) => string | null,
  textOf: (value: unknown) => string | null,
  options: {
    skipNonCanonical: boolean;
    rewrite?: (text: string) => string;
    identifiersAgree?: (account: string, canonical: string) => boolean;
  },
): boolean {
  const agree = options.identifiersAgree ?? ((wanted: string, canonical: string) => wanted === canonical);
  let present = false;
  let matched = true;
  const canonicals: string[] = [];
  for (const field of fields) {
    const raw = textOf(field.value);
    if (raw === null) {
      present = true;
      matched = false;
      continue;
    }
    const text = options.rewrite ? options.rewrite(raw) : raw;
    const canonical = canonicalize(text);
    if (canonical === null) {
      if (options.skipNonCanonical && !conflictsAsAlternateIdentity(field.key, raw, account)) continue;
      present = true;
      matched = false;
      continue;
    }
    present = true;
    canonicals.push(canonical);
    if (!agree(account, canonical)) matched = false;
  }
  return present && matched && puDistinctStudentNumberCount(canonicals) <= 1;
}

function emptyDigitRelation() {
  return {
    typedDigitsAreSuffix: false,
    typedDigitsArePrefix: false,
    typedDigitsAreSubstring: false,
    typedDigitsAreStudentNoStripEnds: false,
  };
}

/** Booleans only: never return the digit strings themselves. */
function digitRelation(account: string, canonical: string) {
  if (!/^[0-9]+$/.test(account) || !/^[0-9]+$/.test(canonical)) return emptyDigitRelation();
  const [shorter, longer] = account.length <= canonical.length ? [account, canonical] : [canonical, account];
  return {
    typedDigitsAreSuffix: longer.length > shorter.length && longer.endsWith(shorter),
    typedDigitsArePrefix: longer.length > shorter.length && longer.startsWith(shorter),
    typedDigitsAreSubstring: longer.length > shorter.length && longer.includes(shorter),
    typedDigitsAreStudentNoStripEnds: puLoginIdentifiersAgree(account, canonical) && account !== canonical,
  };
}

function mergeDigitRelation(
  current: ReturnType<typeof emptyDigitRelation>,
  next: ReturnType<typeof emptyDigitRelation>,
) {
  return {
    typedDigitsAreSuffix: current.typedDigitsAreSuffix || next.typedDigitsAreSuffix,
    typedDigitsArePrefix: current.typedDigitsArePrefix || next.typedDigitsArePrefix,
    typedDigitsAreSubstring: current.typedDigitsAreSubstring || next.typedDigitsAreSubstring,
    typedDigitsAreStudentNoStripEnds:
      current.typedDigitsAreStudentNoStripEnds || next.typedDigitsAreStudentNoStripEnds,
  };
}

function inspectProfileLogin(
  profile: Record<string, unknown>, nested: Record<string, unknown> | null,
  account: string, canonicalize: (value: string) => string | null,
  requestedAccount: string,
): { loginFieldPresent: boolean; loginMatched: boolean } & TronClassIdentityLoginShape {
  const fields = collectLoginFields(profile, nested);
  const loginValueTypes: Record<string, TronClassLoginValueType> = {};
  const loginValueLengths: Record<string, number> = {};
  let loginFieldPresent = false;
  let loginMatched = true;
  let canonicalizableCount = 0;
  let matchingCount = 0;
  let conflictCount = 0;
  let alternateConflictCount = 0;
  let skippedNonCanonicalCount = 0;
  let unreadableCount = 0;
  const conflicting: Array<{ key: string; length: number }> = [];
  let relation = emptyDigitRelation();
  const canonicals: string[] = [];
  let exactMatchCount = 0;
  let inferredMatchCount = 0;
  for (const field of fields) {
    loginValueTypes[field.key] = loginValueType(field.value);
    loginValueLengths[field.key] = loginValueLength(field.value);
    const text = loginFieldText(field.value);
    if (text === null) {
      loginFieldPresent = true;
      loginMatched = false;
      unreadableCount += 1;
      continue;
    }
    const canonical = canonicalize(text);
    if (canonical === null) {
      if (conflictsAsAlternateIdentity(field.key, text, account)) {
        conflictCount += 1;
        alternateConflictCount += 1;
        loginMatched = false;
      } else {
        skippedNonCanonicalCount += 1;
      }
      continue;
    }
    loginFieldPresent = true;
    canonicalizableCount += 1;
    canonicals.push(canonical);
    relation = mergeDigitRelation(relation, digitRelation(account, canonical));
    if (canonical === account) {
      matchingCount += 1;
      exactMatchCount += 1;
    } else if (puLoginIdentifiersAgree(account, canonical)) {
      matchingCount += 1;
      inferredMatchCount += 1;
    } else {
      conflictCount += 1;
      conflicting.push({ key: field.key, length: canonical.length });
      loginMatched = false;
    }
  }
  const distinctStudentNumberCount = puDistinctStudentNumberCount(canonicals);
  if (distinctStudentNumberCount > 1) {
    conflictCount += 1;
    loginMatched = false;
  }
  const mailbox = inspectSchoolMailbox(profile, nested, account, canonicalize);
  const inferredOnly = loginMatched && inferredMatchCount > 0 && exactMatchCount === 0;
  if (inferredOnly && mailbox.present && (!mailbox.matched || mailbox.conflict)) {
    conflictCount += 1;
    loginMatched = false;
  }
  // The school mailbox may stand in only for a differing student number: every other login
  // field must still match, nothing may be unreadable, and no o365st/staff alias may conflict.
  // Two distinct full student numbers still reject; a mailbox cannot choose among them.
  const matchedBySchoolMailbox = distinctStudentNumberCount <= 1 && !loginMatched && loginFieldPresent &&
    mailbox.matched && !mailbox.conflict && unreadableCount === 0 && alternateConflictCount === 0 &&
    conflicting.length > 0 &&
    conflicting.every((field) => STUDENT_NUMBER_FIELDS.has(field.key) && field.length !== account.length);
  return {
    loginFieldPresent,
    loginMatched: loginFieldPresent && (loginMatched || matchedBySchoolMailbox),
    loginKeys: fields.map((field) => field.key),
    loginValueTypes,
    loginValueLengths,
    nestedUserPresent: nested !== null,
    loginAliasPresent: hasNonEmptyLoginAlias(profile, nested),
    canonicalizableCount,
    matchingCount,
    conflictCount,
    alternateConflictCount,
    skippedNonCanonicalCount,
    unreadableCount,
    wouldMatchIf: {
      stringifyInt: failClosedMatch(fields, account, canonicalize, loginFieldText, { skipNonCanonical: false }),
      skipNonCanonical: failClosedMatch(
        fields, account, canonicalize, stringLoginFieldText, { skipNonCanonical: true },
      ),
      stripS: failClosedMatch(fields, account, canonicalize, loginFieldText, {
        skipNonCanonical: true,
        rewrite: (text) => text.replace(/^[sS](?=\d)/, ''),
      }),
      stripPuEduTw: failClosedMatch(fields, account, canonicalize, loginFieldText, {
        skipNonCanonical: true,
        rewrite: (text) => text.replace(/@pu\.edu\.tw$/i, ''),
      }),
      nfkc: failClosedMatch(fields, account, canonicalize, loginFieldText, {
        skipNonCanonical: true,
        rewrite: (text) => text.normalize('NFKC'),
      }),
      o365st: failClosedMatch(fields, account, canonicalize, loginFieldText, {
        skipNonCanonical: true,
        rewrite: (text) => text.replace(/@o365st\.pu\.edu\.tw$/i, ''),
      }),
      studentNoStripEnds: failClosedMatch(fields, account, canonicalize, loginFieldText, {
        skipNonCanonical: true,
        identifiersAgree: puLoginIdentifiersAgree,
      }),
    },
    typedLength: requestedAccount.length,
    typedCanonicalLength: account.length,
    schoolMailboxPresent: mailbox.present,
    schoolMailboxMatched: mailbox.matched,
    matchedBySchoolMailbox,
    ...relation,
    distinctStudentNumberCount,
  };
}

function matchesProfileLogin(
  profile: Record<string, unknown>, nested: Record<string, unknown> | null,
  account: string, canonicalize: (value: string) => string | null,
): boolean {
  const inspected = inspectProfileLogin(profile, nested, account, canonicalize, account);
  return inspected.loginFieldPresent && inspected.loginMatched;
}

/** Shape and booleans only: never include profile values, account, or cookies. */
export function campusIdentityEvidenceLogFields(
  inspection: TronClassIdentityEvidenceInspection,
): TronClassIdentityEvidenceInspection {
  return {
    hasId: inspection.hasId,
    loginFieldPresent: inspection.loginFieldPresent,
    loginMatched: inspection.loginMatched,
    loginKeys: inspection.loginKeys,
    loginValueTypes: inspection.loginValueTypes,
    loginValueLengths: inspection.loginValueLengths,
    nestedUserPresent: inspection.nestedUserPresent,
    loginAliasPresent: inspection.loginAliasPresent,
    canonicalizableCount: inspection.canonicalizableCount,
    matchingCount: inspection.matchingCount,
    conflictCount: inspection.conflictCount,
    alternateConflictCount: inspection.alternateConflictCount,
    skippedNonCanonicalCount: inspection.skippedNonCanonicalCount,
    unreadableCount: inspection.unreadableCount,
    wouldMatchIf: inspection.wouldMatchIf,
    typedLength: inspection.typedLength,
    typedCanonicalLength: inspection.typedCanonicalLength,
    schoolMailboxPresent: inspection.schoolMailboxPresent,
    schoolMailboxMatched: inspection.schoolMailboxMatched,
    matchedBySchoolMailbox: inspection.matchedBySchoolMailbox,
    typedDigitsAreSuffix: inspection.typedDigitsAreSuffix,
    typedDigitsArePrefix: inspection.typedDigitsArePrefix,
    typedDigitsAreSubstring: inspection.typedDigitsAreSubstring,
    typedDigitsAreStudentNoStripEnds: inspection.typedDigitsAreStudentNoStripEnds,
    distinctStudentNumberCount: inspection.distinctStudentNumberCount,
  };
}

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
  const empty = {
    hasId: false, loginFieldPresent: false, loginMatched: false, ...emptyShape(requestedAccount),
  };
  const profile = record(body);
  if (!profile || typeof requestedAccount !== 'string' || requestedAccount.length > 128) return empty;
  const account = canonicalize(requestedAccount);
  if (!account) return { ...empty, typedLength: requestedAccount.length };
  const id = Object.hasOwn(profile, 'id') ? profile.id : undefined;
  const hasId = typeof id === 'number' && Number.isSafeInteger(id) && id > 0;
  const nested = Object.hasOwn(profile, 'user') ? record(profile.user) : null;
  if (Object.hasOwn(profile, 'user') && profile.user !== null && !nested) {
    return {
      hasId, loginFieldPresent: false, loginMatched: false,
      ...emptyShape(requestedAccount, account.length),
      nestedUserPresent: true,
      loginAliasPresent: hasNonEmptyLoginAlias(profile, null),
    };
  }
  const login = inspectProfileLogin(profile, nested, account, canonicalize, requestedAccount);
  return { hasId, ...login };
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
