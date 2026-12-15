import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GoogleLoginComplete } from './GoogleLoginComplete';
import { CampusAccountEntry } from '../../campus/CampusAccountEntry';
import { ACCOUNT_LOGIN_FLOW_KEY, ACCOUNT_LOGIN_LOCK } from '@/lib/accountLoginCoordination';
import { GOOGLE_LOGIN_DELIVERY_PATH } from '@/lib/googleLoginDeliveryContract';

const state = 's'.repeat(43), destination = '/food?campus=pu#order';
const mocks = vi.hoisted(() => ({ fetch: vi.fn(), replace: vi.fn(), refresh: vi.fn(), requestLock: vi.fn(),
  auth: { loading: false, pendingLogout: false, error: '', session: null as null | { platformAccountId: string; context: string } } }));
vi.mock('@/features/nuni/Session', () => ({ useNuniSession: () => ({ ...mocks.auth, refresh: mocks.refresh }) }));
const originalLocks = Object.getOwnPropertyDescriptor(navigator, 'locks');
let locks = { held: false };
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const entry = () => <GoogleLoginComplete state={state} returnUrl={destination} />;
const campus = () => <CampusAccountEntry capability={{ available: true, schools: [{ schoolId: 'pu', name: '靜宜大學' }], provider: 'tronclass' }} returnUrl={destination} />;
function fillCampus(form: HTMLElement) {
  const fields = within(form);
  fireEvent.change(fields.getByLabelText('TronClass 帳號'), { target: { value: 'synthetic.user' } });
  fireEvent.change(fields.getByLabelText('密碼'), { target: { value: 'synthetic-password' } });
  fireEvent.click(fields.getByRole('checkbox', { name: /我已閱讀/ }));
  fireEvent.click(fields.getByRole('checkbox', { name: '我已滿 18 歲。' }));
  fireEvent.click(fields.getByRole('checkbox', { name: /我確認這是自己的 TronClass 帳號/ }));
}
beforeEach(() => {
  mocks.auth = { loading: false, pendingLogout: false, error: '', session: null };
  mocks.fetch.mockReset(); mocks.replace.mockReset(); mocks.refresh.mockReset().mockResolvedValue(undefined);
  const currentLocks = { held: false }; locks = currentLocks;
  mocks.requestLock.mockReset().mockImplementation(async (name: string, options: LockOptions, callback: (lock: Lock | null) => Promise<unknown>) => {
    expect(name).toBe(ACCOUNT_LOGIN_LOCK); expect(options).toEqual({ mode: 'exclusive', ifAvailable: true });
    if (currentLocks.held) return callback(null);
    currentLocks.held = true;
    try { return await callback({ name, mode: 'exclusive' }); } finally { currentLocks.held = false; }
  });
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: mocks.requestLock } });
  vi.stubGlobal('fetch', mocks.fetch); vi.stubGlobal('location', { ...window.location, replace: mocks.replace });
});
afterEach(() => {
  if (originalLocks) Object.defineProperty(navigator, 'locks', originalLocks); else Reflect.deleteProperty(navigator, 'locks');
  vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers();
});

it('uses one shared browser flow, sends only opaque state, and keeps the lock through navigation', async () => {
  mocks.fetch.mockResolvedValueOnce(response({ returnUrl: destination }));
  mocks.replace.mockImplementation(() => expect(locks.held).toBe(true));
  render(entry());
  await waitFor(() => expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(destination));
  expect(mocks.fetch).toHaveBeenCalledTimes(1);
  const [path, options] = mocks.fetch.mock.calls[0];
  expect(path).toBe(GOOGLE_LOGIN_DELIVERY_PATH);
  expect(options).toMatchObject({ method: 'POST', credentials: 'same-origin', redirect: 'error', cache: 'no-store' });
  expect(JSON.parse(options.body)).toEqual({ state, browserFlow: localStorage.getItem(ACCOUNT_LOGIN_FLOW_KEY) });
  expect(localStorage.getItem(ACCOUNT_LOGIN_FLOW_KEY)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(locks.held).toBe(false);
});
it.each([
  { returnUrl: '/?campus=pu', remembered: true },
  { returnUrl: destination, remembered: false },
])('marks only a sign-in back to the home page for the workbench landing ($returnUrl)', async ({ returnUrl, remembered }) => {
  sessionStorage.clear();
  mocks.fetch.mockResolvedValueOnce(response({ returnUrl }));
  render(<GoogleLoginComplete state={state} returnUrl={returnUrl} />);
  await waitFor(() => expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(returnUrl));
  expect(sessionStorage.getItem('campus:signed-in-landing') !== null).toBe(remembered);
  sessionStorage.clear();
});
it('makes exactly one attempt under Strict Mode', async () => {
  mocks.fetch.mockResolvedValueOnce(response({ returnUrl: destination }));
  render(<StrictMode>{entry()}</StrictMode>);
  await waitFor(() => expect(mocks.replace).toHaveBeenCalledOnce()); expect(mocks.fetch).toHaveBeenCalledOnce();
});
it.each(['loading', 'pendingLogout', 'error', 'signed-in'])('does not post while the current account is %s', async condition => {
  if (condition === 'signed-in') mocks.auth.session = { platformAccountId: 'pa_other', context: 'b'.repeat(43) };
  else if (condition === 'error') mocks.auth.error = 'unavailable';
  else mocks.auth[condition as 'loading' | 'pendingLogout'] = true;
  render(entry()); await act(async () => {});
  expect(mocks.fetch).not.toHaveBeenCalled(); expect(mocks.requestLock).not.toHaveBeenCalled();
  expect(mocks.replace).not.toHaveBeenCalled();
});
it('starts only after the initial account check completes with no active account', async () => {
  mocks.auth.loading = true; mocks.fetch.mockResolvedValueOnce(response({ returnUrl: destination }));
  const view = render(entry()); expect(mocks.fetch).not.toHaveBeenCalled();
  mocks.auth.loading = false; view.rerender(entry());
  await waitFor(() => expect(mocks.replace).toHaveBeenCalledOnce());
});
it('does not acquire the lock or post when first rendered in a background document', async () => {
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  const view = render(entry()); await screen.findByRole('alert');
  expect(mocks.requestLock).not.toHaveBeenCalled(); expect(mocks.fetch).not.toHaveBeenCalled();
  visibility.mockReturnValue('visible'); fireEvent(document, new Event('visibilitychange'));
  view.rerender(entry()); await act(async () => {});
  expect(mocks.fetch).not.toHaveBeenCalled(); expect(mocks.replace).not.toHaveBeenCalled();
});
it.each(['SESSION_CHANGED', 'GOOGLE_LOGIN_EXPIRED', 'SERVICE_UNAVAILABLE'])('keeps the original task on %s without navigating or retrying', async error => {
  mocks.fetch.mockResolvedValueOnce(response({ error }, 409));
  const view = render(entry()); await screen.findByRole('alert');
  expect(screen.getByRole('link', { name: '返回原任務' }).getAttribute('href')).toBe(destination);
  const recovery = new URL(screen.getByRole('link', { name: '重新登入' }).getAttribute('href')!, 'https://nuni.tw');
  expect(recovery.searchParams.get('returnUrl')).toBe(destination);
  expect(recovery.searchParams.get('issue')).toBe(error === 'SESSION_CHANGED' ? 'session_changed' : error === 'GOOGLE_LOGIN_EXPIRED' ? 'expired' : 'unavailable');
  view.rerender(entry()); expect(mocks.fetch).toHaveBeenCalledOnce(); expect(mocks.replace).not.toHaveBeenCalled();
});
it('preserves merchant recovery and rejects a duplicate/invalid state without making requests', async () => {
  render(<GoogleLoginComplete state="invalid" returnUrl="/merchant/workspace" />);
  await screen.findByRole('alert');
  expect(screen.getByRole('link', { name: '重新登入' }).getAttribute('href')).toContain('/login?issue=expired&returnUrl=');
  expect(mocks.fetch).not.toHaveBeenCalled();
});
it('holds the shared lock through a slow response body, preventing a simultaneous campus login', async () => {
  const body = deferred<unknown>();
  mocks.fetch.mockResolvedValueOnce({ ok: true, headers: new Headers({ 'Content-Type': 'application/json' }), json: () => body.promise });
  render(entry()); await waitFor(() => expect(mocks.fetch).toHaveBeenCalledOnce());
  expect(locks.held).toBe(true);
  const other = render(campus()); const form = within(other.container).getByRole('form'); fillCampus(form); fireEvent.submit(form);
  expect(await within(other.container).findByRole('alert')).toHaveProperty('textContent', '另一個視窗正在處理 TronClass 登入，請等候該操作完成後再試。');
  expect(mocks.fetch).toHaveBeenCalledOnce();
  await act(async () => body.resolve({ returnUrl: destination }));
  expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(destination); expect(locks.held).toBe(false);
});
it('cannot begin Google delivery while a campus login already holds the same lock', async () => {
  const pending = deferred<Response>(); mocks.fetch.mockReturnValueOnce(pending.promise);
  const first = render(campus()); const form = within(first.container).getByRole('form'); fillCampus(form); fireEvent.submit(form);
  const second = render(entry());
  expect(await within(second.container).findByRole('alert')).toHaveProperty('textContent', '另一個視窗正在處理登入，請等候該操作完成後再試。');
  expect(mocks.fetch).toHaveBeenCalledOnce(); expect(locks.held).toBe(true);
  first.unmount(); await act(async () => pending.resolve(response({ next: '/auth/platform/campus/complete', mode: 'sign-in', state })));
  expect(locks.held).toBe(false); expect(mocks.fetch).toHaveBeenCalledOnce(); expect(mocks.replace).not.toHaveBeenCalled();
});
it.each(['cancel', 'unmount', 'account-change'])('keeps the shared lock after %s until an abort-ignoring response settles', async ending => {
  const pending = deferred<Response>(); mocks.fetch.mockReturnValueOnce(pending.promise);
  const view = render(entry()); await waitFor(() => expect(mocks.fetch).toHaveBeenCalledOnce());
  const signal = mocks.fetch.mock.calls[0][1].signal as AbortSignal;
  if (ending === 'cancel') fireEvent.click(screen.getByRole('button', { name: '取消等待' }));
  else if (ending === 'unmount') view.unmount();
  else { mocks.auth.session = { platformAccountId: 'pa_other', context: 'other' }; view.rerender(entry()); }
  expect(signal.aborted).toBe(true); expect(locks.held).toBe(true);
  mocks.auth.session = null;
  const second = render(entry()); await within(second.container).findByRole('alert');
  expect(mocks.fetch).toHaveBeenCalledOnce();
  await act(async () => pending.resolve(response({ returnUrl: destination })));
  expect(locks.held).toBe(false); expect(mocks.replace).not.toHaveBeenCalled();
});
it('times out without retrying or accepting a delayed successful response', async () => {
  vi.useFakeTimers(); const pending = deferred<Response>(); mocks.fetch.mockReturnValueOnce(pending.promise);
  render(entry()); await act(async () => {});
  expect(mocks.fetch).toHaveBeenCalledOnce(); await act(async () => vi.advanceTimersByTimeAsync(20_001));
  expect(screen.getByRole('alert')).toBeTruthy(); expect((mocks.fetch.mock.calls[0][1].signal as AbortSignal).aborted).toBe(true);
  await act(async () => pending.resolve(response({ returnUrl: destination })));
  expect(mocks.fetch).toHaveBeenCalledOnce(); expect(mocks.replace).not.toHaveBeenCalled(); expect(locks.held).toBe(false);
});
it.each(['locks', 'storage'])('fails before posting when %s coordination is unavailable', async unavailable => {
  if (unavailable === 'locks') Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
  else vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw Error('denied'); });
  render(entry()); await screen.findByRole('alert'); expect(mocks.fetch).not.toHaveBeenCalled(); expect(mocks.replace).not.toHaveBeenCalled();
});
it.each([{ returnUrl: 'https://outside.example' }, { returnUrl: '/auth/platform/start' }, { error: 'untrusted upstream detail' }, null])('does not accept malformed successful data: %j', async reply => {
  mocks.fetch.mockResolvedValueOnce(response(reply)); render(entry()); await screen.findByRole('alert');
  expect(mocks.replace).not.toHaveBeenCalled(); expect(screen.queryByText('untrusted upstream detail')).toBeNull();
});
it('does not read storage or post after a late Web Lock grant has been cancelled', async () => {
  const grant = deferred<Lock>();
  mocks.requestLock.mockImplementationOnce(async (_name: string, _options: LockOptions, callback: (lock: Lock) => Promise<void>) => callback(await grant.promise));
  const storage = vi.spyOn(Storage.prototype, 'getItem');
  render(entry()); await screen.findByRole('button', { name: '取消等待' });
  fireEvent.click(screen.getByRole('button', { name: '取消等待' }));
  await act(async () => grant.resolve({ name: ACCOUNT_LOGIN_LOCK, mode: 'exclusive' }));
  expect(storage).not.toHaveBeenCalled(); expect(mocks.fetch).not.toHaveBeenCalled();
});
