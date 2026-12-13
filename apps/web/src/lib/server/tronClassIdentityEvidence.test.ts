import { expect, it } from 'vitest';
import {
  campusIdentityEvidenceLogFields,
  inspectTronClassProfileIdentity,
  parseTronClassProfileIdentity as parse,
} from './tronClassIdentityEvidence';

const identity = (subject: string) => ({
  schoolId: 'pu', source: 'authenticated-profile', issuer: 'https://tronclass.pu.edu.tw', subject,
}) as const;

// The real PU profile shape, pseudonymized: a numeric id, a 9-digit user_no and a
// school mailbox whose local part is neither the user_no nor a slice of it.
const puProfile = {
  id: 52741, user_no: '410123456', email: 's1098765@pu.edu.tw', name: '測試同學',
  role: 'student', roles: [{}], user_auth_externals: [],
};

it('takes the person from the TronClass profile id alone', () => {
  expect(parse(puProfile)).toEqual(identity('52741'));
  expect(parse({ id: 44 })).toEqual(identity('44'));
  expect(Object.isFrozen(parse({ id: 44 }))).toBe(true);
});

it('accepts any school account format because it never reads login fields', () => {
  for (const profile of [
    { id: 7, login_name: 'a.b-c' },
    { id: 7, user_no: 'D1234567890' },
    { id: 7, email: 'someone@another-school.example' },
    { id: 7, user_name: '王小明', user: { id: 7, login_name: '00123' } },
    { id: 7, user_no: 410123456, email: 's1098765@pu.edu.tw' },
  ]) {
    expect(parse(profile)).toEqual(identity('7'));
  }
});

it.each([
  { id: '44' },
  { id: 0 },
  { id: -1 },
  { id: 1.5 },
  { id: Number.MAX_SAFE_INTEGER + 1 },
  { user_id: 44 },
  { userId: 44 },
  { user: { id: 44 } },
  { login_name: 's1234567', email: 's1234567@pu.edu.tw' },
  null, [], 'profile', 44,
])('rejects a profile without its own positive integer id (%o)', (profile) => {
  expect(parse(profile)).toBeNull();
});

it.each([
  { id: 44, user_id: 45 },
  { id: 44, userId: '44' },
  { id: 44, user: { id: 45 } },
  { id: 44, user: { user_id: 45 } },
  { id: 44, user: { userId: 45 } },
])('rejects two different ids in one profile (%o)', (profile) => {
  expect(parse(profile)).toBeNull();
  expect(inspectTronClassProfileIdentity(profile)).toEqual({
    hasId: true, idAliasConflict: true, nestedUserMalformed: false,
  });
});

it('accepts id aliases that agree', () => {
  expect(parse({ id: 44, user_id: 44, userId: 44, user: { id: 44, user_id: 44 } })).toEqual(identity('44'));
  expect(parse({ id: 44, user: null })).toEqual(identity('44'));
});

it.each([
  { id: 44, user: 'someone' },
  { id: 44, user: ['someone'] },
  { id: 44, user: 45 },
])('rejects a malformed nested user (%o)', (profile) => {
  expect(parse(profile)).toBeNull();
  expect(inspectTronClassProfileIdentity(profile).nestedUserMalformed).toBe(true);
});

it('logs only shape booleans, never a profile value', () => {
  for (const profile of [puProfile, { id: 44, user_id: 45, email: 's1098765@pu.edu.tw' }, { user_no: '410123456' }, null]) {
    const fields = campusIdentityEvidenceLogFields(inspectTronClassProfileIdentity(profile));
    expect(Object.keys(fields).sort()).toEqual(['hasId', 'idAliasConflict', 'nestedUserMalformed']);
    expect(Object.values(fields).every(value => typeof value === 'boolean')).toBe(true);
    expect(JSON.stringify(fields)).not.toMatch(/52741|410123456|1098765|pu\.edu\.tw|測試同學/);
  }
  expect(inspectTronClassProfileIdentity({ user_no: '410123456' })).toEqual({
    hasId: false, idAliasConflict: false, nestedUserMalformed: false,
  });
});
