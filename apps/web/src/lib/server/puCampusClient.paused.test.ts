// @vitest-environment node
import { expect, it, vi } from 'vitest';
import {
  isPuEcampusDataFetchEnabled,
  isPuEcampusLoginCourseReadEnabled,
  isPuEcampusTimetableFetchEnabled,
  PU_ECAMPUS_DATA_PAUSED_CODE,
  PU_ECAMPUS_DATA_PAUSED_MESSAGE,
} from '@campus/shared/src/puEcampusDataPolicy';
import { createPuCampusGateway, isTransientCampusError } from './puCampusClient';
import { handleSignInPuStudentId } from './signInPuStudentId';
import { createLoginRateGate, LOGIN_RATE_LIMIT } from './loginRateLimit';
import { createMemoryGroupStore } from './memoryGroupStore';

it.each([undefined, 'https://portal.test'])('blocks portal login and existing-session reads before fetch (%s)', async (portalOrigin) => {
  const fetch = vi.fn(async () => new Response('must not be requested'));
  const gateway = createPuCampusGateway({ fetch, portalOrigin });
  const paused = {
    kind: 'paused',
    code: PU_ECAMPUS_DATA_PAUSED_CODE,
    message: PU_ECAMPUS_DATA_PAUSED_MESSAGE,
  };

  await expect(gateway.loginStudent('1110700321', 'unused-password')).rejects.toMatchObject(paused);
  await expect(gateway.fetchStudentInfo({ PHPSESSID: 'existing-session' })).rejects.toMatchObject(paused);
  expect(fetch).not.toHaveBeenCalled();
  expect(isTransientCampusError(await gateway.loginStudent('1110700321', 'unused').catch(error => error))).toBe(false);
  expect(fetch).not.toHaveBeenCalled();
});

it('preserves independent TronClass reads while the e-campus policy is paused', async () => {
  const fetch = vi.fn(async (url: string) => {
    expect(url).toBe('https://tronclass.pu.edu.tw/api/my-courses');
    return new Response(JSON.stringify({
      courses: [{ name: '資料庫', role: 'student', teachers: [{ name: '王老師' }] }],
    }), { headers: { 'Content-Type': 'application/json' } });
  });
  const gateway = createPuCampusGateway({ fetch });

  await expect(gateway.fetchTronClassCourses({
    cookies: { session: 'lms-session' }, userId: 1, userName: '測試同學', role: 'student',
  })).resolves.toEqual([{ name: '資料庫', role: 'student', teachers: [{ name: '王老師' }] }]);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0]?.[0]).toBe('https://tronclass.pu.edu.tw/api/my-courses');
});

it('returns an explicit pause without retrying credentials, creating sessions or exhausting the account limit', async () => {
  const fetch = vi.fn(async () => new Response('must not be requested'));
  const gateway = createPuCampusGateway({ fetch });
  const login = vi.spyOn(gateway, 'loginStudent');
  const signCustomToken = vi.fn(async () => 'must-not-mint');
  const store = createMemoryGroupStore();
  const runtime = {
    db: store.db,
    campus: gateway,
    signCustomToken,
    rateLimitGate: createLoginRateGate(),
    rateLimitSalt: 'test-paused-policy',
  };

  for (let attempt = 0; attempt <= LOGIN_RATE_LIMIT.account.limit; attempt += 1) {
    await expect(handleSignInPuStudentId(
      { studentId: '1110700321', password: 'unused-password', schoolId: 'pu' },
      `10.20.0.${attempt + 1}`,
      runtime,
    )).rejects.toMatchObject({
      status: 503, code: PU_ECAMPUS_DATA_PAUSED_CODE, message: PU_ECAMPUS_DATA_PAUSED_MESSAGE,
    });
  }

  expect(login).toHaveBeenCalledTimes(LOGIN_RATE_LIMIT.account.limit + 1);
  expect(fetch).not.toHaveBeenCalled();
  expect(signCustomToken).not.toHaveBeenCalled();
  expect([...store.docs.keys()].some(path => /^(users|_puSessions|_puTronClassSessions)\//.test(path))).toBe(false);
});

it('keeps both authorized E-campus exceptions enabled without opening other reads', () => {
  expect(isPuEcampusDataFetchEnabled()).toBe(false);
  expect(isPuEcampusLoginCourseReadEnabled()).toBe(true);
  expect(isPuEcampusTimetableFetchEnabled()).toBe(true);
});

it('lets only the one-time course read at TronClass login reach the e-campus portal', async () => {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === 'https://alcat.pu.edu.tw/') return new Response('<form action="index_check.php"></form>');
    if (url.endsWith('/index_check.php') && init?.method === 'POST') {
      return new Response('', { status: 302, headers: { Location: 'https://alcat.pu.edu.tw/stu_query/query_index.html' } });
    }
    if (url.endsWith('/stu_query/query_index.html')) return new Response('<div>ok</div>');
    if (url.endsWith('/stu_query/query_course.html')) {
      return new Response('<div>學號(Student No.)：411012345</div><table><tr><th>選課代號</th></tr></table>');
    }
    return new Response('unexpected', { status: 500 });
  });
  const reader = createPuCampusGateway({ fetch, ecampusLoginCourseRead: true });
  const timetable = vi.spyOn(reader, 'loginStudentTimetable');
  const login = await reader.loginStudent('411012345', 'typed', { coursePage: true });
  expect(login).toMatchObject({ studentId: '411012345' });
  expect(login.coursePage).toContain('選課代號');
  expect(timetable).not.toHaveBeenCalled();
  expect(fetch.mock.calls.every(([url]) => String(url).startsWith('https://alcat.pu.edu.tw/'))).toBe(true);

  // The same gateway still keeps every other e-campus read paused.
  fetch.mockClear();
  await expect(reader.loginStudent('411012345', 'typed')).rejects.toMatchObject({ kind: 'paused' });
  await expect(reader.fetchStudentInfo({ PHPSESSID: 'x' })).rejects.toMatchObject({ kind: 'paused' });
  // Asking for the course page without the gateway option is paused too, and myPU never opens.
  await expect(createPuCampusGateway({ fetch }).loginStudent('411012345', 'typed', { coursePage: true }))
    .rejects.toMatchObject({ kind: 'paused' });
  await expect(createPuCampusGateway({ fetch, ecampusLoginCourseRead: true, portalOrigin: 'https://mypu.pu.edu.tw' })
    .loginStudent('411012345', 'typed', { coursePage: true })).rejects.toMatchObject({ kind: 'paused' });
  expect(fetch).not.toHaveBeenCalled();
});
