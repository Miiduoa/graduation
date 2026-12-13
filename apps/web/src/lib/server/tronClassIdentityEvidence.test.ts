import { expect, it } from 'vitest';
import {
  campusIdentityEvidenceLogFields,
  inspectTronClassCampusIdentityEvidence,
  matchesTronClassCampusProfileLogin,
  parseTronClassCampusIdentityEvidence as campus,
  parseTronClassStudentIdentityEvidence as parse,
  type TronClassIdentityEvidenceInspection,
} from './tronClassIdentityEvidence';

const valid = { id: 44, login_name: 's1234567', role: 'teacher', email: 'fixture@example.test' };
const identity = { schoolId: 'pu', source: 'authenticated-profile', issuer: 'https://tronclass.pu.edu.tw', subject: '44' } as const;

function identityFlags(inspection: TronClassIdentityEvidenceInspection) {
  return {
    hasId: inspection.hasId,
    loginFieldPresent: inspection.loginFieldPresent,
    loginMatched: inspection.loginMatched,
  };
}

function leakPattern(account: string) {
  return new RegExp(
    `${account}|s1234567|1234567@pu\\.edu\\.tw|s1234567@o365st\\.pu\\.edu\\.tw|fixture@example\\.test|測試同學|session=`,
    'i',
  );
}

it('projects only a tenant-scoped numeric profile subject, never roles or input identifiers', () => {
  expect(parse(valid, '1234567@pu.edu.tw')).toEqual({
    schoolId: 'pu', source: 'authenticated-profile',
    issuer: 'https://tronclass.pu.edu.tw', subject: '44',
  });
});
it.each([
  { ...valid, id: '44' },
  { ...valid, id: 0 },
  { ...valid, id: -1 },
  { ...valid, id: 1.5 },
  { ...valid, id: Number.MAX_SAFE_INTEGER + 1 },
  { ...valid, id: undefined, user_id: 44 },
  { ...valid, user_id: 45 },
  { ...valid, user: { id: 45 } },
  { ...valid, login_name: 's1234568' },
  { ...valid, user_name: 's1234568' },
  { ...valid, user_no: 's1234568' },
  { ...valid, user: { user_no: 's1234568' } },
  { ...valid, user: { login_name: 's1234568' } },
  { id: 44, email: 's1234567@pu.edu.tw' },
  { id: 44, login_name: ['s1234567'] },
  { id: 44, login_name: 's1234567@other.example' },
  null, [], 'profile',
])('rejects insufficient or conflicting profile evidence (%o)', (profile) => {
  expect(parse(profile, 's1234567')).toBeNull();
});
it('never treats the submitted account as the subject', () => {
  expect(parse({ ...valid, id: 45 }, 's1234567')?.subject).toBe('45');
  expect(parse(valid, 'teacher')).toBeNull();
  expect(parse(valid, 's1234568')).toBeNull();
});

it('accepts supported PU person identifiers without inferring student or teacher membership', () => {
  expect(campus({ id: 57, login_name: 'CHANGYI@PU.EDU.TW', user: { id: 57, user_name: 'changyi' }, role: 'teacher' }, ' changyi '))
    .toEqual({ schoolId: 'pu', source: 'authenticated-profile', issuer: 'https://tronclass.pu.edu.tw', subject: '57' });
  expect(campus({ id: 44, login_name: 's1234567' }, '1234567@pu.edu.tw')).toEqual(parse(valid, 's1234567'));
  expect(parse({ id: 57, login_name: 'changyi' }, 'changyi')).toBeNull();
});

it('accepts a matching nested login identifier from the CAS profile shape', () => {
  expect(parse({ id: 44, user: { login_name: 's1234567' } }, 's1234567')).toEqual({
    schoolId: 'pu', source: 'authenticated-profile',
    issuer: 'https://tronclass.pu.edu.tw', subject: '44',
  });
  expect(parse({ id: 44, login_name: '', user: { user_no: 's1234567' } }, '1234567@pu.edu.tw'))
    .toEqual(parse(valid, 's1234567'));
  expect(campus({ id: 57, user: { login_name: 'changyi', id: 57 } }, 'CHANGYI@PU.EDU.TW'))
    .toEqual({ schoolId: 'pu', source: 'authenticated-profile', issuer: 'https://tronclass.pu.edu.tw', subject: '57' });
  expect(campus({ id: 42, user: { userName: 's412345678@pu.edu.tw' } }, '412345678'))
    .toEqual({ schoolId: 'pu', source: 'authenticated-profile', issuer: 'https://tronclass.pu.edu.tw', subject: '42' });
});

it('reports identity inspection booleans without exposing profile values', () => {
  expect(identityFlags(inspectTronClassCampusIdentityEvidence(
    { id: 44, user: { login_name: 's1234567' } }, 'S1234567@PU.EDU.TW',
  ))).toEqual({ hasId: true, loginFieldPresent: true, loginMatched: true });
  expect(identityFlags(inspectTronClassCampusIdentityEvidence(
    { id: 44, user: { login_name: 'other' } }, 's1234567',
  ))).toEqual({ hasId: true, loginFieldPresent: true, loginMatched: false });
  expect(identityFlags(inspectTronClassCampusIdentityEvidence(
    { id: 44, email: 's1234567@pu.edu.tw' }, 's1234567',
  ))).toEqual({ hasId: true, loginFieldPresent: false, loginMatched: false });
  expect(identityFlags(inspectTronClassCampusIdentityEvidence(
    { id: '44', login_name: 's1234567' }, 's1234567',
  ))).toEqual({ hasId: false, loginFieldPresent: true, loginMatched: true });
  for (const [profile, account] of [
    [{ id: 44, user: { login_name: 's1234567' } }, 'S1234567@PU.EDU.TW'],
    [{ id: 44, user: { login_name: 'other' } }, 's1234567'],
    [{ id: 44, email: 's1234567@pu.edu.tw' }, 's1234567'],
    [{ id: '44', login_name: 's1234567' }, 's1234567'],
  ] as const) {
    expect(JSON.stringify(inspectTronClassCampusIdentityEvidence(profile, account)))
      .not.toMatch(leakPattern(account));
  }
});

it('accepts a matching numeric user_no as the same student identifier', () => {
  expect(parse({ id: 44, user_no: 1234567 }, 's1234567')).toEqual(identity);
  expect(parse({ id: 44, user_no: 1234567 }, '1234567@pu.edu.tw')).toEqual(identity);
  expect(campus({ id: 44, user_no: 1234567 }, 's1234567')).toEqual(identity);
  expect(parse({ id: 44, login_name: 's1234567', user_no: 1234567 }, 's1234567')).toEqual(identity);
});

it('skips a display name beside a matching login identifier', () => {
  expect(parse({ id: 44, login_name: 's1234567', user_name: '測試同學' }, 's1234567')).toEqual(identity);
  expect(campus({ id: 44, login_name: 's1234567', user_name: '測試同學' }, '1234567@pu.edu.tw'))
    .toEqual(identity);
});

it('skips an o365st login_name when another canonicalizable field matches', () => {
  expect(parse(
    { id: 44, login_name: 's1234567@o365st.pu.edu.tw', user_no: '1234567' }, 's1234567',
  )).toEqual(identity);
});

it('still rejects two canonicalizable login fields that disagree', () => {
  expect(parse({ id: 44, login_name: 's1234567', user_no: 's1234568' }, 's1234567')).toBeNull();
  expect(campus({ id: 44, login_name: 's1234567', user_no: 's1234568' }, 's1234567')).toBeNull();
});

it('still rejects email-only, array, and non-integer login fields', () => {
  expect(parse({ id: 44, email: 's1234567@pu.edu.tw' }, 's1234567')).toBeNull();
  expect(parse({ id: 44, login_name: ['s1234567'] }, 's1234567')).toBeNull();
  expect(parse({ id: 44, user_no: 12.5 }, 's1234567')).toBeNull();
  expect(parse({ id: 44, user_no: { id: 's1234567' } }, 's1234567')).toBeNull();
  expect(inspectTronClassCampusIdentityEvidence(
    { id: 44, login_name: ['s1234567'] }, 's1234567',
  )).toMatchObject({
    loginFieldPresent: true, loginMatched: false, unreadableCount: 1, canonicalizableCount: 0,
  });
});

it('does not accept an o365st field as the only login identifier', () => {
  expect(parse({ id: 44, login_name: 's1234567@o365st.pu.edu.tw' }, 's1234567')).toBeNull();
  expect(identityFlags(inspectTronClassCampusIdentityEvidence(
    { id: 44, login_name: 's1234567@o365st.pu.edu.tw' }, 's1234567',
  ))).toEqual({ hasId: true, loginFieldPresent: false, loginMatched: false });
});

it.each([
  { id: 44, login_name: 's1234568@o365st.pu.edu.tw', user_no: '1234567' },
  { id: 44, login_name: '1234568@O365ST.PU.EDU.TW', user_no: 1234567 },
  { id: 44, user: { user_name: 's1234568@o365st.pu.edu.tw', user_no: 1234567 } },
])('rejects an o365st address naming another student even beside a matching field (%j)', (profile) => {
  expect(parse(profile, 's1234567')).toBeNull();
  expect(campus(profile, 's1234567')).toBeNull();
});

it.each([
  { id: 44, login_name: 'test.teacher', user_no: 1234567 },
  { id: 44, user: { login_name: 'test.teacher@pu.edu.tw', user_no: '1234567' } },
  { id: 44, login_name: 'test.teacher@o365st.pu.edu.tw', user_no: '1234567' },
  { id: 44, user_name: 'test.teacher@pu.edu.tw', user_no: '1234567' },
])('rejects a staff account the student path cannot canonicalize but can recognize (%j)', (profile) => {
  expect(parse(profile, 's1234567')).toBeNull();
});

it('keeps an English display name in user_name compatible on the student path', () => {
  expect(parse({ id: 44, user_no: 1234567, user_name: 'Alex' }, 's1234567')).toEqual(identity);
  expect(parse({ id: 44, login_name: 's1234567', user: { userName: 'Alex Chen' } }, 's1234567'))
    .toEqual(identity);
});

it('uses a same-account o365st address only as a non-conflict, never as the match', () => {
  expect(parse({ id: 44, login_name: 'S1234567@O365ST.PU.EDU.TW', user_no: 1234567 }, '1234567@pu.edu.tw'))
    .toEqual(identity);
  expect(campus({ id: 44, login_name: '1234567@o365st.pu.edu.tw', user_no: '1234567' }, 's1234567'))
    .toEqual(identity);
  expect(parse({ id: 44, login_name: 's1234567@o365st.pu.edu.tw', user_name: 'Alex' }, 's1234567')).toBeNull();
});

it('reports an alternate-spelling conflict by count only', () => {
  const inspection = inspectTronClassCampusIdentityEvidence(
    { id: 44, login_name: 's1234568@o365st.pu.edu.tw', user_no: 1234567 }, 's1234567',
  );
  expect(identityFlags(inspection)).toEqual({ hasId: true, loginFieldPresent: true, loginMatched: false });
  expect(inspection).toMatchObject({
    canonicalizableCount: 1,
    matchingCount: 1,
    conflictCount: 1,
    alternateConflictCount: 1,
    skippedNonCanonicalCount: 0,
  });
  expect(JSON.stringify(campusIdentityEvidenceLogFields(inspection)))
    .not.toMatch(/s1234568|1234567|@/i);
});

it('reports numeric user_no shape without the student id itself', () => {
  const inspection = inspectTronClassCampusIdentityEvidence(
    { id: 44, user_no: 1234567, login: 's1234567' }, 's1234567',
  );
  expect(identityFlags(inspection)).toEqual({ hasId: true, loginFieldPresent: true, loginMatched: true });
  expect(inspection).toMatchObject({
    loginKeys: ['user_no'],
    loginValueTypes: { user_no: 'number' },
    loginValueLengths: { user_no: 7 },
    nestedUserPresent: false,
    loginAliasPresent: true,
    canonicalizableCount: 1,
    matchingCount: 1,
    conflictCount: 0,
    skippedNonCanonicalCount: 0,
    unreadableCount: 0,
    wouldMatchIf: {
      stringifyInt: true,
      skipNonCanonical: false,
      stripS: true,
      stripPuEduTw: true,
      nfkc: true,
      o365st: true,
    },
    typedLength: 8,
    typedCanonicalLength: 7,
  });
  expect(JSON.stringify(campusIdentityEvidenceLogFields(inspection))).not.toMatch(leakPattern('s1234567'));
});

it('reports a skipped display name beside a matching login', () => {
  const inspection = inspectTronClassCampusIdentityEvidence(
    { id: 44, login_name: 's1234567', user_name: '測試同學' }, 's1234567',
  );
  expect(identityFlags(inspection)).toEqual({ hasId: true, loginFieldPresent: true, loginMatched: true });
  expect(inspection).toMatchObject({
    skippedNonCanonicalCount: 1,
    canonicalizableCount: 1,
    matchingCount: 1,
    wouldMatchIf: {
      stringifyInt: false,
      skipNonCanonical: true,
      stripS: true,
      stripPuEduTw: true,
      nfkc: true,
      o365st: true,
    },
  });
  expect(JSON.stringify(inspection)).not.toMatch(leakPattern('s1234567'));
});

it('reports o365st-only login as unmatched while noting that rewrite would match', () => {
  const inspection = inspectTronClassCampusIdentityEvidence(
    { id: 44, login_name: 's1234567@o365st.pu.edu.tw' }, 's1234567',
  );
  expect(identityFlags(inspection)).toEqual({ hasId: true, loginFieldPresent: false, loginMatched: false });
  expect(inspection).toMatchObject({
    loginKeys: ['login_name'],
    skippedNonCanonicalCount: 1,
    canonicalizableCount: 0,
    wouldMatchIf: {
      stringifyInt: false,
      skipNonCanonical: false,
      stripS: false,
      stripPuEduTw: false,
      nfkc: false,
      o365st: true,
    },
  });
  expect(JSON.stringify(inspection)).not.toMatch(leakPattern('s1234567'));
});

it('reports conflicting canonicalizable fields without writing either identifier', () => {
  const inspection = inspectTronClassCampusIdentityEvidence(
    { id: 44, login_name: 's1234567', user_no: 's1234568', email: 's1234567@pu.edu.tw' },
    's1234567',
  );
  expect(identityFlags(inspection)).toEqual({ hasId: true, loginFieldPresent: true, loginMatched: false });
  expect(inspection).toMatchObject({
    loginKeys: ['login_name', 'user_no'],
    canonicalizableCount: 2,
    matchingCount: 1,
    conflictCount: 1,
  });
  expect(JSON.stringify(campusIdentityEvidenceLogFields(inspection))).not.toMatch(leakPattern('s1234567'));
});

it.each([
  { id: 57, email: 'changyi@pu.edu.tw' },
  { id: 57, login_name: 'another' },
  { id: 57, login_name: 'changyi@other.example' },
  { id: 57, login_name: 'changyi', user: { user_name: 'another' } },
  { id: 57, login_name: 'changyi', user_id: 58 },
  { id: 57, user: { login_name: 'another' } },
])('requires matching explicit person login aliases and an authenticated numeric id (%o)', (profile) => {
  expect(campus(profile, 'changyi')).toBeNull();
});

it.each(['changyi@other.example', 'changyi@o365.pu.edu.tw', 'a', '', 'a/b', 'c'.repeat(129)])(
  'rejects unsupported PU person account syntax %s', (account) => {
    expect(campus({ id: 57, login_name: account }, account)).toBeNull();
  },
);

it('accepts a 9-digit student-number user_no bound to the typed s-account by stripping head and tail', () => {
  expect(parse({ id: 44, user_no: '176543219' }, 's7654321')).toEqual({
    schoolId: 'pu', source: 'authenticated-profile',
    issuer: 'https://tronclass.pu.edu.tw', subject: '44',
  });
  expect(campus({ id: 44, user_no: 176543219 }, 's7654321')).toEqual({
    schoolId: 'pu', source: 'authenticated-profile',
    issuer: 'https://tronclass.pu.edu.tw', subject: '44',
  });
  expect(parse({ id: 44, login_name: 's7654321', user_no: '176543219' }, 's7654321'))
    .toEqual(parse({ id: 44, user_no: '176543219' }, 's7654321'));
  expect(campus({ id: 44, user_no: '1876543210' }, 's87654321')).toEqual({
    schoolId: 'pu', source: 'authenticated-profile',
    issuer: 'https://tronclass.pu.edu.tw', subject: '44',
  });
  expect(parse({ id: 44, user_no: '7654321' }, '176543219')).toEqual({
    schoolId: 'pu', source: 'authenticated-profile',
    issuer: 'https://tronclass.pu.edu.tw', subject: '44',
  });
});

it('still rejects a 9-digit user_no that is only a suffix, prefix, or different middle', () => {
  expect(parse({ id: 44, user_no: '117654321' }, 's7654321')).toBeNull();
  expect(parse({ id: 44, user_no: '765432199' }, 's7654321')).toBeNull();
  expect(parse({ id: 44, user_no: '176543229' }, 's7654321')).toBeNull();
  expect(campus({ id: 44, user_no: '176543229' }, 's7654321')).toBeNull();
});

it('still rejects a matching student number beside a conflicting account login', () => {
  expect(parse({ id: 44, login_name: 's7654322', user_no: '176543219' }, 's7654321')).toBeNull();
  expect(campus({ id: 44, login_name: 's7654322', user_no: '176543219' }, 's7654321')).toBeNull();
  expect(parse({ id: 44, login_name: 'test.teacher', user_no: '176543219' }, 's7654321')).toBeNull();
});

it('does not let a strip-ends user_no override a school mailbox for another account', () => {
  expect(campus(
    { id: 44, user_no: '176543219', email: 's7654322@pu.edu.tw' }, 's7654321',
  )).toBeNull();
  expect(parse(
    { id: 44, user_no: '176543219', email: 's7654322@pu.edu.tw' }, 's7654321',
  )).toBeNull();
  expect(campus(
    { id: 44, user_no: '176543219', user: { email: 's7654322@pu.edu.tw' } }, 's7654321',
  )).toBeNull();
  expect(campus({
    id: 44, user_no: '176543219',
    email: 's7654321@pu.edu.tw', user: { email: 's7654322@pu.edu.tw' },
  }, 's7654321')).toBeNull();
});

it('still accepts strip-ends when the school mailbox names the typed account, or when there is no mailbox', () => {
  expect(campus(
    { id: 44, user_no: '176543219', email: 's7654321@pu.edu.tw' }, 's7654321',
  )).toEqual(identity);
  expect(campus({ id: 44, user_no: '176543219' }, 's7654321')).toEqual(identity);
  expect(campus(
    { id: 44, login_name: 's7654321', user_no: '176543219', email: 's7654322@pu.edu.tw' }, 's7654321',
  )).toEqual(identity);
});

it('reports student-number vs s-account shape without writing either identifier', () => {
  const inspection = inspectTronClassCampusIdentityEvidence(
    { id: 44, user_no: '176543219' }, 's7654321',
  );
  expect(identityFlags(inspection)).toEqual({ hasId: true, loginFieldPresent: true, loginMatched: true });
  expect(inspection).toMatchObject({
    loginKeys: ['user_no'],
    loginValueTypes: { user_no: 'string' },
    loginValueLengths: { user_no: 9 },
    canonicalizableCount: 1,
    matchingCount: 1,
    conflictCount: 0,
    typedLength: 8,
    typedCanonicalLength: 7,
    typedDigitsAreSuffix: false,
    typedDigitsArePrefix: false,
    typedDigitsAreSubstring: true,
    typedDigitsAreStudentNoStripEnds: true,
    distinctStudentNumberCount: 1,
    wouldMatchIf: {
      stringifyInt: false,
      studentNoStripEnds: true,
    },
  });
  expect(JSON.stringify(campusIdentityEvidenceLogFields(inspection)))
    .not.toMatch(/176543219|7654321|s7654321/i);
});

it('reports a strip-ends match vetoed by a conflicting school mailbox without writing identifiers', () => {
  const inspection = inspectTronClassCampusIdentityEvidence(
    { id: 44, user_no: '176543219', email: 's7654322@pu.edu.tw' }, 's7654321',
  );
  expect(identityFlags(inspection)).toEqual({ hasId: true, loginFieldPresent: true, loginMatched: false });
  expect(inspection).toMatchObject({
    matchingCount: 1,
    conflictCount: 1,
    schoolMailboxPresent: true,
    schoolMailboxMatched: false,
    matchedBySchoolMailbox: false,
    typedDigitsAreStudentNoStripEnds: true,
    wouldMatchIf: { studentNoStripEnds: true },
  });
  expect(JSON.stringify(campusIdentityEvidenceLogFields(inspection)))
    .not.toMatch(/176543219|7654321|s7654321|s7654322/i);
});

it('reports suffix-only and prefix-only student numbers as unmatched conflicts', () => {
  const suffix = inspectTronClassCampusIdentityEvidence({ id: 44, user_no: '117654321' }, 's7654321');
  const prefix = inspectTronClassCampusIdentityEvidence({ id: 44, user_no: '765432199' }, 's7654321');
  expect(identityFlags(suffix)).toEqual({ hasId: true, loginFieldPresent: true, loginMatched: false });
  expect(suffix).toMatchObject({
    conflictCount: 1,
    matchingCount: 0,
    typedDigitsAreSuffix: true,
    typedDigitsArePrefix: false,
    typedDigitsAreSubstring: true,
    typedDigitsAreStudentNoStripEnds: false,
    wouldMatchIf: { studentNoStripEnds: false },
  });
  expect(prefix).toMatchObject({
    conflictCount: 1,
    typedDigitsAreSuffix: false,
    typedDigitsArePrefix: true,
    typedDigitsAreSubstring: true,
    typedDigitsAreStudentNoStripEnds: false,
  });
  expect(JSON.stringify(campusIdentityEvidenceLogFields(suffix)))
    .not.toMatch(/117654321|7654321|s7654321/i);
  expect(JSON.stringify(campusIdentityEvidenceLogFields(prefix)))
    .not.toMatch(/765432199|7654321/i);
});

it('rejects two full student numbers that both strip to the typed s-account', () => {
  expect(parse(
    { id: 44, user_no: '176543219', user: { user_no: '276543210' } }, 's7654321',
  )).toBeNull();
  expect(campus(
    { id: 44, user_no: '176543219', user: { user_no: '276543210' } }, 's7654321',
  )).toBeNull();
  expect(parse(
    { id: 44, login_name: 's7654321', user_no: '176543219', user: { user_no: '276543210' } }, 's7654321',
  )).toBeNull();
  expect(campus(
    { id: 44, user_no: '1876543210', user: { user_no: '2876543219' } }, 's87654321',
  )).toBeNull();
});

it('accepts the same full student number twice on one profile', () => {
  expect(parse(
    { id: 44, user_no: '176543219', user: { user_no: '176543219' } }, 's7654321',
  )).toEqual({
    schoolId: 'pu', source: 'authenticated-profile',
    issuer: 'https://tronclass.pu.edu.tw', subject: '44',
  });
  expect(campus(
    { id: 44, user_no: '1876543210', user: { user_no: '1876543210' } }, 's87654321',
  )).toEqual({
    schoolId: 'pu', source: 'authenticated-profile',
    issuer: 'https://tronclass.pu.edu.tw', subject: '44',
  });
});

it('reports distinct full student numbers without writing either identifier', () => {
  const inspection = inspectTronClassCampusIdentityEvidence(
    { id: 44, user_no: '176543219', user: { user_no: '276543210' } }, 's7654321',
  );
  expect(identityFlags(inspection)).toEqual({ hasId: true, loginFieldPresent: true, loginMatched: false });
  expect(inspection).toMatchObject({
    matchingCount: 2,
    conflictCount: 1,
    canonicalizableCount: 2,
    distinctStudentNumberCount: 2,
    typedLength: 8,
    typedCanonicalLength: 7,
    typedDigitsAreStudentNoStripEnds: true,
    wouldMatchIf: { studentNoStripEnds: false },
  });
  expect(JSON.stringify(campusIdentityEvidenceLogFields(inspection)))
    .not.toMatch(/176543219|276543210|7654321|s7654321/i);
});

it('rejects an invalid user object even alongside a matching compatibility login', () => {
  for (const user of [false, 's1234567', [{ login_name: 's1234567' }], new Date(0)]) {
    expect(matchesTronClassCampusProfileLogin({ ...valid, user }, 's1234567')).toBe(false);
  }
  expect(matchesTronClassCampusProfileLogin({ ...valid, user: null }, 's1234567')).toBe(true);
  expect(matchesTronClassCampusProfileLogin({ ...valid, user: { user_no: 's1234568' } }, 's1234567')).toBe(false);
});

// Shape seen on a real PU TronClass profile (values synthetic): user_no is the 9-digit student
// number, while the school sign-in account is the s-number in the school mailbox.
const puProfile = { id: 44, user_no: '411012345', email: 's1234567@pu.edu.tw', name: '測試同學', role: 'student' };

it('accepts the school mailbox account when only the student number differs', () => {
  for (const account of ['s1234567', 'S1234567', '1234567', 's1234567@pu.edu.tw']) {
    expect(campus(puProfile, account)).toEqual(identity);
    expect(parse(puProfile, account)).toEqual(identity);
  }
  expect(campus({ ...puProfile, email: ' S1234567@PU.EDU.TW ' }, 's1234567')).toEqual(identity);
  expect(campus({ id: 44, user: { user_no: '411012345', email: 's1234567@pu.edu.tw' } }, 's1234567'))
    .toEqual(identity);
  expect(matchesTronClassCampusProfileLogin(puProfile, 's1234567')).toBe(true);
});

it('still accepts the student number itself beside a different school mailbox', () => {
  expect(campus(puProfile, '411012345')).toEqual(identity);
  expect(campus(puProfile, 's411012345')).toEqual(identity);
  expect(inspectTronClassCampusIdentityEvidence(puProfile, '411012345'))
    .toMatchObject({ loginMatched: true, matchedBySchoolMailbox: false, conflictCount: 0 });
});

it('reports a school mailbox match by shape only', () => {
  const inspection = inspectTronClassCampusIdentityEvidence(puProfile, 's1234567');
  expect(inspection).toMatchObject({
    hasId: true, loginFieldPresent: true, loginMatched: true,
    conflictCount: 1, schoolMailboxPresent: true, schoolMailboxMatched: true, matchedBySchoolMailbox: true,
  });
  const logged = JSON.stringify(campusIdentityEvidenceLogFields(inspection));
  expect(logged).toContain('"matchedBySchoolMailbox":true');
  expect(logged).not.toMatch(leakPattern('s1234567'));
  expect(logged).not.toMatch(/411012345|測試同學/);
});

it('never lets the mailbox stand in for anything but a differing student number', () => {
  // Neither the student number nor the mailbox names this account.
  expect(campus(puProfile, 's7654321')).toBeNull();
  // A same-format student number for someone else is a different person, mailbox or not.
  expect(campus({ ...puProfile, user_no: '1234568' }, 's1234567')).toBeNull();
  expect(campus({ ...puProfile, user_no: 's1234568' }, 's1234567')).toBeNull();
  // Only the exact school domain counts.
  for (const email of [
    's1234567@o365st.pu.edu.tw', 's1234567@mail.pu.edu.tw', 's1234567@pu.edu.tw.example.test',
    's1234567@example.test', 's1234567', ['s1234567@pu.edu.tw'], `${'s'.repeat(130)}@pu.edu.tw`,
  ]) {
    expect(campus({ ...puProfile, email }, 's1234567')).toBeNull();
  }
  // A login column that names someone else still wins over the mailbox.
  expect(campus({ ...puProfile, login_name: 's7654321' }, 's1234567')).toBeNull();
  expect(campus({ ...puProfile, user: { userName: 's7654321' } }, 's1234567')).toBeNull();
  // Two mailboxes that disagree, an unreadable login field, or an o365st alias for another person.
  expect(campus({ ...puProfile, user: { email: 's7654321@pu.edu.tw' } }, 's1234567')).toBeNull();
  expect(campus({ ...puProfile, login_name: ['s1234567'] }, 's1234567')).toBeNull();
  expect(campus({ ...puProfile, login_name: 's7654321@o365st.pu.edu.tw' }, 's1234567')).toBeNull();
  // The mailbox is never a login field by itself, and never changes the subject.
  expect(campus({ id: 44, email: 's1234567@pu.edu.tw' }, 's1234567')).toBeNull();
  expect(campus({ ...puProfile, user_id: 45 }, 's1234567')).toBeNull();
  // Two full student numbers that both differ from the typed account: mailbox cannot pick one.
  expect(campus({
    id: 44, user_no: '411012345', user: { user_no: '411012346' }, email: 's1234567@pu.edu.tw',
  }, 's1234567')).toBeNull();
});
