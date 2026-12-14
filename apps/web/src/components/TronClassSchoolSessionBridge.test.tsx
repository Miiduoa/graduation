import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sha256 } from 'js-sha256';
import { TronClassSchoolSessionBridge } from './TronClassSchoolSessionBridge';
import { TronClassIntegrationProvider } from './SchoolLmsReadonlyProvider';
import { SchoolSessionNotice, SchoolSessionNoticeProvider } from './SchoolSessionNotice';
import { SchoolSessionSignInContext } from './SchoolSessionSettling';
import { useContext } from 'react';
import { readVerifiedTronClassSchoolAccount } from '@campus/shared/src/tronClassSchoolSession';

const fixture = vi.hoisted(() => ({
  account: 'a' as string | null, context: null as string | null, loading: false, pendingLogout: false, error: '',
  firebase: { currentUser: null as null | { uid: string; getIdTokenResult: () => Promise<{ claims: Record<string, unknown> }> } },
  status: vi.fn(), refresh: vi.fn(), signIn: vi.fn(), signOut: vi.fn(), subscribe: vi.fn(),
  settled: null as null | (() => void),
  nuniSettled: true, sessionRevision: undefined as string | undefined,
}));
vi.mock('@/features/nuni/Session', () => ({ useNuniSession: () => ({
  session: fixture.account ? {
    platformAccountId: fixture.account, context: fixture.context ?? `context-${fixture.account}`,
    courseworkRevision: fixture.sessionRevision,
  } : null,
  loading: fixture.loading, pendingLogout: fixture.pendingLogout, error: fixture.error, settled: fixture.nuniSettled,
}) }));
vi.mock('./AuthGuard', () => ({ useAuth: () => ({ loading: false, authReady: true, refreshUser: fixture.refresh }) }));
vi.mock('@/lib/firebase', () => ({ getAuth: () => fixture.firebase, getDb: () => ({}) }));
vi.mock('firebase/firestore', () => ({ doc: () => ({}), getDocFromServer: async () => ({ data: () => undefined }) }));
vi.mock('firebase/auth', () => ({
  signInWithCustomToken: (...args: unknown[]) => fixture.signIn(...args),
  signOut: (...args: unknown[]) => fixture.signOut(...args),
}));
vi.mock('@/lib/tronClassIntegrationClient', () => ({ createTronClassClient: () => ({ status: fixture.status }) }));
vi.mock('@/lib/tronClassSnapshotContinuity', () => ({
  subscribeTronClassConnectionSettled: (_scope: unknown, callback: () => void) => {
    fixture.subscribe(_scope, callback);
    fixture.settled = callback;
    return () => { fixture.settled = null; };
  },
}));
const revision = 'a'.repeat(32);
const expiresAt = Date.now() + 86_400_000;
function receipt(account = 'a') {
  return { schoolId: 'pu', uid: `school-${account}`, role: 'student', customToken: `token-${account}-${'x'.repeat(30)}`,
    bindingRevision: revision, verifiedAt: Date.now(), expiresAt };
}
function SignInProbe() {
  const { settling, tronClass } = useContext(SchoolSessionSignInContext);
  return <output aria-label="sign-in">{`${settling ? 'settling' : 'settled'} ${tronClass ? 'tronclass' : 'none'}`}</output>;
}
function Bridge({ enabled = true, presentNotice = true }: { enabled?: boolean; presentNotice?: boolean }) {
  return <TronClassIntegrationProvider enabled={enabled}><SchoolSessionNoticeProvider>
    <TronClassSchoolSessionBridge />{presentNotice && <SchoolSessionNotice />}<SignInProbe />
  </SchoolSessionNoticeProvider></TronClassIntegrationProvider>;
}
const signIn = () => screen.getByRole('status', { name: 'sign-in' }).textContent;
beforeEach(() => {
  fixture.account = 'a'; fixture.context = null; fixture.loading = false; fixture.pendingLogout = false; fixture.error = ''; fixture.firebase.currentUser = null;
  fixture.nuniSettled = true; fixture.sessionRevision = undefined;
  fixture.subscribe.mockReset();
  fixture.status.mockReset().mockResolvedValue({ connected: true, revision, account: 'account-a', expiresAt: new Date(expiresAt).toISOString() });
  fixture.refresh.mockReset().mockResolvedValue(undefined);
  fixture.signOut.mockReset().mockImplementation(async () => { fixture.firebase.currentUser = null; });
  fixture.signIn.mockReset().mockImplementation(async (_auth: unknown, token: string) => {
    const account = token.startsWith('token-b') ? 'b' : 'a';
    const user = { uid: `school-${account}`, getIdTokenResult: async () => ({ claims: {
      schoolId: 'pu', role: 'student', schoolIdentitySource: 'tronclass', schoolIdentityAuthorityVersion: '2', tronClassOwnerKey: `platform:${account}`,
      tronClassGrantId: sha256(`platform:${account}`),
      bindingRevision: revision, schoolIdentityExpiresAt: String(expiresAt),
    } }) };
    fixture.firebase.currentUser = user;
    return { user };
  });
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(receipt())));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('restores a bound campus identity on startup and refreshes existing Firebase readers', async () => {
  render(<Bridge />);
  await waitFor(() => expect(fixture.refresh).toHaveBeenCalledTimes(1));
  expect(fetch).toHaveBeenCalledWith('/api/tronclass/school-session', expect.objectContaining({
    method: 'POST', credentials: 'same-origin', body: JSON.stringify({ expectedRevision: revision }),
    headers: expect.objectContaining({ 'X-Campus-Session': 'context-a' }),
  }));
  expect(fixture.firebase.currentUser?.uid).toBe('school-a');
});

it('does not keep an in-flight school login after a connection-settled event with no revision', async () => {
  let release!: (response: Response) => void;
  vi.mocked(fetch).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }))
    .mockResolvedValueOnce(Response.json(receipt()));
  render(<Bridge />);
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  await act(async () => { fixture.settled?.(); });
  await waitFor(() => expect(fixture.status).toHaveBeenCalledTimes(2));
  await act(async () => { release(Response.json(receipt())); });
  await waitFor(() => expect(fixture.refresh).toHaveBeenCalledTimes(1));
  expect(fixture.signIn).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('rechecks after a connection-settled event that arrives while status is pending', async () => {
  let releaseStatus!: (value: unknown) => void;
  fixture.status.mockImplementationOnce(() => new Promise(resolve => { releaseStatus = resolve; }));
  render(<Bridge />);
  await waitFor(() => expect(fixture.status).toHaveBeenCalledTimes(1));
  await act(async () => { fixture.settled?.(); });
  await waitFor(() => expect(fixture.status).toHaveBeenCalledTimes(2));
  await act(async () => {
    releaseStatus({ connected: true, revision, account: 'account-a', expiresAt: new Date(expiresAt).toISOString() });
  });
  await waitFor(() => expect(fixture.refresh).toHaveBeenCalledTimes(1));
  expect(fixture.signIn).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('keeps Retry-After after a connection-settled event and does not send immediately', async () => {
  vi.useFakeTimers();
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: 'TRONCLASS_RATE_LIMITED' }, {
    status: 429, headers: { 'Retry-After': '60' },
  })).mockResolvedValueOnce(Response.json(receipt()));
  render(<Bridge />);
  await act(async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  });
  expect(fetch).toHaveBeenCalledTimes(1);
  await act(async () => { fixture.settled?.(); });
  expect(fetch).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(59_999); });
  expect(fetch).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  await act(async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fixture.signIn).toHaveBeenCalledTimes(1);
});

it('picks up a new binding without a second school login', async () => {
  fixture.status.mockResolvedValueOnce({ connected: false, revision: null, account: null, expiresAt: null });
  render(<Bridge />);
  await waitFor(() => expect(fixture.status).toHaveBeenCalledTimes(1));
  await act(async () => { fixture.settled?.(); });
  await waitFor(() => expect(fixture.refresh).toHaveBeenCalledTimes(1));
  expect(fixture.signIn).toHaveBeenCalledTimes(1);
});

it('clears only the derived Firebase session when the platform account logs out', async () => {
  const view = render(<Bridge />);
  await waitFor(() => expect(fixture.refresh).toHaveBeenCalledTimes(1));
  fixture.account = null;
  view.rerender(<Bridge />);
  await waitFor(() => expect(fixture.firebase.currentUser).toBeNull());
  expect(fixture.signOut).toHaveBeenCalledTimes(1);
});

it('rejects an A response that arrives after the provider has switched to B', async () => {
  let release!: (response: Response) => void;
  vi.mocked(fetch).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }))
    .mockResolvedValueOnce(Response.json(receipt('b')));
  const view = render(<Bridge />);
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  fixture.account = 'b';
  view.rerender(<Bridge />);
  await waitFor(() => expect(fixture.firebase.currentUser?.uid).toBe('school-b'));
  await act(async () => { release(Response.json(receipt('a'))); });
  expect(fixture.signIn).toHaveBeenCalledTimes(1);
  expect(fixture.firebase.currentUser?.uid).toBe('school-b');
});

it('keeps role-unverified separate from disconnected and provides one manual retry', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', schoolVerified: true }, { status: 403 }))
    .mockResolvedValueOnce(Response.json(receipt()));
  render(<Bridge />);
  await screen.findByText('TronClass 帳號已連結，目前尚未取得學生或教師身分。');
  expect(fixture.signIn).not.toHaveBeenCalled();
  expect(readVerifiedTronClassSchoolAccount()).toMatchObject({
    scopeKey: JSON.stringify(['a', 'context-a']), ownerKey: 'platform:a', bindingRevision: revision,
  });
  fireEvent.click(screen.getByRole('button', { name: '重新確認校園身分' }));
  await waitFor(() => expect(fixture.refresh).toHaveBeenCalledTimes(1));
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(readVerifiedTronClassSchoolAccount()).toBeNull();
});

it.each([
  [403, { error: 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED' }, '校方尚未提供學生或教師身分，請重新確認。'],
  [403, { error: 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', schoolVerified: false }, '校方尚未提供學生或教師身分，請重新確認。'],
  [502, { error: 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', schoolVerified: true }, '校方尚未提供學生或教師身分，請重新確認。'],
  [403, { error: 'TRONCLASS_RECONNECT_REQUIRED', schoolVerified: true }, '學校連線已到期，請重新連線 TronClass。'],
])('does not claim a linked account for an incomplete endpoint proof (%s, %j)', async (status, body, message) => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json(body, { status }));
  render(<Bridge />);
  await screen.findByText(message);
  expect(screen.queryByText(/TronClass 帳號已連結/)).toBeNull();
  expect(readVerifiedTronClassSchoolAccount()).toBeNull();
  expect(fixture.signIn).not.toHaveBeenCalled();
});

it.each([
  [401, { error: 'TRONCLASS_RECONNECT_REQUIRED' }, '學校連線已到期，請重新連線 TronClass。'],
  [409, { error: 'TRONCLASS_BINDING_CHANGED' }, '學校連線已變更，請重新確認校園身分。'],
  [502, { error: 'IDENTITY_EVIDENCE_UNAVAILABLE' }, '暫時無法確認校園身分，請重新確認。'],
  [502, { error: 'CAMPUS_IDENTITY_UNVERIFIED' }, '暫時無法確認校園身分，請重新確認。'],
])('does not mint when school-session returns %s %j', async (status, body, message) => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json(body, { status }));
  render(<Bridge />);
  await screen.findByText(message);
  expect(readVerifiedTronClassSchoolAccount()).toBeNull();
  expect(fixture.signIn).not.toHaveBeenCalled();
});

it.each([false, undefined])('does not call TronClass or show a retry alert when integration is %s', async enabled => {
  await act(async () => { render(enabled === undefined ? <SchoolSessionNoticeProvider>
    <TronClassSchoolSessionBridge /><SchoolSessionNotice />
  </SchoolSessionNoticeProvider> : <Bridge enabled={false} />); });
  expect(fixture.status).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(fixture.signIn).not.toHaveBeenCalled();
  expect(screen.queryByRole('alert')).toBeNull();
});

it.each(['owner', 'context'])('clears the previous %s notice before the next status request resolves', async kind => {
  vi.mocked(fetch).mockResolvedValue(Response.json({ error: 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', schoolVerified: true }, { status: 403 }));
  const view = render(<Bridge />);
  await screen.findByRole('alert', { name: '校園身分同步' });
  let release!: (value: unknown) => void;
  fixture.status.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  if (kind === 'owner') fixture.account = 'b';
  else fixture.context = 'renewed-context-a';
  view.rerender(<Bridge />);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(readVerifiedTronClassSchoolAccount()).toBeNull();
  await waitFor(() => expect(fixture.status).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('alert')).toBeNull();
  await act(async () => { release({ connected: false, revision: null, account: null, expiresAt: null }); });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it.each(['disabled', 'loading', 'error', 'logout'])('clears the published notice immediately when %s', async kind => {
  vi.mocked(fetch).mockResolvedValue(Response.json({ error: 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', schoolVerified: true }, { status: 403 }));
  const view = render(<Bridge />);
  await screen.findByRole('alert', { name: '校園身分同步' });
  if (kind === 'loading') fixture.loading = true;
  if (kind === 'error') fixture.error = '暫時無法確認登入狀態';
  if (kind === 'logout') fixture.pendingLogout = true;
  view.rerender(<Bridge enabled={kind !== 'disabled'} />);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(readVerifiedTronClassSchoolAccount()).toBeNull();
  expect(fixture.status).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('remounts the page notice without restarting the global controller or its listeners', async () => {
  vi.mocked(fetch).mockResolvedValue(Response.json({ error: 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', schoolVerified: true }, { status: 403 }));
  const listener = vi.spyOn(document, 'addEventListener');
  try {
    const view = render(<Bridge />);
    await screen.findByRole('alert', { name: '校園身分同步' });
    const settled = fixture.settled;
    view.rerender(<Bridge presentNotice={false} />);
    expect(screen.queryByRole('alert')).toBeNull();
    view.rerender(<Bridge />);
    expect(screen.getByRole('alert', { name: '校園身分同步' })).toBeTruthy();
    expect(fixture.status).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fixture.subscribe).toHaveBeenCalledTimes(1);
    expect(fixture.settled).toBe(settled);
    expect(listener.mock.calls.filter(([type]) => type === 'visibilitychange')).toHaveLength(1);
  } finally { listener.mockRestore(); }
});

it('preserves an independent school login while integration is disabled', async () => {
  const user = { uid: 'independent', getIdTokenResult: vi.fn(async () => ({ claims: { schoolId: 'pu', role: 'student' } })) };
  fixture.firebase.currentUser = user;
  render(<Bridge enabled={false} />);
  await waitFor(() => expect(user.getIdTokenResult).toHaveBeenCalled());
  expect(fixture.firebase.currentUser).toBe(user);
  expect(fixture.signOut).not.toHaveBeenCalled();
  expect(fixture.status).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('discards an exchange that finishes after integration is disabled', async () => {
  let release!: (value: Response) => void;
  vi.mocked(fetch).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const view = render(<Bridge />);
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  view.rerender(<Bridge enabled={false} />);
  await act(async () => { release(Response.json(receipt())); });
  expect(fixture.signIn).not.toHaveBeenCalled();
  expect(fixture.firebase.currentUser).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('shows syncing while a manual retry is in flight', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(
    Response.json({ error: 'TRONCLASS_AUTH_UNAVAILABLE' }, { status: 503 }));
  render(<Bridge />);
  await screen.findByText('校園身分服務暫時無法使用，請稍後重新確認。');
  let release!: (response: Response) => void;
  vi.mocked(fetch).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  fireEvent.click(screen.getByRole('button', { name: '重新確認校園身分' }));
  await screen.findByText('正在同步校園身分…');
  expect(screen.getByRole('button', { name: '重新確認校園身分' })).toHaveProperty('disabled', true);
  expect(screen.getByText('同步中')).toBeTruthy();
  await act(async () => { release(Response.json(receipt())); });
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
});

it('holds readers on loading until the first platform check and campus identity check finish', async () => {
  fixture.account = null; fixture.loading = true; fixture.nuniSettled = false;
  const view = render(<Bridge />);
  expect(signIn()).toBe('settling none');
  let release!: (response: Response) => void;
  vi.mocked(fetch).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  fixture.account = 'a'; fixture.loading = false; fixture.nuniSettled = true; fixture.sessionRevision = revision;
  view.rerender(<Bridge />);
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  expect(signIn()).toBe('settling tronclass');
  await act(async () => { release(Response.json(receipt())); });
  await waitFor(() => expect(signIn()).toBe('settled tronclass'));
  expect(fixture.firebase.currentUser?.uid).toBe('school-a');
});

it('keeps a TronClass sign-in signed in when the campus identity check fails', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: 'IDENTITY_EVIDENCE_UNAVAILABLE' }, { status: 502 }));
  render(<Bridge />);
  await screen.findByText('暫時無法確認校園身分，請重新確認。');
  expect(signIn()).toBe('settled tronclass');
  expect(fixture.signIn).not.toHaveBeenCalled();
});

it('ends the wait for a platform account that has no TronClass sign-in', async () => {
  fixture.status.mockReset().mockResolvedValue({ connected: false, revision: null, account: null, expiresAt: null });
  render(<Bridge />);
  await waitFor(() => expect(fixture.status).toHaveBeenCalled());
  await waitFor(() => expect(signIn()).toBe('settled none'));
  expect(fetch).not.toHaveBeenCalled();
});

it.each(['disabled', 'logout', 'error'])('never holds readers when the platform session is %s', async kind => {
  fixture.nuniSettled = false; fixture.sessionRevision = revision;
  if (kind === 'logout') fixture.pendingLogout = true;
  if (kind === 'error') fixture.error = 'offline';
  await act(async () => { render(<Bridge enabled={kind !== 'disabled'} />); });
  expect(signIn()).toBe('settled none');
});
