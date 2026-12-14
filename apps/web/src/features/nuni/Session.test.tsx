import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WAKE_REQUEST_TIMEOUT_MS, withWakeRetry } from '@campus/shared/src/wakeAwareRequest';
import { browserRequest, NuniSessionProvider, useNuniSession } from './Session';
import {
  clearTronClassSnapshotContinuity,
  publishTronClassSnapshot,
  readTronClassSnapshot,
} from '@/lib/tronClassSnapshotContinuity';
import type { TronClassConnection } from '@/lib/tronClassIntegrationTypes';
import { clearPuTimetableSnapshots, PuTimetableStore } from '@/lib/puTimetableSnapshot';
import type { PuTimetableConnection, PuTimetableSnapshot } from '@/lib/puTimetable';

const accountA = 'pa_11111111-1111-4111-8111-111111111111';
const accountB = 'pa_22222222-2222-4222-8222-222222222222';
const contextA = 'a'.repeat(43);
const contextB = 'b'.repeat(43);
const snapshotScope = { kind: 'platform' as const, accountId: accountA, context: contextA, schoolId: 'pu' as const };
const schoolConnection: TronClassConnection = {
  schoolId: 'pu', connected: true, revision: 'a'.repeat(32),
  account: 'student-a', userName: '同學', expiresAt: null,
};
function rememberSchoolWork() {
  expect(publishTronClassSnapshot(snapshotScope, schoolConnection.revision!, {
    revision: schoolConnection.revision!, fetchedAt: new Date().toISOString(),
    courses: [], homework: [], announcements: [], materials: [], errors: [], partial: false,
  }, 'all')).toBe(true);
}
const signed = (account = accountA, context = contextA) => ({
  authenticated: true,
  platformAccountId: account,
  isPlatformOperator: false,
  context,
});
const response = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const fetcher = vi.fn();

function View() {
  const { session, loading, error, refresh, logout, pendingLogout } = useNuniSession();
  return (
    <>
      <output>{session?.platformAccountId || 'signed-out'}</output>
      <p>{error}</p>
      <span>{loading ? 'checking' : 'ready'}</span>
      <span>{pendingLogout ? 'pending' : 'settled'}</span>
      <button onClick={refresh}>refresh</button>
      <button onClick={logout}>logout</button>
    </>
  );
}
beforeEach(() => {
  clearTronClassSnapshotContinuity();
  clearPuTimetableSnapshots();
  vi.stubGlobal('fetch', fetcher.mockReset());
});
afterEach(() => {
  clearTronClassSnapshotContinuity();
  clearPuTimetableSnapshots();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function rememberPuTimetable() {
  const connection: PuTimetableConnection = { kind: 'pu-timetable-connection', ownerUid: 'school-a', schoolId: 'pu',
    connected: true, revision: 'a'.repeat(32), expiresAt: new Date(Date.now() + 86_400_000).toISOString() };
  const value: PuTimetableSnapshot = { kind: 'pu-timetable', ownerUid: 'school-a', schoolId: 'pu', revision: connection.revision!,
    expiresAt: connection.expiresAt!, fetchedAt: new Date().toISOString(), semester: '1151', partial: false,
    courses: [{ code: 'C', name: '課表私人課程', meetings: [{ dayOfWeek: 1, startPeriod: 2, endPeriod: 2, startTime: '09:10', endTime: '10:00', location: 'A101' }] }] };
  const saved = new PuTimetableStore({ uid: 'school-a', schoolId: 'pu', loginScope: contextA }, {
    status: async () => connection, read: async () => value, connect: async () => value,
  });
  await saved.load(); saved.retire();
  const key = Object.keys(localStorage).find(key => key.startsWith('nuni-pu-timetable:v1:'))!;
  expect(localStorage.getItem(key)).toContain('課表私人課程');
  return key;
}

it.each([
  { account: accountB, context: contextA }, { account: accountA, context: contextB },
])('clears actual persisted E-campus rows after a verified platform identity change: %j', async next => {
  fetcher.mockResolvedValueOnce(response(signed()));
  render(<NuniSessionProvider><View /></NuniSessionProvider>); await screen.findByText(accountA);
  const key = await rememberPuTimetable();
  fetcher.mockResolvedValueOnce(response(signed(next.account, next.context)));
  fireEvent.click(screen.getByText('refresh'));
  await waitFor(() => expect(localStorage.getItem(key)).toBeNull());
});

it('keeps E-campus persistence on same-session checks and temporary failure, but clears on authoritative rejection', async () => {
  fetcher.mockResolvedValueOnce(response(signed()));
  render(<NuniSessionProvider><View /></NuniSessionProvider>); await screen.findByText(accountA);
  const key = await rememberPuTimetable();
  fetcher.mockRejectedValueOnce(new TypeError('offline')); fireEvent.click(screen.getByText('refresh'));
  await screen.findByText('無法確認登入狀態，請重新連線後再試。'); expect(localStorage.getItem(key)).not.toBeNull();
  fetcher.mockResolvedValueOnce(response(signed())); fireEvent.click(screen.getByText('refresh'));
  await screen.findByText(accountA); expect(localStorage.getItem(key)).not.toBeNull();
  fetcher.mockResolvedValueOnce(response({ error: 'SESSION_REVOKED' }, 403)); fireEvent.click(screen.getByText('refresh'));
  await waitFor(() => expect(localStorage.getItem(key)).toBeNull());
});

function useFakeRequestTimeouts() {
  vi.useFakeTimers();
  // Native AbortSignal.timeout does not follow Vitest's clock in every runtime.
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((milliseconds) => {
    const controller = new AbortController();
    setTimeout(
      () => controller.abort(new DOMException('The request timed out.', 'TimeoutError')),
      milliseconds,
    );
    return controller.signal;
  });
}

it('encodes food cursors as data while preserving origin and session restrictions', async () => {
  fetcher.mockResolvedValue(response({ orders: [] }));
  await browserRequest('realms/school-one/food/orders', contextA, undefined, undefined, {
    cursor: 'abc+/=next&personId=other',
  });
  expect(fetcher).toHaveBeenCalledWith(
    '/api/nuni/realms/school-one/food/orders?cursor=abc%2B%2F%3Dnext%26personId%3Dother',
    expect.objectContaining({
      method: 'GET',
      redirect: 'error',
      headers: { 'X-Campus-Session': contextA },
    }),
  );
  await expect(browserRequest('//foreign.test', contextA)).rejects.toMatchObject({
    code: 'INVALID_REQUEST',
  });
  await expect(
    browserRequest('realms/school-one/food/orders', contextA, {}, undefined, { cursor: 'abc' }),
  ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('keeps a GET alive past 12 seconds while the BFF finishes its second upstream attempt', async () => {
  useFakeRequestTimeouts();
  const payload = { workspaces: [] };
  let attempts = 0;
  const upstream = vi.fn(
    (signal: AbortSignal) =>
      new Promise<Response>((resolve, reject) => {
        attempts += 1;
        let ready: ReturnType<typeof setTimeout> | undefined;
        const abort = () => {
          clearTimeout(ready);
          reject(signal.reason);
        };
        signal.addEventListener('abort', abort, { once: true });
        // The cold first attempt times out; the warm retry answers three seconds later.
        if (attempts === 2)
          ready = setTimeout(() => {
            signal.removeEventListener('abort', abort);
            resolve(response(payload));
          }, 3000);
      }),
  );
  fetcher.mockImplementation(
    (_path: string, init: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        const signal = init.signal!;
        const abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        // Model the existing BFF retry, without adding a second browser request.
        void withWakeRetry(upstream, { timeoutMs: WAKE_REQUEST_TIMEOUT_MS }).then((result) => {
          signal.removeEventListener('abort', abort);
          resolve(result);
        }, reject);
      }),
  );
  const outcome = browserRequest('class-workspaces', contextA).then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await vi.advanceTimersByTimeAsync(12_000);
  expect(upstream).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[0][1].signal.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1000);
  await expect(outcome).resolves.toEqual({ value: payload });
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0][1]).toMatchObject({
    method: 'GET',
    credentials: 'same-origin',
    redirect: 'error',
    headers: { 'X-Campus-Session': contextA },
  });
});

it.each(['POST', 'PUT'] as const)('keeps %s at 12 seconds without retrying', async (method) => {
  useFakeRequestTimeouts();
  fetcher.mockImplementation(
    (_path: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init.signal!;
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      }),
  );
  const outcome = browserRequest('class-workspaces', contextA, {}, method).catch(
    (error: unknown) => error,
  );
  await vi.advanceTimersByTimeAsync(11_999);
  expect(fetcher.mock.calls[0][1].signal.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  await expect(outcome).resolves.toMatchObject({ name: 'TimeoutError' });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('discards a delayed session read after logout has started', async () => {
  let finishRead!: (response: Response) => void;
  fetcher.mockResolvedValueOnce(response(signed()));
  render(
    <NuniSessionProvider>
      <View />
    </NuniSessionProvider>,
  );
  await screen.findByText(accountA);
  rememberSchoolWork();
  fetcher.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishRead = resolve;
      }),
  );
  fireEvent.click(screen.getByText('refresh'));
  fetcher
    .mockResolvedValueOnce(response(signed()))
    .mockResolvedValueOnce(response({ authenticated: false }));
  fireEvent.click(screen.getByText('logout'));
  expect(readTronClassSnapshot(snapshotScope, schoolConnection)).toBeNull();
  await waitFor(() => expect(screen.getByText('settled')).toBeTruthy());
  await act(async () => {
    finishRead(response(signed()));
  });
  expect(screen.queryByText(accountA)).toBeNull();
});

it('does not revoke another account when the cookie changes after the page was opened', async () => {
  fetcher
    .mockResolvedValueOnce(response(signed()))
    .mockResolvedValueOnce(response(signed(accountB, contextB)));
  render(
    <NuniSessionProvider>
      <View />
    </NuniSessionProvider>,
  );
  await screen.findByText(accountA);
  fireEvent.click(screen.getByText('logout'));
  await screen.findByText('帳號已變更，請重新確認登入狀態。');
  expect(fetcher.mock.calls.every(([path]) => path === '/api/nuni/session')).toBe(true);
  expect(localStorage.getItem('campus-one.nuni.logout-pending')).toBeNull();
});

it('keeps data hidden across remounts when a logout response is lost', async () => {
  fetcher
    .mockResolvedValueOnce(response(signed()))
    .mockResolvedValueOnce(response(signed()))
    .mockRejectedValueOnce(new TypeError('offline'));
  const first = render(
    <NuniSessionProvider>
      <View />
    </NuniSessionProvider>,
  );
  await screen.findByText(accountA);
  fireEvent.click(screen.getByText('logout'));
  await screen.findByText('登出尚未完成，請重試以結束這次登入。');
  expect(localStorage.getItem('campus-one.nuni.logout-pending')).toBe(contextA);
  expect(screen.queryByText(accountA)).toBeNull();
  first.unmount();
  fetcher.mockResolvedValueOnce(response(signed()));
  render(
    <NuniSessionProvider>
      <View />
    </NuniSessionProvider>,
  );
  await screen.findByText('登出尚未完成，請重試以結束這次登入。');
  expect(screen.queryByText(accountA)).toBeNull();
  fetcher
    .mockResolvedValueOnce(response(signed()))
    .mockResolvedValueOnce(response({ authenticated: false }));
  fireEvent.click(screen.getByText('logout'));
  await waitFor(() => expect(localStorage.getItem('campus-one.nuni.logout-pending')).toBeNull());
  expect(screen.queryByText(accountA)).toBeNull();
});

it('keeps the same session mounted during revalidation and replaces it only after a verified account change', async () => {
  let finishRead!: (response: Response) => void;
  fetcher.mockResolvedValueOnce(response(signed()));
  render(
    <NuniSessionProvider>
      <View />
    </NuniSessionProvider>,
  );
  await screen.findByText(accountA);
  fetcher.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishRead = resolve;
      }),
  );
  fireEvent.click(screen.getByText('refresh'));
  expect(screen.getByText('checking')).toBeTruthy();
  expect(screen.getByText(accountA)).toBeTruthy();
  await act(async () => {
    finishRead(response(signed(accountB, contextB)));
  });
  await screen.findByText(accountB);
  expect(screen.queryByText(accountA)).toBeNull();
});

it('hydrates against the server loading markup after a restored session', async () => {
  fetcher.mockResolvedValue(response(signed()));
  const app = (
    <NuniSessionProvider>
      <View />
    </NuniSessionProvider>
  );
  const container = document.createElement('div');
  container.innerHTML = renderToString(app);
  document.body.append(container);
  expect(container.querySelector('span')?.textContent).toBe('checking');
  expect(container.querySelector('output')?.textContent).toBe('signed-out');
  const onRecoverableError = vi.fn();
  let root: Root | undefined;
  try {
    await act(async () => {
      root = hydrateRoot(container, app, { onRecoverableError });
    });
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(await screen.findByText(accountA)).toBeTruthy();
  } finally {
    await act(async () => root?.unmount());
    container.remove();
  }
});

it('keeps school snapshots through initial restoration, same-session checks and a temporary network failure', async () => {
  rememberSchoolWork();
  fetcher.mockResolvedValueOnce(response(signed()));
  render(<NuniSessionProvider><View /></NuniSessionProvider>);
  await screen.findByText(accountA);
  expect(readTronClassSnapshot(snapshotScope, schoolConnection)).not.toBeNull();
  let finishRead!: (response: Response) => void;
  fetcher.mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve; }));
  fireEvent.click(screen.getByText('refresh'));
  expect(readTronClassSnapshot(snapshotScope, schoolConnection)).not.toBeNull();
  await act(async () => finishRead(response(signed())));
  expect(readTronClassSnapshot(snapshotScope, schoolConnection)).not.toBeNull();
  fetcher.mockRejectedValueOnce(new TypeError('offline'));
  fireEvent.click(screen.getByText('refresh'));
  await screen.findByText('無法確認登入狀態，請重新連線後再試。');
  expect(screen.queryByText(accountA)).toBeNull();
  expect(readTronClassSnapshot(snapshotScope, schoolConnection)).not.toBeNull();
  fetcher.mockResolvedValueOnce(response(signed()));
  fireEvent.click(screen.getByText('refresh'));
  await screen.findByText(accountA);
  expect(readTronClassSnapshot(snapshotScope, schoolConnection)).not.toBeNull();
});

it.each([
  { account: accountB, context: contextA },
  { account: accountA, context: contextB },
])('forgets school snapshots after a verified identity or context change: %j', async next => {
  fetcher.mockResolvedValueOnce(response(signed()));
  render(<NuniSessionProvider><View /></NuniSessionProvider>);
  await screen.findByText(accountA);
  rememberSchoolWork();
  fetcher.mockResolvedValueOnce(response(signed(next.account, next.context)));
  fireEvent.click(screen.getByText('refresh'));
  await waitFor(() => expect(readTronClassSnapshot(snapshotScope, schoolConnection)).toBeNull());
});

it.each([
  { status: 200, body: { authenticated: false } },
  { status: 200, body: { ...signed(), pendingLogout: true } },
  { status: 401, body: { error: 'SIGN_IN_REQUIRED' } },
  { status: 403, body: { error: 'SESSION_REVOKED' } },
])('forgets school snapshots when the session is rejected or revoked: %j', async next => {
  fetcher.mockResolvedValueOnce(response(signed()));
  render(<NuniSessionProvider><View /></NuniSessionProvider>);
  await screen.findByText(accountA);
  rememberSchoolWork();
  fetcher.mockResolvedValueOnce(response(next.body, next.status));
  fireEvent.click(screen.getByText('refresh'));
  await waitFor(() => expect(readTronClassSnapshot(snapshotScope, schoolConnection)).toBeNull());
});

it('forgets private school snapshots when the platform auth provider is removed', async () => {
  fetcher.mockResolvedValueOnce(response(signed()));
  const view = render(<NuniSessionProvider><View /></NuniSessionProvider>);
  await screen.findByText(accountA);
  rememberSchoolWork();
  view.unmount();
  expect(readTronClassSnapshot(snapshotScope, schoolConnection)).toBeNull();
});

it('marks the first sign-in check as settled and keeps it settled through later re-checks', async () => {
  function Settled() {
    const { settled } = useNuniSession();
    return <i>{settled ? 'first-check-done' : 'first-check-running'}</i>;
  }
  let finishFirst!: (response: Response) => void;
  fetcher.mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }));
  render(
    <NuniSessionProvider>
      <View />
      <Settled />
    </NuniSessionProvider>,
  );
  expect(screen.getByText('first-check-running')).toBeTruthy();
  await act(async () => {
    finishFirst(response(signed()));
  });
  await screen.findByText(accountA);
  expect(screen.getByText('first-check-done')).toBeTruthy();
  fetcher.mockImplementationOnce(() => new Promise(() => undefined));
  fireEvent.click(screen.getByText('refresh'));
  expect(screen.getByText('checking')).toBeTruthy();
  expect(screen.getByText('first-check-done')).toBeTruthy();
});
