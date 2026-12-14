import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  enabledTronClassLoginSchoolIds,
  getTronClassLoginSchool,
  getTronClassLoginSchoolByIssuer,
  isTronClassLoginSchoolId,
  listTronClassLoginSchools,
  normalizeTronClassLoginAccount,
} from '@campus/shared/src/tronClassLoginSchools';
import {
  isTronClassCampusCardStudentId,
  readTronClassSchoolSessionClaims,
} from '@campus/shared/src/tronClassSchoolSessionGrant';
import { enabledTronClassLoginSchool, enabledTronClassLoginSchools } from './tronClassLoginSchoolPolicy';
import { TRONCLASS_LOGIN_SCHOOL_IDS } from '../../../../../backend/functions/tronClassSchoolGrantLifecycle.js';

const ROOT = path.resolve(import.meta.dirname, '../../../../..');

describe('TronClass 登入學校清單', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('每間學校的網址都是 https，代號不重複', () => {
    const schools = listTronClassLoginSchools();
    expect(new Set(schools.map(school => school.schoolId)).size).toBe(schools.length);
    for (const school of schools) {
      expect(new URL(school.lmsOrigin).origin).toBe(school.lmsOrigin);
      expect(school.lmsOrigin.startsWith('https://')).toBe(true);
      expect(new URL(school.identityOrigin).origin).toBe(school.identityOrigin);
      expect(school.identityOrigin.startsWith('https://')).toBe(true);
      expect(getTronClassLoginSchoolByIssuer(school.lmsOrigin)).toBe(school);
    }
  });

  it('靜宜的別名對到靜宜，不在清單上的學校回傳 null', () => {
    expect(getTronClassLoginSchool('pu')?.lmsOrigin).toBe('https://tronclass.pu.edu.tw');
    expect(getTronClassLoginSchool('tw-pu')?.schoolId).toBe('pu');
    expect(getTronClassLoginSchool('nope')).toBeNull();
    expect(getTronClassLoginSchool(42)).toBeNull();
  });

  it('預設只開放靜宜；設定可以加開，打錯的代號直接略過', () => {
    expect(enabledTronClassLoginSchoolIds(undefined)).toEqual(['pu']);
    expect(enabledTronClassLoginSchoolIds('')).toEqual(['pu']);
    expect(enabledTronClassLoginSchoolIds('thu, NSYSU ,nope')).toEqual(['pu', 'thu', 'nsysu']);
    vi.stubEnv('TRONCLASS_LOGIN_SCHOOLS', '');
    expect(enabledTronClassLoginSchools().map(school => school.schoolId)).toEqual(['pu']);
    expect(enabledTronClassLoginSchool('thu')).toBeNull();
    vi.stubEnv('TRONCLASS_LOGIN_SCHOOLS', 'thu');
    expect(enabledTronClassLoginSchool('thu')?.schoolId).toBe('thu');
    expect(enabledTronClassLoginSchool('pu')?.schoolId).toBe('pu');
  });

  it('使用者打的帳號只去掉前後空白，不改寫也不猜學號', () => {
    expect(normalizeTronClassLoginAccount('  S1234567 ')).toBe('S1234567');
    expect(normalizeTronClassLoginAccount('teacher@example.edu.tw')).toBe('teacher@example.edu.tw');
    expect(normalizeTronClassLoginAccount('a b')).toBeNull();
    expect(normalizeTronClassLoginAccount('')).toBeNull();
    expect(normalizeTronClassLoginAccount('x'.repeat(129))).toBeNull();
    expect(normalizeTronClassLoginAccount(123)).toBeNull();
    expect(normalizeTronClassLoginAccount('ab\u0000c')).toBeNull();
    expect(normalizeTronClassLoginAccount('ab\u001fc')).toBeNull();
    expect(normalizeTronClassLoginAccount('ab\u007fc')).toBeNull();
    expect(normalizeTronClassLoginAccount('學生01')).toBe('學生01');
  });

  it('學生證號：靜宜是 7 到 10 位數字，其他學校是 TronClass 回傳的英數學號', () => {
    expect(isTronClassCampusCardStudentId('pu', '411234567')).toBe(true);
    expect(isTronClassCampusCardStudentId('pu', 's411234567')).toBe(false);
    expect(isTronClassCampusCardStudentId('thu', 's09123456')).toBe(true);
    expect(isTronClassCampusCardStudentId('thu', 'S09123456')).toBe(false);
    expect(isTronClassCampusCardStudentId('thu', 'ab')).toBe(false);
  });

  it('TronClass 身分只接受學校清單上的學校', () => {
    const claims = {
      uid: 'thu-s09123456',
      schoolIdentitySource: 'tronclass',
      schoolIdentityAuthorityVersion: '2',
      tronClassOwnerKey: 'platform:pa_abc',
      tronClassGrantId: 'a'.repeat(64),
      bindingRevision: 'b'.repeat(32),
      schoolId: 'thu',
      schoolIdentityExpiresAt: String(Date.now() + 60_000),
      role: 'student',
      campusCardStudentId: 's09123456',
      firebase: { sign_in_provider: 'custom' },
    };
    expect(readTronClassSchoolSessionClaims(claims)?.schoolId).toBe('thu');
    expect(readTronClassSchoolSessionClaims({ ...claims, schoolId: 'nope' })).toBeNull();
    expect(readTronClassSchoolSessionClaims({ ...claims, schoolId: 'pu' })).toBeNull();
  });

  it('已儲存資料上的學校代號只認清單原樣，不接受別名', () => {
    for (const school of listTronClassLoginSchools()) expect(isTronClassLoginSchoolId(school.schoolId)).toBe(true);
    for (const value of ['tw-pu', 'PU', ' pu', 'ntu', '', null, 1]) expect(isTronClassLoginSchoolId(value)).toBe(false);
  });

  it('刪帳號與撤銷授權用的學校清單和學校清單一致', () => {
    expect([...TRONCLASS_LOGIN_SCHOOL_IDS]).toEqual(listTronClassLoginSchools().map(school => school.schoolId));
  });

  it('Firestore 和 Storage 規則列的學校和學校清單一致', () => {
    const ids = listTronClassLoginSchools().map(school => `'${school.schoolId}'`).join(', ');
    for (const file of ['backend/firestore/firestore.rules', 'backend/storage/storage.rules']) {
      const rules = readFileSync(path.join(ROOT, file), 'utf8');
      expect(rules, file).toContain(`in [${ids}]`);
    }
  });
});
