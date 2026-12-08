import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sha256 } from 'js-sha256';
import { TronClassSchoolSessionBridge } from './TronClassSchoolSessionBridge';

const fixture = vi.hoisted(() => ({
  account: 'a' as string | null, loading: false, pendingLogout: false,
  firebase: { currentUser: null as null | { uid: string; getIdTokenResult: () => Promise<{ claims: Record<string, unknown> }> } },
  status: vi.fn(), refresh: vi.fn(), signIn: vi.fn(), signOut: vi.fn(),
  settled: null as null | (() => void),
}));
vi.mock('@/features/nuni/Session', () => ({ useNuniSession: () => ({
  session: fixture.account ? { platformAccountId: fixture.account, context: `context-${fixture.account}` } : null,
  loading: fixture.loading, pendingLogout: fixture.pendingLogout, error: '',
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
beforeEach(() => {
  fixture.account = 'a'; fixture.loading = false; fixture.pendingLogout = false; fixture.firebase.currentUser = null;
  fixture.status.mockReset().mockResolvedValue({ connected: true, revision, account: 'account-a', expiresAt: new Date(expiresAt).toISOString() });
  fixture.refresh.mockReset().mockResolvedValue(undefined);
  fixture.signOut.mockReset().mockImplementation(async () => { fixture.firebase.currentUser = null; });
  fixture.signIn.mockReset().mockImplementation(async (_auth: unknown, token: string) => {
    const account = token.startsWith('token-b') ? 'b' : 'a';
    const user = { uid: `school-${account}`, getIdTokenResult: async () => ({ claims: {
      schoolId: 'pu', role: 'student', schoolIdentitySource: 'tronclass', tronClassOwnerKey: `platform:${account}`,
      tronClassGrantId: sha256(`platform:${account}`),
      bindingRevision: revision, schoolIdentityExpiresAt: String(expiresAt),
    } }) };
    fixture.firebase.currentUser = user;
    return { user };
  });
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(receipt())));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('restores a bound campus identity on startup and refreshes existing Firebase readers', async () => {
  render(<TronClassSchoolSessionBridge />);
  await waitFor(() => expect(fixture.refresh).toHaveBeenCalledTimes(1));
  expect(fetch).toHaveBeenCalledWith('/api/tronclass/school-session', expect.objectContaining({
    method: 'POST', credentials: 'same-origin', body: JSON.stringify({ expectedRevision: revision }),
    headers: expect.objectContaining({ 'X-Campus-Session': 'context-a' }),
  }));
  expect(fixture.firebase.currentUser?.uid).toBe('school-a');
});

it('picks up a new binding without a second school login', async () => {
  fixture.status.mockResolvedValueOnce({ connected: false, revision: null, account: null, expiresAt: null });
  render(<TronClassSchoolSessionBridge />);
  await waitFor(() => expect(fixture.status).toHaveBeenCalledTimes(1));
  await act(async () => { fixture.settled?.(); });
  await waitFor(() => expect(fixture.refresh).toHaveBeenCalledTimes(1));
  expect(fixture.signIn).toHaveBeenCalledTimes(1);
});

it('clears only the derived Firebase session when the platform account logs out', async () => {
  const view = render(<TronClassSchoolSessionBridge />);
  await waitFor(() => expect(fixture.refresh).toHaveBeenCalledTimes(1));
  fixture.account = null;
  view.rerender(<TronClassSchoolSessionBridge />);
  await waitFor(() => expect(fixture.firebase.currentUser).toBeNull());
  expect(fixture.signOut).toHaveBeenCalledTimes(1);
});

it('rejects an A response that arrives after the provider has switched to B', async () => {
  let release!: (response: Response) => void;
  vi.mocked(fetch).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }))
    .mockResolvedValueOnce(Response.json(receipt('b')));
  const view = render(<TronClassSchoolSessionBridge />);
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  fixture.account = 'b';
  view.rerender(<TronClassSchoolSessionBridge />);
  await waitFor(() => expect(fixture.firebase.currentUser?.uid).toBe('school-b'));
  await act(async () => { release(Response.json(receipt('a'))); });
  expect(fixture.signIn).toHaveBeenCalledTimes(1);
  expect(fixture.firebase.currentUser?.uid).toBe('school-b');
});

it('keeps role-unverified separate from disconnected and provides one manual retry', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED' }, { status: 403 }))
    .mockResolvedValueOnce(Response.json(receipt()));
  render(<TronClassSchoolSessionBridge />);
  await screen.findByText('學校帳號已連結，目前尚未取得學生或教師身分。');
  expect(fixture.signIn).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '重新確認校園身分' }));
  await waitFor(() => expect(fixture.refresh).toHaveBeenCalledTimes(1));
  expect(fetch).toHaveBeenCalledTimes(2);
});
