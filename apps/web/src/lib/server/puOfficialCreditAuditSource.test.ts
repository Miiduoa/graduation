// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPuOfficialCreditAuditSource } from './puOfficialCreditAuditSource';
import type { FetchLike } from './puEdgeRelay';

vi.mock('server-only', () => ({}));
vi.mock('./puEdgeRelay', () => ({ createPuRelayFetch: () => undefined }));

const STUDENT = '410000001';
const NOW = Date.parse('2026-12-15T01:00:00.000Z');
const START = 'https://alcat.pu.edu.tw/index_chkLogin.php?link=index_ToNewPlt.php?sysID=score_query';
const FORM = 'https://alcat.pu.edu.tw/index_ToNewPlt.php?sysID=score_query';
const POST = 'https://mypu.pu.edu.tw/index_redirect_mypu.php';
const AUDIT = 'https://mypu.pu.edu.tw/Framework/Academic/grade_review/';
const BASE = `${AUDIT}grade`;
const NONCE = 'fixture-identity-token';
const OVERVIEW = `<section id="gradeSummary">
  <div class="grade-summary-items"><span class="grade-summary-item">【必修】：7.25學分</span></div>
  <div class="grade-summary-total">【小計(成績及格取得之學分，不等於畢業學分)】：<strong>7.25</strong>
    【畢業應修總學分】：137.5 【輔雙】：0學分</div>
</section>`;
const FORM_HTML = `<form method="post" action="${POST}">
  <input type="hidden" name="sysID" value="score_query">
  <input type="hidden" name="uid" value="campus-alias">
  <input type="hidden" name="chk" value="fixture-sso-token&amp;part">
  <input type="hidden" name="from" value="alcat">
</form>`;
const tabUrl = (tab: number, year = '113') => `${BASE}/tab/${tab}?stno=${STUDENT}&year=${year}`;
const config = () => ({ base: BASE, role: 'st', identity: NONCE,
  student: { stno: STUDENT, items: [], years: ['112', '113'], year: '113', marks: [],
    historyUrl: 'https://mypu.pu.edu.tw/score_query/' } });
const configHtml = (value: unknown = config()) => `<html><script>window.gradeConfig = ${JSON.stringify(value)};</script></html>`;
const html = (value: string, status = 200, headers: HeadersInit = {}) =>
  new Response(value, { status, headers: { 'content-type': 'text/html; charset=utf-8', ...headers } });
const tabResponse = (value: string) => Response.json({ success: true, data: { html: value } });
const redirect = (location: string, cookie?: string) => new Response(null, { status: 302, headers: {
  location, ...(cookie ? { 'set-cookie': cookie } : {}),
} });
const header = (init: RequestInit | undefined, key: string) => new Headers(init?.headers).get(key);

type Override = (url: string, init?: RequestInit) => Response | Promise<Response> | undefined;
function fixture(override?: Override, timeoutMs?: number) {
  const fetchImpl = vi.fn<FetchLike>(async (url, init) => {
    const overridden = override?.(url, init);
    if (overridden) return overridden;
    if (url === START) return redirect(FORM, 'portal=rotated-alcat; Secure; HttpOnly; Path=/; Domain=.pu.edu.tw');
    if (url === FORM) return html(FORM_HTML);
    if (url === POST) return redirect('https://mypu.pu.edu.tw/score_query/', 'mypu=fresh-mypu; Secure; HttpOnly; Path=/; Domain=.pu.edu.tw');
    if (url === AUDIT) return html(configHtml());
    if ([1, 2, 3, 4].some(tab => url === tabUrl(tab))) return tabResponse(url === tabUrl(1) ? OVERVIEW : '<div>尚無資料</div>');
    throw new Error(`Unexpected request: ${url}`);
  });
  const source = createPuOfficialCreditAuditSource({ fetchImpl, now: () => NOW, timeoutMs });
  const read = (options: Parameters<typeof source.read>[2] = { mypuCookies: { mypu: 'saved-mypu' } }) =>
    source.read({ portal: 'saved-alcat' }, STUDENT, options);
  return { source, fetchImpl, read, urls: () => fetchImpl.mock.calls.map(([url]) => url) };
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('PU official credit audit source', () => {
  it('uses the known SSO form and reads the four official tabs with verified server identity', async () => {
    const f = fixture();
    const alcat = { portal: 'saved-alcat' };
    const result = await f.source.read(alcat, STUDENT, { mypuCookies: null });
    expect(f.urls()).toEqual([START, FORM, POST, AUDIT, ...[1, 2, 3, 4].map(tab => tabUrl(tab))]);
    expect(f.fetchImpl.mock.calls.every(([, init]) => init?.redirect === 'manual')).toBe(true);
    expect(f.fetchImpl.mock.calls.map(([, init]) => init?.method)).toEqual(['GET', 'GET', 'POST', 'GET', 'GET', 'GET', 'GET', 'GET']);
    expect(header(f.fetchImpl.mock.calls[0][1], 'cookie')).toBe('portal=saved-alcat');
    expect(header(f.fetchImpl.mock.calls[1][1], 'cookie')).toBe('portal=rotated-alcat');
    const post = f.fetchImpl.mock.calls[2][1];
    expect(header(post, 'cookie')).toBeNull();
    expect(Object.fromEntries(new URLSearchParams(String(post?.body)))).toEqual({
      sysID: 'score_query', uid: 'campus-alias', chk: 'fixture-sso-token&part', from: 'alcat',
    });
    expect(header(post, 'content-type')).toBe('application/x-www-form-urlencoded');
    for (const [, init] of f.fetchImpl.mock.calls.slice(3)) expect(header(init, 'cookie')).toBe('mypu=fresh-mypu');
    for (const [url, init] of f.fetchImpl.mock.calls.slice(4)) {
      expect(header(init, 'x-grade-identity')).toBe(NONCE);
      expect(header(init, 'x-requested-with')).toBe('XMLHttpRequest');
      expect([...new URL(url).searchParams.keys()]).toEqual(['stno', 'year']);
      expect(new URL(url).searchParams.get('year')).toBe('113');
    }
    expect(result.report).toMatchObject({ kind: 'pu-official-credit-audit', source: 'pu_mypu_grade_review',
      version: 1, officialAudit: true, studentId: STUDENT, cohortYear: '113', fetchedAt: new Date(NOW).toISOString(),
      summaryAvailability: 'available', earnedCreditsSubtotal: 7.25, requiredGraduationCredits: 137.5 });
    expect(result.mypuCookies).toEqual({ mypu: 'fresh-mypu' });
    expect(Object.keys(result)).toEqual(['report', 'mypuCookies']);
    expect(JSON.stringify(result.report)).not.toMatch(/identity-token|sso-token|saved-alcat|fresh-mypu|historyUrl/);
    expect(alcat).toEqual({ portal: 'saved-alcat' });
  });

  it('reuses a valid MYPU session without accessing the ALCAT SSO', async () => {
    const f = fixture();
    const cookies = { mypu: 'saved-mypu' };
    await f.read({ mypuCookies: cookies });
    expect(f.urls()).toEqual([AUDIT, ...[1, 2, 3, 4].map(tab => tabUrl(tab))]);
    expect(f.fetchImpl.mock.calls.every(([, init]) => header(init, 'cookie') === 'mypu=saved-mypu')).toBe(true);
    expect(cookies).toEqual({ mypu: 'saved-mypu' });
  });

  it('refreshes an expired MYPU session once, excluding its old cookies from the SSO POST', async () => {
    let pageReads = 0;
    const f = fixture(url => url === AUDIT && ++pageReads === 1 ? redirect('/signin') : undefined);
    const result = await f.read();
    expect(f.urls()).toEqual([AUDIT, START, FORM, POST, AUDIT, ...[1, 2, 3, 4].map(tab => tabUrl(tab))]);
    expect(header(f.fetchImpl.mock.calls[3][1], 'cookie')).toBeNull();
    expect(result.mypuCookies).toEqual({ mypu: 'fresh-mypu' });
  });

  it('does not repeat SSO when the refreshed school session is still expired', async () => {
    const f = fixture(url => url === AUDIT ? html('請重新登入') : undefined);
    await expect(f.read()).rejects.toMatchObject({ code: 'session-expired' });
    expect(f.urls()).toEqual([AUDIT, START, FORM, POST, AUDIT]);
  });

  it.each(['student', 'role'])('blocks a mismatching config %s before any tab request', async mismatch => {
    const data = config();
    if (mismatch === 'student') data.student.stno = '499999999'; else data.role = 'staff';
    const f = fixture(url => url === AUDIT ? html(configHtml(data)) : undefined);
    await expect(f.read()).rejects.toMatchObject({ code: 'identity-mismatch' });
    expect(f.urls()).toEqual([AUDIT]);
  });

  it.each(['410000001@pu.edu.tw', 's410000001', '', '410000001\n'])('rejects noncanonical verified identity %j before network access', async studentId => {
    const f = fixture();
    await expect(f.source.read({ portal: 'saved-alcat' }, studentId)).rejects.toMatchObject({ code: 'identity-mismatch' });
    expect(f.fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    { ...config(), base: 'https://elsewhere.invalid/grade' },
    { ...config(), identity: 'invalid\nidentity' },
    { ...config(), student: { ...config().student, year: '115' } },
    { ...config(), student: { ...config().student, year: ['113'] } },
    { ...config(), student: { ...config().student, years: [['113']] } },
    { ...config(), student: { ...config().student, year: '113&stno=499999999' } },
  ])('rejects malformed or out-of-scope server config %#', async data => {
    const f = fixture(url => url === AUDIT ? html(configHtml(data)) : undefined);
    await expect(f.read()).rejects.toMatchObject({ code: 'unavailable' });
    expect(f.urls()).toEqual([AUDIT]);
  });

  it('parses only a JSON literal and never evaluates script expressions', async () => {
    const spy = vi.fn();
    vi.stubGlobal('creditAuditInjectedCode', spy);
    const script = `<script>window.gradeConfig = (globalThis.creditAuditInjectedCode(), ${JSON.stringify(config())});</script>`;
    const f = fixture(url => url === AUDIT ? html(script) : undefined);
    await expect(f.read()).rejects.toMatchObject({ code: 'unavailable' });
    expect(spy).not.toHaveBeenCalled();
    expect(f.urls()).toEqual([AUDIT]);
  });

  it('rejects ambiguous duplicate JSON config assignments', async () => {
    const page = configHtml() + configHtml();
    const f = fixture(url => url === AUDIT ? html(page) : undefined);
    await expect(f.read()).rejects.toMatchObject({ code: 'unavailable' });
    expect(f.urls()).toEqual([AUDIT]);
  });

  it.each(['<div>維護中</div>', '<section id="gradeSummary">0</section>', '<section id="gradeSummary">unknown</section>'])
  ('does not invent a successful zero-credit overview for %s', async overview => {
    const f = fixture(url => url === tabUrl(1) ? tabResponse(overview) : undefined);
    await expect(f.read()).rejects.toMatchObject({ code: 'unavailable' });
    expect(f.urls()).toEqual([AUDIT, tabUrl(1)]);
  });

  it('keeps an available overview when optional tabs have HTTP, JSON, and connection failures', async () => {
    const f = fixture(url => url === tabUrl(2) ? html('maintenance', 503)
      : url === tabUrl(3) ? html('not JSON')
        : url === tabUrl(4) ? Promise.reject(new Error('connection failed')) : undefined);
    const result = await f.read();
    expect(result.report).toMatchObject({ partial: true, summaryAvailability: 'available', earnedCreditsSubtotal: 7.25 });
    expect(result.report.generalEducation.every(section => section.availability === 'unavailable')).toBe(true);
    expect(result.report.graduationConditions.availability).toBe('unavailable');
    expect(f.urls()).toEqual([AUDIT, ...[1, 2, 3, 4].map(tab => tabUrl(tab))]);
  });

  it.each([
    () => html('login', 401),
    () => redirect('/signin'),
    () => Response.json({ success: false, message: '請重新登入' }),
    () => tabResponse('<form><input type="password" name="password"></form>'),
  ])('rejects session expiry on an optional tab instead of returning an authenticated-looking report %#', async response => {
    const f = fixture(url => url === tabUrl(2) ? response() : undefined);
    await expect(f.read()).rejects.toMatchObject({ code: 'session-expired' });
    expect(f.urls()).not.toContain(START);
  });

  it('never follows a SSO redirect to a different host or another campus function', async () => {
    for (const target of ['https://elsewhere.invalid/collect', 'https://alcat.pu.edu.tw/password.php']) {
      const f = fixture(url => url === START ? redirect(target) : undefined);
      await expect(f.read({})).rejects.toMatchObject({ code: 'unavailable' });
      expect(f.urls()).toEqual([START]);
    }
  });

  it.each([
    FORM_HTML.replace(POST, 'https://elsewhere.invalid/sso'),
    FORM_HTML.replace('score_query', 'grade_review'),
    FORM_HTML.replace('</form>', '<input name="chk" value="duplicate"></form>'),
  ])('rejects an untrusted or ambiguous auto-post form %#', async form => {
    const f = fixture(url => url === FORM ? html(form) : undefined);
    await expect(f.read({})).rejects.toMatchObject({ code: 'unavailable' });
    expect(f.urls()).toEqual([START, FORM]);
  });

  it('does not read the score-query redirect returned by the SSO POST', async () => {
    const f = fixture(url => url === POST ? redirect('https://elsewhere.invalid/untrusted-redirect', 'mypu=new-session; Path=/') : undefined);
    await f.read({});
    expect(f.urls().filter(url => !url.startsWith('https://alcat.pu.edu.tw'))).toEqual([POST, AUDIT, ...[1, 2, 3, 4].map(tab => tabUrl(tab))]);
  });

  it('keeps cookie domains isolated and applies cookie deletion without changing caller jars', async () => {
    const headers = new Headers();
    headers.append('set-cookie', 'mypu=rotated-mypu; Path=/; Domain=mypu.pu.edu.tw');
    headers.append('set-cookie', 'wrong=alcat-secret; Domain=alcat.pu.edu.tw');
    headers.append('set-cookie', 'parent=host-isolated-secret; Domain=.pu.edu.tw');
    headers.append('set-cookie', 'publicSuffix=outside-secret; Domain=edu.tw');
    headers.append('set-cookie', 'suffixTrick=outside-secret; Domain=evilpu.edu.tw');
    headers.append('set-cookie', 'old=; Max-Age=0; Path=/');
    const f = fixture(url => url === AUDIT ? new Response(configHtml(), { headers }) : undefined);
    const saved = { mypu: 'saved-mypu', old: 'old-cookie' };
    const result = await f.read({ mypuCookies: saved });
    expect(result.mypuCookies).toEqual({ mypu: 'rotated-mypu', parent: 'host-isolated-secret' });
    expect(saved).toEqual({ mypu: 'saved-mypu', old: 'old-cookie' });
    for (const [, init] of f.fetchImpl.mock.calls.slice(1))
      expect(header(init, 'cookie')).toBe('mypu=rotated-mypu; parent=host-isolated-secret');
  });

  it('bounds a declared oversized page before parsing and cancels its response body', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel });
    const response = new Response(body, { headers: { 'content-length': String(4 * 1024 * 1024 + 1) } });
    const f = fixture(url => url === AUDIT ? response : undefined);
    await expect(f.read()).rejects.toMatchObject({ code: 'unavailable' });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(f.urls()).toEqual([AUDIT]);
  });

  it('rejects a stream exceeding the size limit even when content-length is absent', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(4 * 1024 * 1024 + 1)); }, cancel,
    });
    const f = fixture(url => url === AUDIT ? new Response(body) : undefined);
    await expect(f.read()).rejects.toMatchObject({ code: 'unavailable' });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(f.urls()).toEqual([AUDIT]);
  });

  it('enforces the 35-second cap even if fetch ignores the abort signal', async () => {
    vi.useFakeTimers();
    const f = fixture(() => new Promise<Response>(() => {}), 90_000);
    const pending = f.read();
    const assertion = expect(pending).rejects.toMatchObject({ code: 'unavailable' });
    await vi.advanceTimersByTimeAsync(35_000);
    await assertion;
    expect(f.fetchImpl.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(f.urls()).toEqual([AUDIT]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels a stalled body read at the shared deadline', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const f = fixture(url => url === AUDIT ? new Response(new ReadableStream<Uint8Array>({ cancel })) : undefined, 25);
    const assertion = expect(f.read()).rejects.toMatchObject({ code: 'unavailable' });
    await vi.advanceTimersByTimeAsync(25);
    await assertion;
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('retains an already verified overview when an optional tab reaches the deadline', async () => {
    vi.useFakeTimers();
    const f = fixture(url => url === tabUrl(2) ? new Promise<Response>(() => {}) : undefined, 25);
    const pending = f.read();
    await vi.advanceTimersByTimeAsync(25);
    expect((await pending).report).toMatchObject({ partial: true, summaryAvailability: 'available', earnedCreditsSubtotal: 7.25 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('honors external cancellation even after the overview is available', async () => {
    vi.useFakeTimers();
    const signal = new AbortController();
    const f = fixture(url => url === tabUrl(2) ? new Promise<Response>(() => {}) : undefined);
    const assertion = expect(f.read({ signal: signal.signal, mypuCookies: { mypu: 'saved-mypu' } }))
      .rejects.toMatchObject({ code: 'cancelled' });
    await vi.advanceTimersByTimeAsync(0);
    expect(f.urls()).toContain(tabUrl(2));
    signal.abort();
    await assertion;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects an already cancelled read without contacting the school', async () => {
    const signal = new AbortController(); signal.abort();
    const f = fixture();
    await expect(f.read({ signal: signal.signal })).rejects.toMatchObject({ code: 'cancelled' });
    expect(f.fetchImpl).not.toHaveBeenCalled();
  });

  it('does not expose tokens or raw upstream errors in failures', async () => {
    const f = fixture(() => Promise.reject(new Error(`${NONCE}: saved-alcat fixture-sso-token`)));
    try {
      await f.read();
      throw new Error('Expected source failure');
    } catch (error) {
      expect(error).toMatchObject({ code: 'unavailable', message: '目前無法讀取校方學分試算。' });
      expect(String(error)).not.toMatch(/identity-token|saved-alcat|sso-token/);
    }
  });
});
