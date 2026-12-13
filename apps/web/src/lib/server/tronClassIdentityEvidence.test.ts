import { expect, it } from 'vitest';
import {
  inspectTronClassCampusIdentityEvidence,
  matchesTronClassCampusProfileLogin,
  parseTronClassCampusIdentityEvidence as campus,
  parseTronClassStudentIdentityEvidence as parse,
} from './tronClassIdentityEvidence';

const valid = { id: 44, login_name: 's1234567', role: 'teacher', email: 'fixture@example.test' };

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
  { id: 44, user_no: 1234567 },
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
  expect(inspectTronClassCampusIdentityEvidence(
    { id: 44, user: { login_name: 's1234567' } }, 'S1234567@PU.EDU.TW',
  )).toEqual({ hasId: true, loginFieldPresent: true, loginMatched: true });
  expect(inspectTronClassCampusIdentityEvidence(
    { id: 44, user: { login_name: 'other' } }, 's1234567',
  )).toEqual({ hasId: true, loginFieldPresent: true, loginMatched: false });
  expect(inspectTronClassCampusIdentityEvidence(
    { id: 44, email: 's1234567@pu.edu.tw' }, 's1234567',
  )).toEqual({ hasId: true, loginFieldPresent: false, loginMatched: false });
  expect(inspectTronClassCampusIdentityEvidence(
    { id: '44', login_name: 's1234567' }, 's1234567',
  )).toEqual({ hasId: false, loginFieldPresent: true, loginMatched: true });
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

it('rejects an invalid user object even alongside a matching compatibility login', () => {
  for (const user of [false, 's1234567', [{ login_name: 's1234567' }], new Date(0)]) {
    expect(matchesTronClassCampusProfileLogin({ ...valid, user }, 's1234567')).toBe(false);
  }
  expect(matchesTronClassCampusProfileLogin({ ...valid, user: null }, 's1234567')).toBe(true);
  expect(matchesTronClassCampusProfileLogin({ ...valid, user: { user_no: 's1234568' } }, 's1234567')).toBe(false);
});
