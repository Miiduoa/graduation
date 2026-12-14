// @vitest-environment node
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import {
  isPuEcampusDataFetchEnabled,
  isPuEcampusLoginCourseReadEnabled,
  isPuEcampusTimetableFetchEnabled,
  isPuEcampusTimetableRequestAllowed,
} from '@campus/shared/src/puEcampusDataPolicy';
import { createPuCampusGateway } from './puCampusClient';
import { createEcampusLoginCourseRead } from './ecampusLoginCourseTimes';

const STUDENT = '412345678';
const SECRET = 'fixture-only-password';
const COURSE = 'https://alcat.pu.edu.tw/stu_query/query_course.html';
const MENU = 'https://alcat.pu.edu.tw/index_menu.php';
const fixture = readFileSync(new URL('../../../../../backend/functions/fixtures/alcat-timetable.html', import.meta.url), 'utf8');
const options = { expectedStudentId: STUDENT };

function transport(post: () => Response = () => new Response('登入完成'), html = fixture) {
  return vi.fn(async (url: string, _init?: RequestInit) => {
    void _init;
    if (url === 'https://alcat.pu.edu.tw/') return new Response('<form action="index_check.php"></form>');
    if (url === 'https://alcat.pu.edu.tw/index_check.php') return post();
    if (url === COURSE) return new Response(html, { headers: { 'set-cookie': 'SID=fixture-session; Secure; HttpOnly' } });
    throw new Error('Unexpected URL');
  });
}

it('keeps broad E-campus reads paused and only allows the dedicated method/path capability', () => {
  expect(isPuEcampusDataFetchEnabled()).toBe(false);
  expect(isPuEcampusLoginCourseReadEnabled()).toBe(true);
  expect(isPuEcampusTimetableFetchEnabled()).toBe(true);
  expect(isPuEcampusTimetableRequestAllowed(COURSE)).toBe(true);
  expect(isPuEcampusTimetableRequestAllowed('https://alcat.pu.edu.tw/', 'GET', 'login')).toBe(true);
  expect(isPuEcampusTimetableRequestAllowed('https://alcat.pu.edu.tw/index_check.php', 'POST', 'login')).toBe(true);
  expect(isPuEcampusTimetableRequestAllowed('https://alcat.pu.edu.tw/stu_query/query_index.html', 'GET', 'login')).toBe(true);
});

it('allows the exact menu GET only as a login continuation', () => {
  expect(isPuEcampusTimetableRequestAllowed(MENU, 'GET', 'login')).toBe(true);
  expect(isPuEcampusTimetableRequestAllowed(MENU)).toBe(false);
  expect(isPuEcampusTimetableRequestAllowed(MENU, 'GET', 'read')).toBe(false);
  expect(isPuEcampusTimetableRequestAllowed(MENU, 'POST', 'login')).toBe(false);
  expect(isPuEcampusTimetableRequestAllowed(MENU, 'HEAD', 'login')).toBe(false);
  expect(isPuEcampusTimetableRequestAllowed(`${MENU}?next=announcements`, 'GET', 'login')).toBe(false);
  expect(isPuEcampusTimetableRequestAllowed(`${MENU}/announcements`, 'GET', 'login')).toBe(false);
});

it.each([
  ['https://mypu.pu.edu.tw/score_query/score_all.php', 'GET'],
  ['https://alcat.pu.edu.tw/index_ToNewPlt.php?sysID=score_query', 'GET'],
  ['https://alcat.pu.edu.tw/announcements', 'GET'],
  [`${COURSE}?studentId=other`, 'GET'],
  [`${COURSE}#fragment`, 'GET'],
  [COURSE.replace('https:', 'http:'), 'GET'],
  [COURSE.replace('alcat.', 'user@alcat.'), 'GET'],
  [COURSE.replace('.tw/', '.tw:444/'), 'GET'],
  [COURSE, 'POST'],
  ['https://alcat.pu.edu.tw/index_check.php', 'GET'],
])('rejects %s %s for read and login', (url, method) => {
  expect(isPuEcampusTimetableRequestAllowed(url, method, 'read')).toBe(false);
  expect(isPuEcampusTimetableRequestAllowed(url, method, 'login')).toBe(false);
});

it.each(['direct verify', 'redirect verify'])('reads the timetable once and returns only its scoped data: %s', async mode => {
  const fetch = transport(() => mode === 'redirect verify'
    ? new Response('', { status: 302, headers: { location: COURSE.replace('https:', 'http:') } })
    : new Response('登入完成'));
  const gateway = createPuCampusGateway({ fetch });
  const result = await gateway.loginStudentTimetable(STUDENT, SECRET, options);
  expect(result.cookies).toEqual({ SID: 'fixture-session' });
  expect(result.timetable).toMatchObject({ success: true, semester: '1151', partial: false });
  expect(result.timetable.courses).toHaveLength(2);
  expect(result.timetable.courses[0].meetings).toHaveLength(2);
  expect(result.timetable.courses[1].meetings.map(meeting => meeting.dayOfWeek)).toEqual([6, 6, 7]);
  expect(fetch.mock.calls.filter(([url]) => url === COURSE)).toHaveLength(1);
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(result.timetable)).not.toMatch(/412345678|studentInfo|credits|@|測試同學|<html>/);
  expect(Object.keys(result).sort()).toEqual(['cookies', 'timetable']);
});

it('follows a POST redirect through the menu before reading the course page once', async () => {
  const base = transport(() => new Response('', {
    status: 302, headers: { location: '/index_menu.php', 'set-cookie': 'LOGIN=fixture-login; Secure; HttpOnly' },
  }));
  const fetch = vi.fn(async (url: string, init?: RequestInit) => url === MENU
    ? new Response('<h1>目前開放中的系統</h1><a href="/announcements">系統通知</a>', {
      headers: { 'set-cookie': 'MENU=fixture-menu; Secure; HttpOnly' },
    })
    : base(url, init));
  const result = await createPuCampusGateway({ fetch }).loginStudentTimetable(STUDENT, SECRET, options);
  expect(fetch.mock.calls.map(([url, init]) => [url, init?.method || 'GET'])).toEqual([
    ['https://alcat.pu.edu.tw/', 'GET'],
    ['https://alcat.pu.edu.tw/index_check.php', 'POST'],
    [MENU, 'GET'],
    [COURSE, 'GET'],
  ]);
  expect(new Headers(fetch.mock.calls[2][1]?.headers).get('cookie')).toContain('LOGIN=fixture-login');
  expect(new Headers(fetch.mock.calls[3][1]?.headers).get('cookie')).toContain('MENU=fixture-menu');
  expect(result.timetable).toMatchObject({ success: true, semester: '1151', partial: false });
  expect(result.timetable.courses).toHaveLength(2);
  expect(JSON.stringify(result.timetable)).not.toMatch(/系統通知|目前開放中的系統|announcements/);
  expect(Object.keys(result).sort()).toEqual(['cookies', 'timetable']);
});

it('does not open the broad login or student profile reader after a scoped login', async () => {
  const fetch = transport();
  const gateway = createPuCampusGateway({ fetch });
  await gateway.loginStudentTimetable(STUDENT, SECRET, options);
  fetch.mockClear();
  await expect(gateway.loginStudent(STUDENT, SECRET)).rejects.toMatchObject({ kind: 'paused' });
  await expect(gateway.fetchStudentInfo({ SID: 'fixture' })).rejects.toMatchObject({ kind: 'paused' });
  expect(fetch).not.toHaveBeenCalled();
});

it('keeps the one-shot login course read and the timetable fetch on the same gateway', async () => {
  const fetch = transport();
  const gateway = createPuCampusGateway({ fetch });
  const login = await createEcampusLoginCourseRead({ gateway })({
    account: STUDENT, password: SECRET, profileUserNo: STUDENT, signal: new AbortController().signal,
  });
  expect(login).toMatchObject({ studentId: STUDENT,
    timetable: { success: true, semester: '1151', partial: false } });
  expect(login).not.toHaveProperty('coursePage');
  expect(fetch.mock.calls.filter(([url]) => url === COURSE)).toHaveLength(1);
  fetch.mockClear();
  const timetable = await gateway.loginStudentTimetable(STUDENT, SECRET, options);
  expect(timetable.timetable).toEqual(login?.timetable);
  expect(fetch.mock.calls.filter(([url]) => url === COURSE)).toHaveLength(1);
  fetch.mockClear();
  await expect(gateway.loginStudent(STUDENT, SECRET)).rejects.toMatchObject({ kind: 'paused' });
  await expect(gateway.fetchStudentInfo({ SID: 'fixture' })).rejects.toMatchObject({ kind: 'paused' });
  expect(fetch).not.toHaveBeenCalled();
});

it('rejects an account different from the server-owned student before sending credentials', async () => {
  const fetch = transport();
  await expect(createPuCampusGateway({ fetch }).loginStudentTimetable('499999999', SECRET, options))
    .rejects.toMatchObject({ kind: 'unverified', code: 'identity-mismatch' });
  expect(fetch).not.toHaveBeenCalled();
});

it('accepts an already verified TronClass account spelling only when the final page names the expected student', async () => {
  const fetch = transport();
  await expect(createPuCampusGateway({ fetch }).loginStudentTimetable('school-login-alias', SECRET,
    { ...options, accountFromTronClass: true })).resolves.toMatchObject({ timetable: { success: true } });
  expect(new URLSearchParams(String(fetch.mock.calls[1][1]?.body)).get('uid')).toBe('school-login-alias');
  const wrongStudent = transport(undefined, fixture.replace(STUDENT, '499999999'));
  await expect(createPuCampusGateway({ fetch: wrongStudent }).loginStudentTimetable('school-login-alias', SECRET,
    { ...options, accountFromTronClass: true })).rejects.toMatchObject({ code: 'identity-mismatch' });
  expect(wrongStudent.mock.calls.filter(([url]) => url === COURSE)).toHaveLength(1);
});

it.each([
  [fixture.replace(STUDENT, '499999999'), 'unverified', 'identity-mismatch'],
  ['<form action="index_check.php"><input name="upassword"></form>', 'unverified', 'session-expired'],
  ['<p>版型更新</p>', 'unavailable', 'unavailable'],
])('distinguishes source identity and availability errors', async (html, kind, code) => {
  const fetch = transport(undefined, html);
  await expect(createPuCampusGateway({ fetch }).loginStudentTimetable(STUDENT, SECRET, options))
    .rejects.toMatchObject({ kind, code });
  expect(fetch.mock.calls.filter(([url]) => url === COURSE)).toHaveLength(1);
});

it('reports explicit credential rejection without retrying or reading a timetable', async () => {
  const fetch = transport(() => new Response('帳號或密碼錯誤 login_fail'));
  const error = await createPuCampusGateway({ fetch }).loginStudentTimetable(STUDENT, SECRET, options).catch(error => error);
  expect(error).toMatchObject({ kind: 'credentials', code: 'credentials' });
  expect(String(error)).not.toContain(SECRET);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it.each([
  'https://mypu.pu.edu.tw/score_query/score_all.php',
  'https://alcat.pu.edu.tw/announcements',
  'https://alcat.pu.edu.tw/index_ToNewPlt.php?sysID=score_query',
  'https://evil.example/collect',
])('never follows an unrelated login redirect: %s', async location => {
  const fetch = transport(() => new Response('', { status: 302, headers: { location } }));
  await expect(createPuCampusGateway({ fetch }).loginStudentTimetable(STUDENT, SECRET, options))
    .rejects.toMatchObject({ kind: 'unavailable' });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('does not send or deliver a cancelled login', async () => {
  const fetch = transport();
  await expect(createPuCampusGateway({ fetch }).loginStudentTimetable(STUDENT, SECRET,
    { ...options, signal: AbortSignal.abort() })).rejects.toMatchObject({ code: 'CANCELLED' });
  expect(fetch).not.toHaveBeenCalled();

  const controller = new AbortController();
  let resolve!: (response: Response) => void;
  const deferred = new Promise<Response>(done => { resolve = done; });
  const delayedFetch = vi.fn(async (url: string, init?: RequestInit) => url === COURSE ? deferred : fetch(url, init));
  const pending = createPuCampusGateway({ fetch: delayedFetch }).loginStudentTimetable(STUDENT, SECRET, { ...options, signal: controller.signal });
  await vi.waitFor(() => expect(delayedFetch.mock.calls.some(([url]) => url === COURSE)).toBe(true));
  controller.abort();
  await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' });
  resolve(new Response(fixture));
});

it('settles a timetable deadline even when a transport ignores its abort signal', async () => {
  const fetch = vi.fn(() => new Promise<Response>(() => {}));
  await expect(createPuCampusGateway({ fetch }).loginStudentTimetable(STUDENT, SECRET,
    { ...options, timeoutMs: 30, hopTimeoutMs: 30 })).rejects.toMatchObject({ kind: 'timeout' });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('bounds a timetable response before parsing and cancels a stalled response body', async () => {
  const base = transport();
  const oversized = vi.fn(async (url: string, init?: RequestInit) => url === COURSE
    ? new Response(fixture, { headers: { 'content-length': String(4 * 1024 * 1024 + 1) } })
    : base(url, init));
  await expect(createPuCampusGateway({ fetch: oversized }).loginStudentTimetable(STUDENT, SECRET, options))
    .rejects.toMatchObject({ kind: 'unavailable', code: 'DOCUMENT_TOO_LARGE' });
  expect(oversized.mock.calls.filter(([url]) => url === COURSE)).toHaveLength(1);

  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new TextEncoder().encode('<p>等待課表')); },
    cancel,
  });
  const stalled = vi.fn(async (url: string, init?: RequestInit) => url === COURSE ? new Response(body) : base(url, init));
  await expect(createPuCampusGateway({ fetch: stalled }).loginStudentTimetable(STUDENT, SECRET,
    { ...options, timeoutMs: 80, hopTimeoutMs: 80 })).rejects.toMatchObject({ kind: 'timeout' });
  expect(stalled.mock.calls.filter(([url]) => url === COURSE)).toHaveLength(1);
  expect(cancel).toHaveBeenCalledTimes(1);
});
