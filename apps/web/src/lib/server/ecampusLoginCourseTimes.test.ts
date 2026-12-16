// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
import { createPuCampusGateway, type PuTimetableCampusGateway } from './puCampusClient';
import { createEcampusLoginCourseRead, ECAMPUS_LOGIN_READ_TIMEOUT_MS,
  type EcampusLoginGradesRead } from './ecampusLoginCourseTimes';
import type { PuOfficialCreditAuditSource } from './puOfficialCreditAuditHandler';
import { officialAuditFixture } from '../../test/puOfficialCreditAudit';

const NOW = Date.parse('2026-12-14T02:00:00Z');
const COURSE_URL = 'https://alcat.pu.edu.tw/stu_query/query_course.html';
const COURSE_PAGE = `
<html><body>
<div>班級(Class)：資管三A&#12288;學號(Student No.)：411012345&#12288;姓名(Student Name)：測試學生</div>
<div>115學年度 第1學期 選課資料</div>
<table><tr><td>導覽</td></tr></table>
<table>
  <tr><th>選課代號<br>Course Code</th><th>開課班級</th><th>科目名稱 Course</th><th>選別</th><th>學分 Credits</th><th>上課時間/地點</th><th>授課教師</th></tr>
  <tr><td>1234</td><td>資管三A</td><td>資料庫系統Database Systems</td><td>必</td><td>3</td><td>五(Fri)3,4:主顧樓306</td><td>wang@pu.edu.tw</td></tr>
  <tr><td>2345</td><td>資管三A</td><td>統計學Statistics</td><td>必</td><td>3</td><td>一(Mon)2:伯鐸樓101<br>三(Wed)5,6:伯鐸樓101</td><td>lee@pu.edu.tw</td></tr>
  <tr><td>3456</td><td>通識</td><td>服務學習Service Learning</td><td>必</td><td>0</td><td></td><td>chen@pu.edu.tw</td></tr>
  <tr><td>4567</td><td>資管三A</td><td>專題Project</td><td>必</td><td>2</td><td>日(Sun)1,3:主顧樓201</td><td>lin@pu.edu.tw</td></tr>
</table>
<script>document.write('115學年度 第2學期')</script>
</body></html>`;

const input = () => ({
  account: 'verified-tronclass-alias', password: 'typed-password', profileUserNo: '411012345',
  signal: new AbortController().signal,
});
function transport(html = COURSE_PAGE) {
  return vi.fn(async (url: string, _init?: RequestInit) => {
    void _init;
    if (url === 'https://alcat.pu.edu.tw/') return new Response('<form action="index_check.php"></form>');
    if (url === 'https://alcat.pu.edu.tw/index_check.php') return new Response('', {
      status: 302, headers: { location: COURSE_URL, 'set-cookie': 'SID=server-only-cookie; Path=/; HttpOnly' },
    });
    if (url === COURSE_URL) return new Response(html);
    throw new Error('Unexpected URL');
  });
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

it('uses only the verified timetable cookies for the optional official audit and keeps school credentials out of it', async () => {
  const fetch = transport();
  const readCreditAudit = vi.fn<PuOfficialCreditAuditSource['read']>().mockRejectedValue(new Error('audit unavailable'));
  const result = await createEcampusLoginCourseRead({ gateway: createPuCampusGateway({ fetch }), readCreditAudit })(input());
  expect(result?.timetable).toMatchObject({ success: true, semester: '1151' });
  expect(readCreditAudit).toHaveBeenCalledExactlyOnceWith({ SID: 'server-only-cookie' }, '411012345',
    { signal: expect.any(AbortSignal) });
  expect(JSON.stringify(readCreditAudit.mock.calls)).not.toContain('typed-password');
  expect(fetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
});

const GRADES = () => ({
  success: true, allSemesters: ['1151'],
  grades: [{ semester: '1151', courseName: '資料庫', credits: 3, score: 90 }],
  mypuCookies: { MYPU: 'grades-mypu' }, cookies: { SID: 'grade-leak' }, error: 'private internal',
});
const verifiedLogin = () => vi.fn<PuTimetableCampusGateway['loginStudentTimetable']>().mockResolvedValue({
  cookies: { SID: 'verified-cookie' }, timetable: { success: true, semester: '1151', courses: [], partial: false },
});

it('reads timetable, official audit and historical grades with one school login and the same cookie jar', async () => {
  const fetch = transport();
  const gateway = createPuCampusGateway({ fetch });
  const login = vi.spyOn(gateway, 'loginStudentTimetable');
  const report = officialAuditFixture({ studentId: '411012345', fetchedAt: new Date(NOW).toISOString() });
  const readCreditAudit = vi.fn<PuOfficialCreditAuditSource['read']>()
    .mockResolvedValue({ report, mypuCookies: { MYPU: 'audit-mypu' } });
  const readHistoricalGrades = vi.fn<EcampusLoginGradesRead>().mockResolvedValue(GRADES());
  const result = await createEcampusLoginCourseRead({ gateway, readCreditAudit, readHistoricalGrades, now: () => NOW })(input());
  expect(login).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  expect(readCreditAudit).toHaveBeenCalledExactlyOnceWith({ SID: 'server-only-cookie' }, '411012345',
    { signal: expect.any(AbortSignal) });
  expect(readHistoricalGrades).toHaveBeenCalledExactlyOnceWith({ SID: 'server-only-cookie' }, '411012345',
    { signal: expect.any(AbortSignal), mypuCookies: null });
  expect(result).toMatchObject({
    studentId: '411012345', cookies: { SID: 'server-only-cookie' }, timetable: { success: true, semester: '1151' },
    officialCreditAudit: report, mypuCookies: { MYPU: 'audit-mypu' },
    historicalGrades: { success: true, allSemesters: ['1151'], grades: [{ courseName: '資料庫', score: 90 }] },
    historicalGradesFetchedAt: NOW,
  });
  expect(JSON.stringify(result?.historicalGrades)).not.toMatch(/grade-leak|grades-mypu|private internal|cookies/);
  expect(JSON.stringify(readHistoricalGrades.mock.calls)).not.toContain('typed-password');
});

it('keeps the timetable and audit when the optional historical grades read fails', async () => {
  const loginStudentTimetable = verifiedLogin();
  const report = officialAuditFixture({ studentId: '411012345', fetchedAt: new Date(NOW).toISOString() });
  const readCreditAudit = vi.fn<PuOfficialCreditAuditSource['read']>()
    .mockResolvedValue({ report, mypuCookies: { MYPU: 'audit-mypu' } });
  const failures: Array<() => Promise<unknown>> = [
    () => Promise.reject(new Error('school unavailable')),
    () => Promise.resolve({ success: false, grades: [] }),
    () => Promise.resolve({ success: true, grades: null }),
  ];
  for (const failure of failures) {
    const readHistoricalGrades = vi.fn<EcampusLoginGradesRead>(failure);
    const result = await createEcampusLoginCourseRead({
      gateway: { loginStudentTimetable }, readCreditAudit, readHistoricalGrades, now: () => NOW,
    })(input());
    expect(result).toMatchObject({ cookies: { SID: 'verified-cookie' }, timetable: { success: true },
      officialCreditAudit: report, mypuCookies: { MYPU: 'audit-mypu' } });
    expect(result).not.toHaveProperty('historicalGrades');
    expect(result).not.toHaveProperty('historicalGradesFetchedAt');
    expect(readHistoricalGrades).toHaveBeenCalledExactlyOnceWith({ SID: 'verified-cookie' }, '411012345',
      { signal: expect.any(AbortSignal), mypuCookies: null });
  }
  expect(loginStudentTimetable).toHaveBeenCalledTimes(failures.length);
});

it('starts the grades read before the audit settles and still prefers the audit MYPU session', async () => {
  const loginStudentTimetable = verifiedLogin();
  let finishAudit!: (value: Awaited<ReturnType<PuOfficialCreditAuditSource['read']>>) => void;
  const readCreditAudit = vi.fn<PuOfficialCreditAuditSource['read']>(() => new Promise(resolve => { finishAudit = resolve; }));
  const readHistoricalGrades = vi.fn<EcampusLoginGradesRead>().mockResolvedValue(GRADES());
  const task = createEcampusLoginCourseRead({
    gateway: { loginStudentTimetable }, readCreditAudit, readHistoricalGrades, now: () => NOW,
  })(input());
  await vi.waitFor(() => expect(readHistoricalGrades).toHaveBeenCalledTimes(1));
  expect(readCreditAudit).toHaveBeenCalledTimes(1);
  expect(readHistoricalGrades).toHaveBeenCalledWith({ SID: 'verified-cookie' }, '411012345',
    { signal: expect.any(AbortSignal), mypuCookies: null });
  const report = officialAuditFixture({ studentId: '411012345', fetchedAt: new Date(NOW).toISOString() });
  finishAudit({ report, mypuCookies: { MYPU: 'audit-mypu' } });
  const result = await task;
  expect(result).toMatchObject({ officialCreditAudit: report, mypuCookies: { MYPU: 'audit-mypu' },
    historicalGrades: { success: true }, historicalGradesFetchedAt: NOW });
  expect(loginStudentTimetable).toHaveBeenCalledTimes(1);
});

it('keeps grades that arrived before the deadline when the audit never settles', async () => {
  vi.useFakeTimers();
  const loginStudentTimetable = verifiedLogin();
  const readCreditAudit = vi.fn<PuOfficialCreditAuditSource['read']>(() => new Promise(() => {}));
  const readHistoricalGrades = vi.fn<EcampusLoginGradesRead>().mockResolvedValue(GRADES());
  const task = createEcampusLoginCourseRead({
    gateway: { loginStudentTimetable }, readCreditAudit, readHistoricalGrades, now: () => NOW,
  })(input());
  await vi.advanceTimersByTimeAsync(ECAMPUS_LOGIN_READ_TIMEOUT_MS);
  const result = await task;
  expect(result).toMatchObject({ cookies: { SID: 'verified-cookie' }, timetable: { success: true },
    historicalGrades: { success: true }, mypuCookies: { MYPU: 'grades-mypu' } });
  expect(result).not.toHaveProperty('officialCreditAudit');
  expect(readCreditAudit.mock.calls[0]?.[2]?.signal?.aborted).toBe(true);
  expect(loginStudentTimetable).toHaveBeenCalledTimes(1);
});

it('keeps an audit that arrived before the deadline when grades never settle', async () => {
  vi.useFakeTimers();
  const loginStudentTimetable = verifiedLogin();
  const report = officialAuditFixture({ studentId: '411012345', fetchedAt: new Date(NOW).toISOString() });
  const readCreditAudit = vi.fn<PuOfficialCreditAuditSource['read']>()
    .mockResolvedValue({ report, mypuCookies: { MYPU: 'audit-mypu' } });
  const readHistoricalGrades = vi.fn<EcampusLoginGradesRead>(() => new Promise(() => {}));
  const task = createEcampusLoginCourseRead({
    gateway: { loginStudentTimetable }, readCreditAudit, readHistoricalGrades, now: () => NOW,
  })(input());
  await vi.advanceTimersByTimeAsync(ECAMPUS_LOGIN_READ_TIMEOUT_MS);
  const result = await task;
  expect(result).toMatchObject({ officialCreditAudit: report, mypuCookies: { MYPU: 'audit-mypu' } });
  expect(result).not.toHaveProperty('historicalGrades');
  expect(loginStudentTimetable).toHaveBeenCalledTimes(1);
});

it('skips the historical grades read when the switch is off', async () => {
  vi.stubEnv('PU_ECAMPUS_HISTORICAL_GRADES_ENABLED', 'off');
  const loginStudentTimetable = verifiedLogin();
  const readHistoricalGrades = vi.fn<EcampusLoginGradesRead>().mockResolvedValue(GRADES());
  const result = await createEcampusLoginCourseRead({
    gateway: { loginStudentTimetable }, readHistoricalGrades, now: () => NOW,
  })(input());
  expect(readHistoricalGrades).not.toHaveBeenCalled();
  expect(result).toMatchObject({ cookies: { SID: 'verified-cookie' }, timetable: { success: true } });
  expect(result).not.toHaveProperty('historicalGrades');
  expect(loginStudentTimetable).toHaveBeenCalledTimes(1);
});

it('keeps the MYPU session from the grades read when the audit is unavailable', async () => {
  const loginStudentTimetable = verifiedLogin();
  const readCreditAudit = vi.fn<PuOfficialCreditAuditSource['read']>().mockRejectedValue(new Error('audit down'));
  const readHistoricalGrades = vi.fn<EcampusLoginGradesRead>().mockResolvedValue(GRADES());
  const result = await createEcampusLoginCourseRead({
    gateway: { loginStudentTimetable }, readCreditAudit, readHistoricalGrades, now: () => NOW,
  })(input());
  expect(loginStudentTimetable).toHaveBeenCalledTimes(1);
  expect(readHistoricalGrades).toHaveBeenCalledExactlyOnceWith({ SID: 'verified-cookie' }, '411012345',
    { signal: expect.any(AbortSignal), mypuCookies: null });
  expect(result).toMatchObject({ mypuCookies: { MYPU: 'grades-mypu' }, historicalGrades: { success: true } });
  expect(result).not.toHaveProperty('officialCreditAudit');
});

it('retains the timetable if the optional grades read exceeds the login deadline', async () => {
  vi.useFakeTimers();
  const loginStudentTimetable = verifiedLogin();
  const readHistoricalGrades = vi.fn<EcampusLoginGradesRead>(() => new Promise(() => {}));
  const task = createEcampusLoginCourseRead({ gateway: { loginStudentTimetable }, readHistoricalGrades, now: () => NOW })(input());
  await vi.advanceTimersByTimeAsync(ECAMPUS_LOGIN_READ_TIMEOUT_MS);
  const result = await task;
  expect(result).toMatchObject({ cookies: { SID: 'verified-cookie' }, timetable: { success: true } });
  expect(result).not.toHaveProperty('historicalGrades');
  expect(readHistoricalGrades.mock.calls[0]?.[2]?.signal?.aborted).toBe(true);
  expect(loginStudentTimetable).toHaveBeenCalledTimes(1);
});

it('retains the already-read timetable if the optional audit exceeds the login deadline', async () => {
  vi.useFakeTimers();
  const readCreditAudit = vi.fn<PuOfficialCreditAuditSource['read']>(() => new Promise(() => {}));
  const loginStudentTimetable = vi.fn<PuTimetableCampusGateway['loginStudentTimetable']>().mockResolvedValue({
    cookies: { SID: 'verified-cookie' }, timetable: { success: true, semester: '1151', courses: [], partial: false },
  });
  const task = createEcampusLoginCourseRead({ gateway: { loginStudentTimetable }, readCreditAudit, now: () => NOW })(input());
  await vi.advanceTimersByTimeAsync(ECAMPUS_LOGIN_READ_TIMEOUT_MS);
  expect(await task).toMatchObject({ studentId: '411012345', cookies: { SID: 'verified-cookie' },
    timetable: { success: true, courses: [] } });
  expect(readCreditAudit).toHaveBeenCalledTimes(1);
  expect(readCreditAudit.mock.calls[0]?.[2]?.signal?.aborted).toBe(true);
});

it('reads one verified course page with the original login spelling and retains incomplete courses', async () => {
  const fetch = transport();
  const gateway = createPuCampusGateway({ fetch });
  const login = vi.spyOn(gateway, 'loginStudentTimetable');
  const broadLogin = vi.spyOn(gateway, 'loginStudent');
  const profileRead = vi.spyOn(gateway, 'fetchStudentInfo');
  const result = await createEcampusLoginCourseRead({ gateway, now: () => NOW })(input());
  expect(login).toHaveBeenCalledExactlyOnceWith('verified-tronclass-alias', 'typed-password', expect.objectContaining({
    expectedStudentId: '411012345', accountFromTronClass: true, timeoutMs: 15_000, hopTimeoutMs: 8_000,
  }));
  expect(fetch.mock.calls.filter(([url]) => url === COURSE_URL)).toHaveLength(1);
  expect(fetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  expect(broadLogin).not.toHaveBeenCalled();
  expect(profileRead).not.toHaveBeenCalled();
  expect(new URLSearchParams(String(fetch.mock.calls[1][1]?.body)).get('uid')).toBe('verified-tronclass-alias');
  expect(result).toMatchObject({ studentId: '411012345', cookies: { SID: 'server-only-cookie' }, fetchedAt: NOW,
    timetable: { success: true, semester: '1151', partial: true, courses: [
      { code: '1234', name: '資料庫系統Database Systems' },
      { code: '2345', name: '統計學Statistics' },
      { code: '3456', name: '服務學習Service Learning', meetings: [] },
      { code: '4567', name: '專題Project', meetings: [
        { dayOfWeek: 7, startPeriod: 1, endPeriod: 1, startTime: '08:10', endTime: '09:00' },
        { dayOfWeek: 7, startPeriod: 3, endPeriod: 3, startTime: '10:10', endTime: '11:00' },
      ] },
    ] },
  });
  expect(JSON.stringify(result?.timetable)).not.toMatch(/typed-password|server-only-cookie|411012345|測試學生|@|<html>|studentInfo|credits/);
});

it.each([
  COURSE_PAGE.replace('411012345', '411099999'),
  COURSE_PAGE.replace('411012345', ''),
  '<div>學號(Student No.)：411012345</div><p>未知版型</p>',
])('does not capture another student or an unverified page', async html => {
  const fetch = transport(html);
  const result = await createEcampusLoginCourseRead({ gateway: createPuCampusGateway({ fetch }) })(input());
  expect(result).toBeNull();
  expect(fetch.mock.calls.filter(([url]) => url === COURSE_URL)).toHaveLength(1);
});

it('retains an unknown semester as partial rather than inventing the current term', async () => {
  const gateway = createPuCampusGateway({ fetch: transport(COURSE_PAGE.replace('115學年度 第1學期', '')) });
  await expect(createEcampusLoginCourseRead({ gateway })(input())).resolves.toMatchObject({
    timetable: { success: true, semester: null, partial: true, courses: expect.arrayContaining([
      expect.objectContaining({ code: '3456', meetings: [] }),
    ]) },
  });
});

it('does not retry a password after a network failure or continue to a second source', async () => {
  const base = transport();
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') throw new Error('temporary transport failure');
    return base(url, init);
  });
  await expect(createEcampusLoginCourseRead({ gateway: createPuCampusGateway({ fetch }) })(input())).resolves.toBeNull();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  expect(fetch.mock.calls.some(([url]) => url === COURSE_URL)).toBe(false);
});

it('does not read when the profile has no student number or the login is already cancelled', async () => {
  const loginStudentTimetable = vi.fn<PuTimetableCampusGateway['loginStudentTimetable']>();
  const read = createEcampusLoginCourseRead({ gateway: { loginStudentTimetable } });
  for (const profileUserNo of ['', 'teacher', 'not-a-student'])
    await expect(read({ ...input(), profileUserNo })).resolves.toBeNull();
  await expect(read({ ...input(), signal: AbortSignal.abort() })).resolves.toBeNull();
  expect(loginStudentTimetable).not.toHaveBeenCalled();
});

it('settles at the 15-second deadline even if the provider ignores abort', async () => {
  vi.useFakeTimers();
  const loginStudentTimetable = vi.fn<PuTimetableCampusGateway['loginStudentTimetable']>(() => new Promise(() => {}));
  const pending = createEcampusLoginCourseRead({ gateway: { loginStudentTimetable }, timeoutMs: 60_000 })(input());
  let settled = false;
  void pending.then(() => { settled = true; });
  await vi.advanceTimersByTimeAsync(ECAMPUS_LOGIN_READ_TIMEOUT_MS - 1);
  expect(settled).toBe(false);
  expect(loginStudentTimetable).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  await expect(pending).resolves.toBeNull();
  expect(loginStudentTimetable.mock.calls[0][2].signal?.aborted).toBe(true);
});

it('ignores a late response after the parent login is abandoned', async () => {
  let finish!: (value: Awaited<ReturnType<PuTimetableCampusGateway['loginStudentTimetable']>>) => void;
  const loginStudentTimetable = vi.fn<PuTimetableCampusGateway['loginStudentTimetable']>(() => new Promise(resolve => { finish = resolve; }));
  const controller = new AbortController();
  const pending = createEcampusLoginCourseRead({ gateway: { loginStudentTimetable } })({ ...input(), signal: controller.signal });
  await Promise.resolve();
  controller.abort();
  await expect(pending).resolves.toBeNull();
  finish({ cookies: { SID: 'late-cookie' }, timetable: { success: true, semester: '1151', courses: [], partial: false } });
  expect(loginStudentTimetable).toHaveBeenCalledTimes(1);
});
