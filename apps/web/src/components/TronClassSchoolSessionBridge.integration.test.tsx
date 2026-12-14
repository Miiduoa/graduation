import { useEffect } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sha256 } from 'js-sha256';
import { notifyTronClassConnectionSettled } from '@/lib/tronClassSnapshotContinuity';
import { StudentCardPage } from '@/app/student-card/StudentCardPage';
import { AuthProvider, useAuth } from './AuthGuard';
import { SchoolSessionOwnerContext } from './SchoolSessionOwnerContext';
import { TronClassSchoolSessionBridge } from './TronClassSchoolSessionBridge';
import { TronClassIntegrationProvider } from './SchoolLmsReadonlyProvider';
import { SchoolSessionNotice, SchoolSessionNoticeProvider } from './SchoolSessionNotice';

type TestUser = {
  uid: string;
  getIdTokenResult(): Promise<{ claims: Record<string, unknown> }>;
  reload(): Promise<void>;
};
const fixture = vi.hoisted(() => ({
  account: 'pa_a' as string | null,
  platformLoading: false,
  firebase: { currentUser: null as TestUser | null },
  authChanged: null as null | ((user: TestUser | null) => Promise<void>),
  status: vi.fn(), signIn: vi.fn(), signOut: vi.fn(), profile: vi.fn(),
}));
vi.mock('@/features/nuni/Session', () => {
  const useSession = () => ({
    session: fixture.account ? { platformAccountId: fixture.account, context: `context-${fixture.account}` } : null,
    loading: fixture.platformLoading, pendingLogout: false, error: '',
  });
  return { useNuniSession: useSession, useOptionalNuniSession: useSession, browserRequest: async () => ({ demo: null }) };
});
vi.mock('@/components/SiteShell', () => ({ SiteShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock('@/components/SelectedSchoolProvider', () => ({ useSelectedSchool: () => ({
  selectedSchoolId: 'pu', selectedSchool: { id: 'pu', name: '靜宜大學' }, catalogStatus: 'ready', loading: false,
}) }));
vi.mock('@/features/auth/client', () => ({ getAuth: () => fixture.firebase }));
vi.mock('@/lib/firebase', () => ({ getAuth: () => fixture.firebase, getDb: () => ({}) }));
vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_auth: unknown, callback: (user: TestUser | null) => Promise<void>) => {
    fixture.authChanged = callback;
    void callback(fixture.firebase.currentUser);
    return () => { fixture.authChanged = null; };
  },
  signInWithCustomToken: (...args: unknown[]) => fixture.signIn(...args),
  signOut: (...args: unknown[]) => fixture.signOut(...args),
}));
vi.mock('firebase/firestore', () => ({ doc: () => ({}), getDocFromServer: () => fixture.profile() }));
vi.mock('@/lib/supabaseClient', () => ({ getSupabaseClient: () => null }));
vi.mock('@/lib/clearOwnedPuCampusSessions', () => ({ clearOwnedPuCampusSessions: async () => {} }));
vi.mock('@/lib/campusStoryBinding', () => ({ ensureCampusStoryBinding: async () => {} }));
vi.mock('@/lib/tronClassIntegrationClient', () => ({ createTronClassClient: () => ({ status: fixture.status }) }));

const revision = 'a'.repeat(32);
const expiresAt = Date.now() + 86_400_000;
const renders: { owner: string | null; uid: string | null; loading: boolean }[] = [];
const reads: { owner: string | null; uid: string }[] = [];
function makeUser(account = 'pa_a'): TestUser {
  return { uid: `school-${account}`, reload: vi.fn(async () => {}), getIdTokenResult: async () => ({ claims: {
    schoolId: 'pu', role: 'student', schoolIdentitySource: 'tronclass', schoolIdentityAuthorityVersion: '2', tronClassOwnerKey: `platform:${account}`,
    tronClassGrantId: sha256(`platform:${account}`), bindingRevision: revision, schoolIdentityExpiresAt: String(expiresAt),
  } }) };
}
function receipt(account = 'pa_a') {
  return { schoolId: 'pu', uid: `school-${account}`, role: 'student', customToken: `token-${account}-${'x'.repeat(30)}`,
    bindingRevision: revision, verifiedAt: Date.now(), expiresAt };
}
function Reader() {
  const auth = useAuth();
  renders.push({ owner: fixture.account, uid: auth.user?.uid ?? null, loading: auth.loading });
  useEffect(() => {
    if (auth.user && !auth.loading) reads.push({ owner: fixture.account, uid: auth.user.uid });
  }, [auth.user, auth.loading]);
  return <output>{auth.loading ? '確認校園身分中' : auth.user?.uid ?? '需要登入 TronClass'}</output>;
}
function View({ enabled = true, children = <Reader /> }: { enabled?: boolean; children?: React.ReactNode }) {
  const owner = fixture.account && !fixture.platformLoading
    ? JSON.stringify([fixture.account, `context-${fixture.account}`]) : null;
  return <AuthProvider><SchoolSessionOwnerContext.Provider value={owner}>
    <TronClassIntegrationProvider enabled={enabled}><SchoolSessionNoticeProvider>
      <TronClassSchoolSessionBridge /><SchoolSessionNotice />{children}
    </SchoolSessionNoticeProvider></TronClassIntegrationProvider>
  </SchoolSessionOwnerContext.Provider></AuthProvider>;
}
beforeEach(() => {
  fixture.account = 'pa_a'; fixture.platformLoading = false; fixture.firebase.currentUser = null;
  renders.length = 0; reads.length = 0;
  fixture.status.mockReset().mockResolvedValue({ connected: true, revision, account: 'school-a', expiresAt: new Date(expiresAt).toISOString() });
  fixture.profile.mockReset().mockResolvedValue({ data: () => undefined });
  fixture.signOut.mockReset().mockImplementation(async () => {
    fixture.firebase.currentUser = null;
    await fixture.authChanged?.(null);
  });
  fixture.signIn.mockReset().mockImplementation(async (_auth: unknown, token: string) => {
    const user = makeUser(token.startsWith('token-pa_b') ? 'pa_b' : 'pa_a');
    fixture.firebase.currentUser = user;
    void fixture.authChanged?.(user);
    return { user };
  });
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(receipt(fixture.account ?? 'pa_a'))));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('restores a persisted derived Firebase user through the real AuthProvider without an admission deadlock', async () => {
  fixture.firebase.currentUser = makeUser();
  let finish!: (value: Response) => void;
  vi.mocked(fetch).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(<View />);
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  expect(screen.getByText('確認校園身分中')).toBeTruthy();
  expect(reads).toEqual([]);
  await act(async () => { finish(Response.json(receipt())); });
  await screen.findByText('school-pa_a');
  expect(fixture.firebase.currentUser?.reload).toHaveBeenCalledTimes(1);
  expect(renders.every(row => row.loading || row.uid === 'school-pa_a')).toBe(true);
});

it('keeps an empty Firebase session loading while an existing binding is exchanged', async () => {
  let finish!: (value: Response) => void;
  vi.mocked(fetch).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(<View />);
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  expect(screen.queryByText('需要登入 TronClass')).toBeNull();
  expect(screen.getByText('確認校園身分中')).toBeTruthy();
  await act(async () => { finish(Response.json(receipt())); });
  await screen.findByText('school-pa_a');
});

it('does not admit a stale exchange after another tab reports a connection change', async () => {
  let finish!: (value: Response) => void;
  vi.mocked(fetch).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(Response.json(receipt()));
  render(<View />);
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  act(() => notifyTronClassConnectionSettled({
    kind: 'platform', accountId: 'pa_a', context: 'context-pa_a', schoolId: 'pu',
  }));
  await waitFor(() => expect(fixture.status).toHaveBeenCalledTimes(2));
  await act(async () => { finish(Response.json(receipt())); });
  await screen.findByText('school-pa_a');
  expect(fixture.signIn).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('opens the PU student card after the workspace reports a new binding in the same tab', async () => {
  fixture.status.mockResolvedValueOnce({ connected: false, revision: null, account: null, expiresAt: null });
  fixture.profile.mockResolvedValue({ exists: () => true, data: () => ({
    schoolId: 'pu', role: 'student', studentId: '410000001', displayName: '測試同學',
  }) });
  render(<View><StudentCardPage /></View>);
  const link = await screen.findByRole('link', { name: '連接 TronClass' });
  expect(link.getAttribute('href')).toBe('/tronclass?campus=pu&from=student-card');
  expect(fixture.signIn).not.toHaveBeenCalled();

  act(() => notifyTronClassConnectionSettled({ kind: 'platform', accountId: 'pa_a', context: 'context-pa_a', schoolId: 'pu' }));
  await screen.findByRole('article', { name: '學生證個人資料' });
  expect((screen.getByRole('button', { name: '取得驗證碼' }) as HTMLButtonElement).disabled).toBe(false);
  expect(screen.queryByRole('link', { name: '登入 TronClass' })).toBeNull();
  expect(fixture.signIn).toHaveBeenCalledTimes(1);
});

it('never renders or starts a private read for A in the first B render', async () => {
  const view = render(<View />);
  await screen.findByText('school-pa_a');
  let finish!: (value: Response) => void;
  vi.mocked(fetch).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  fixture.account = 'pa_b';
  view.rerender(<View />);
  expect(screen.queryByText('school-pa_a')).toBeNull();
  expect(renders.filter(row => row.owner === 'pa_b').every(row => row.uid !== 'school-pa_a')).toBe(true);
  expect(reads).not.toContainEqual({ owner: 'pa_b', uid: 'school-pa_a' });
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  await act(async () => { finish(Response.json(receipt('pa_b'))); });
  await screen.findByText('school-pa_b');
});

it('restores a retained school grant from a live profile mirror after the LMS binding is removed by retention', async () => {
  fixture.firebase.currentUser = makeUser();
  fixture.status.mockResolvedValue({ connected: false, revision: null, account: null, expiresAt: null });
  fixture.profile.mockResolvedValue({ data: () => ({ tronClassSchoolGrants: {
    [sha256('platform:pa_a')]: { authorityVersion: '2', ownerKey: 'platform:pa_a', bindingRevision: revision, role: 'student', expiresAt: new Date(expiresAt) },
  } }) });
  render(<View />);
  await screen.findByText('school-pa_a');
  expect(fixture.profile).toHaveBeenCalledTimes(1);
  expect(fixture.signIn).not.toHaveBeenCalled();
  expect(fixture.signOut).not.toHaveBeenCalled();
});

it('clears a revoked school grant when the live server profile no longer contains its mirror', async () => {
  fixture.firebase.currentUser = makeUser();
  fixture.status.mockResolvedValue({ connected: false, revision: null, account: null, expiresAt: null });
  render(<View />);
  await screen.findByText('需要登入 TronClass');
  expect(fixture.signOut).toHaveBeenCalledTimes(1);
  expect(reads).toEqual([]);
});

it('cleans a persisted derived user after auth initializes while integration is disabled, without exposing readers', async () => {
  fixture.firebase.currentUser = makeUser('pa_b');
  render(<View enabled={false} />);
  await screen.findByText('需要登入 TronClass');
  expect(fixture.signOut).toHaveBeenCalledTimes(1);
  expect(fixture.status).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(reads).toEqual([]);
  expect(screen.queryByRole('alert')).toBeNull();
});
