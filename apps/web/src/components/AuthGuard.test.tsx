import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot, type Root } from 'react-dom/client';
import { Suspense, useContext, useLayoutEffect } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { AuthGuard, AuthProvider, GuestAuthProvider, GuestOnly, useAuth } from './AuthGuard';
import { getAuth } from '@/features/auth/client';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import {
  clearTronClassSnapshotContinuity,
  publishTronClassSnapshot,
  readTronClassSnapshot,
} from '@/lib/tronClassSnapshotContinuity';
import type { TronClassConnection } from '@/lib/tronClassIntegrationTypes';
import { clearPuTimetableSnapshots, PuTimetableStore } from '@/lib/puTimetableSnapshot';
import type { PuTimetableConnection, PuTimetableSnapshot } from '@/lib/puTimetable';
import { SchoolSessionOwnerContext } from './SchoolSessionOwnerContext';
import { SchoolSessionSignInPublisherContext } from './SchoolSessionSettling';
import {
  SchoolSessionNoticeProvider,
  useSchoolSessionNoticePublisher,
  type SchoolSessionBridgeStatus,
} from './SchoolSessionNotice';
import { SignInPrompt } from './TronClassSignedIn';
const teachingSignOut = vi.hoisted(() => vi.fn());
const clearOwnedPuCampusSessions = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/lib/supabaseClient', () => ({
  getSupabaseClient: () => ({ auth: { signOut: teachingSignOut } }),
}));
vi.mock('@/features/auth/client', () => ({ getAuth: vi.fn() }));
vi.mock('firebase/auth', () => ({ onAuthStateChanged: vi.fn(), signOut: vi.fn() }));
vi.mock('@/lib/clearOwnedPuCampusSessions', () => ({
  clearOwnedPuCampusSessions,
}));
vi.mock('@/lib/campusStoryBinding', () => ({
  ensureCampusStoryBinding: vi.fn(async () => undefined),
}));
const snapshotScope = { kind: 'platform' as const, accountId: 'platform-a', context: 'context-a', schoolId: 'pu' as const };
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
async function rememberPuTimetable() {
  const connection: PuTimetableConnection = { kind: 'pu-timetable-connection', ownerUid: 'alice', schoolId: 'pu',
    connected: true, revision: 'a'.repeat(32), expiresAt: new Date(Date.now() + 86_400_000).toISOString() };
  const value: PuTimetableSnapshot = { kind: 'pu-timetable', ownerUid: 'alice', schoolId: 'pu', revision: connection.revision!,
    expiresAt: connection.expiresAt!, fetchedAt: new Date().toISOString(), semester: '1151', partial: false, courses: [] };
  const saved = new PuTimetableStore({ uid: 'alice', schoolId: 'pu', loginScope: 'firebase-login' }, {
    status: async () => connection, read: async () => value, connect: async () => value,
  });
  await saved.load(); saved.retire();
  const key = Object.keys(localStorage).find(key => key.startsWith('nuni-pu-timetable:v1:'))!;
  expect(localStorage.getItem(key)).not.toBeNull(); return key;
}
function Status() {
  const { user, loading } = useAuth();
  return <div>{loading ? 'Checking account' : user ? `Account ${user.uid}` : 'Signed out'}</div>;
}

const restoredOwner = JSON.stringify(['platform-restored', 'context-restored']);
const identityFailure = '校園身分暫時無法確認，請重新確認。';
const noRetry = () => undefined;

function RestoredBridgeState({
  scopeKey = restoredOwner,
  status = 'error',
  settling = false,
  busy = false,
  retry = noRetry,
}: {
  scopeKey?: string;
  status?: SchoolSessionBridgeStatus;
  settling?: boolean;
  busy?: boolean;
  retry?: () => void;
}) {
  const publishSignIn = useContext(SchoolSessionSignInPublisherContext);
  const publishNotice = useSchoolSessionNoticePublisher();
  useLayoutEffect(() => publishSignIn({ settling, tronClass: true }), [publishSignIn, settling]);
  useLayoutEffect(() => publishNotice({ scopeKey, status, busy, retry, message: identityFailure }),
    [publishNotice, scopeKey, status, busy, retry]);
  return null;
}

function PrivateSchoolPage() {
  const { user, loading } = useAuth();
  if (loading) return <p role="status">Checking private school account</p>;
  if (!user) return <SignInPrompt><a href="/login">Sign in</a></SignInPrompt>;
  return <p>Private school data: {user.uid}</p>;
}

function restoredSchoolUser(uid: string) {
  const user = { uid, getIdTokenResult: async () => ({ claims: { schoolIdentitySource: 'tronclass' } }) };
  vi.mocked(getAuth).mockReturnValue({ currentUser: user } as never);
  vi.mocked(onAuthStateChanged).mockImplementation((_auth, callback) => {
    void (callback as (user: unknown) => Promise<void>)(user);
    return () => {};
  });
  return user;
}
beforeEach(() => {
  clearTronClassSnapshotContinuity();
  clearPuTimetableSnapshots();
  vi.clearAllMocks();
  teachingSignOut.mockResolvedValue({ error: null });
  vi.mocked(signOut).mockResolvedValue();
});

it.each<SchoolSessionBridgeStatus>(['error', 'unverified'])(
  'shows recovery for a restored school token after its current identity check ends as %s',
  async status => {
    restoredSchoolUser(`restored-${status}`);
    const retry = vi.fn();
    render(
      <AuthProvider>
        <SchoolSessionOwnerContext.Provider value={restoredOwner}>
          <SchoolSessionNoticeProvider>
            <RestoredBridgeState status={status} retry={retry} />
            <PrivateSchoolPage />
          </SchoolSessionNoticeProvider>
        </SchoolSessionOwnerContext.Provider>
      </AuthProvider>,
    );
    await waitFor(() => expect(screen.getByRole('button', { name: '重新確認校園身分' })).toBeTruthy());
    expect(screen.getByRole('status').textContent).toBe(identityFailure);
    expect(screen.queryByText('Checking private school account')).toBeNull();
    expect(screen.queryByText(/Private school data:/)).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '重新確認校園身分' }));
    expect(retry).toHaveBeenCalledTimes(1);
  },
);

it.each([
  { name: 'an earlier account', scopeKey: JSON.stringify(['previous-account', 'previous-context']) },
  { name: 'a check still running', busy: true },
  { name: 'the first check still settling', settling: true },
  { name: 'an active retry', status: 'syncing' as const },
])('keeps a restored token private while the failure belongs to $name', async bridge => {
  restoredSchoolUser(`restored-${bridge.name.replaceAll(' ', '-')}`);
  const page = (recovery: boolean) => (
    <AuthProvider>
      <SchoolSessionOwnerContext.Provider value={restoredOwner}>
        <SchoolSessionNoticeProvider>
          <RestoredBridgeState {...(recovery ? {} : bridge)} />
          <PrivateSchoolPage />
        </SchoolSessionNoticeProvider>
      </SchoolSessionOwnerContext.Provider>
    </AuthProvider>
  );
  const view = render(page(false));
  await act(async () => undefined);
  expect(screen.getByText('Checking private school account')).toBeTruthy();
  expect(screen.queryByText(/Private school data:/)).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
  view.rerender(page(true));
  await waitFor(() => expect(screen.getByRole('button', { name: '重新確認校園身分' })).toBeTruthy());
  expect(screen.queryByText(/Private school data:/)).toBeNull();
});
it('keeps server and initial client markup stable even with a restored browser account', () => {
  vi.mocked(getAuth).mockReturnValue({ currentUser: { uid: 'alice' } } as never);
  expect(
    renderToString(
      <AuthProvider>
        <Status />
      </AuthProvider>,
    ),
  ).toContain('Checking account');
  expect(getAuth).not.toHaveBeenCalled();
});
it.each([
  { name: 'an unavailable auth service', restoredUser: undefined },
  { name: 'a signed-out account', restoredUser: null },
  { name: 'a restored account', restoredUser: { uid: 'alice' } },
])('hydrates a deferred account branch after resolving $name', async ({ restoredUser }) => {
  vi.mocked(getAuth).mockReturnValue(restoredUser === undefined ? null : ({} as never));
  vi.mocked(onAuthStateChanged).mockImplementation((_auth, callback) => {
    (callback as (user: unknown) => void)(restoredUser);
    return () => {};
  });
  function AccountPage() {
    const { user, loading } = useAuth();
    return loading ? (
      <div role="status">Checking account</div>
    ) : (
      <section aria-label="Account">{user ? `Account ${user.uid}` : 'Signed out'}</section>
    );
  }
  const app = (
    <AuthProvider>
      <Suspense fallback={<p role="status">Loading page</p>}>
        <AccountPage />
      </Suspense>
    </AuthProvider>
  );
  const container = document.createElement('div');
  container.innerHTML = renderToString(app);
  document.body.append(container);
  expect(container.querySelector('[role="status"]')?.textContent).toBe('Checking account');
  expect(getAuth).not.toHaveBeenCalled();
  const onRecoverableError = vi.fn();
  let root: Root | undefined;
  try {
    await act(async () => {
      root = hydrateRoot(container, app, { onRecoverableError });
    });
    expect(container.querySelector('section[aria-label="Account"]')?.textContent).toBe(
      restoredUser ? `Account ${restoredUser.uid}` : 'Signed out',
    );
    expect(onRecoverableError).not.toHaveBeenCalled();
  } finally {
    await act(async () => root?.unmount());
    container.remove();
  }
});
it('leaves loading when the service is unavailable without inventing an account', async () => {
  vi.mocked(getAuth).mockReturnValue(null);
  render(
    <AuthProvider>
      <Status />
    </AuthProvider>,
  );
  await waitFor(() => expect(screen.getByText('Signed out')).toBeTruthy());
  expect(onAuthStateChanged).not.toHaveBeenCalled();
});

it('preserves the school timetable query and section when redirecting a guest to login', () => {
  const location = {
    pathname: '/timetable',
    search: '?week=2026-10-05',
    hash: '#today',
    href: '',
  };
  vi.stubGlobal(
    'window',
    new Proxy(window, {
      get(target, property) {
        return property === 'location' ? location : Reflect.get(target, property);
      },
    }),
  );
  try {
    const view = render(
      <GuestAuthProvider>
        <AuthGuard>
          <p>私人課表</p>
        </AuthGuard>
      </GuestAuthProvider>,
    );
    const destination = new URL(location.href, 'https://campus.test');
    expect(destination.pathname).toBe('/login');
    expect(destination.searchParams.get('returnUrl')).toBe('/timetable?week=2026-10-05#today');
    expect(screen.queryByText('私人課表')).toBeNull();
    view.unmount();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('invalidates the separate teaching session on initial identity, account switch, and cross-tab logout', async () => {
  let changed!: (user: unknown) => void;
  vi.mocked(getAuth).mockReturnValue({} as never);
  vi.mocked(onAuthStateChanged).mockImplementation((_auth, callback) => {
    changed = callback as (user: unknown) => void;
    return () => {};
  });
  render(
    <AuthProvider>
      <Status />
    </AuthProvider>,
  );
  await act(async () => changed({ uid: 'alice' }));
  expect(teachingSignOut).toHaveBeenCalledWith({ scope: 'local' });
  await act(async () => changed({ uid: 'bob' }));
  expect(screen.getByText('Account bob')).toBeTruthy();
  expect(teachingSignOut).toHaveBeenCalledTimes(2);
  await act(async () => changed(null));
  expect(screen.getByText('Signed out')).toBeTruthy();
  expect(teachingSignOut).toHaveBeenCalledTimes(3);
});

it('shared logout closes both sessions and hides readers before either network request settles', async () => {
  let changed!: (user: unknown) => void;
  let finish!: () => void;
  vi.mocked(getAuth).mockReturnValue({} as never);
  vi.mocked(onAuthStateChanged).mockImplementation((_auth, callback) => {
    changed = callback as (user: unknown) => void;
    return () => {};
  });
  function Logout() {
    const { signOutUser } = useAuth();
    return (
      <>
        <Status />
        <button onClick={() => void signOutUser()}>Log out</button>
      </>
    );
  }
  render(
    <AuthProvider>
      <Logout />
    </AuthProvider>,
  );
  await act(async () => changed({ uid: 'alice' }));
  rememberSchoolWork();
  const puKey = await rememberPuTimetable();
  vi.mocked(signOut).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Log out' }));
  expect(readTronClassSnapshot(snapshotScope, schoolConnection)).toBeNull();
  expect(localStorage.getItem(puKey)).toBeNull();
  expect(screen.getByText('Signed out')).toBeTruthy();
  expect(teachingSignOut).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(typeof finish).toBe('function'));
  await act(async () => finish());
});

it('deletes campus sessions on the server before Firebase sign-out', async () => {
  let changed!: (user: unknown) => void;
  const user = { uid: 'alice', getIdToken: vi.fn().mockResolvedValue('id-token') };
  vi.mocked(getAuth).mockReturnValue({ currentUser: user } as never);
  vi.mocked(onAuthStateChanged).mockImplementation((_auth, callback) => {
    changed = callback as (user: unknown) => void;
    return () => {};
  });
  function Logout() {
    const { signOutUser } = useAuth();
    return <button onClick={() => void signOutUser()}>Log out</button>;
  }
  render(
    <AuthProvider>
      <Logout />
    </AuthProvider>,
  );
  await act(async () => changed(user));
  const order: string[] = [];
  clearOwnedPuCampusSessions.mockImplementation(async () => {
    order.push('clear');
  });
  vi.mocked(signOut).mockImplementation(async () => {
    order.push('signOut');
  });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }));
  });
  expect(clearOwnedPuCampusSessions).toHaveBeenCalledWith(user);
  expect(order).toEqual(['clear', 'signOut']);
});

it('preserves verified platform snapshots on initial Firebase restoration and clears them on a real identity change', async () => {
  let changed!: (user: unknown) => void;
  vi.mocked(getAuth).mockReturnValue({} as never);
  vi.mocked(onAuthStateChanged).mockImplementation((_auth, callback) => {
    changed = callback as (user: unknown) => void;
    return () => {};
  });
  rememberSchoolWork();
  const puKey = await rememberPuTimetable();
  render(<AuthProvider><Status /></AuthProvider>);
  await act(async () => changed({ uid: 'alice' }));
  expect(readTronClassSnapshot(snapshotScope, schoolConnection)).not.toBeNull();
  expect(localStorage.getItem(puKey)).not.toBeNull();
  await act(async () => changed({ uid: 'alice' }));
  expect(readTronClassSnapshot(snapshotScope, schoolConnection)).not.toBeNull();
  await act(async () => changed({ uid: 'bob' }));
  expect(readTronClassSnapshot(snapshotScope, schoolConnection)).toBeNull();
  expect(localStorage.getItem(puKey)).toBeNull();
  rememberSchoolWork();
  await act(async () => changed(null));
  expect(readTronClassSnapshot(snapshotScope, schoolConnection)).toBeNull();
});

it('clears private snapshots when Firebase rejects authentication', async () => {
  let rejected!: (error: Error) => void;
  vi.mocked(getAuth).mockReturnValue({} as never);
  vi.mocked(onAuthStateChanged).mockImplementation((_auth, _callback, error) => {
    rejected = error as (error: Error) => void;
    return () => {};
  });
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    render(<AuthProvider><Status /></AuthProvider>);
    rememberSchoolWork();
    await act(async () => rejected(new Error('Authentication revoked')));
    expect(readTronClassSnapshot(snapshotScope, schoolConnection)).toBeNull();
    expect(screen.getByText('Signed out')).toBeTruthy();
  } finally {
    log.mockRestore();
  }
});

it.each([true, false])('clears snapshots when removing the auth provider (service available: %s)', available => {
  vi.mocked(getAuth).mockReturnValue(available ? {} as never : null);
  vi.mocked(onAuthStateChanged).mockImplementation(() => () => {});
  const view = render(<AuthProvider><Status /></AuthProvider>);
  rememberSchoolWork();
  view.unmount();
  expect(readTronClassSnapshot(snapshotScope, schoolConnection)).toBeNull();
});
it('does not publish another Firebase user when an earlier profile reload finishes late', async () => {
  let changed!: (user: unknown) => Promise<void>;
  let finishReload!: () => void;
  let finishClaims!: (value: { claims: Record<string, unknown> }) => void;
  const a = { uid: 'refresh-a', getIdTokenResult: async () => ({ claims: {} }),
    reload: () => new Promise<void>(resolve => { finishReload = resolve; }) };
  const b = { uid: 'refresh-b', getIdTokenResult: () => new Promise<{ claims: Record<string, unknown> }>(resolve => { finishClaims = resolve; }) };
  const firebase = { currentUser: a as typeof a | typeof b };
  vi.mocked(getAuth).mockReturnValue(firebase as never);
  vi.mocked(onAuthStateChanged).mockImplementation((_auth, callback) => {
    changed = callback as typeof changed;
    return () => {};
  });
  function Refresh() {
    const { refreshUser } = useAuth();
    return <><Status /><button onClick={() => void refreshUser()}>Refresh</button></>;
  }
  render(<AuthProvider><Refresh /></AuthProvider>);
  await act(async () => changed(a));
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  firebase.currentUser = b;
  let admission!: Promise<void>;
  await act(async () => { admission = changed(b); finishReload(); });
  expect(screen.queryByText('Account refresh-b')).toBeNull();
  expect(screen.getByText('Checking account')).toBeTruthy();
  await act(async () => { finishClaims({ claims: { bindingRevision: 'a'.repeat(32) } }); await admission; });
  expect(screen.queryByText('Account refresh-b')).toBeNull();
});

it.each([
  { requested: '/timetable?week=2026-10-05#today', fallback: '/', expected: '/timetable?week=2026-10-05#today' },
  { requested: 'https://outside.test/path', fallback: '/today', expected: '/today' },
  { requested: '//outside.test/path', fallback: '/today', expected: '/today' },
  { requested: '/\t/outside.test/path', fallback: '/today', expected: '/today' },
  { requested: '/a/..//outside.test/path', fallback: '/today', expected: '/today' },
  { requested: 'https://outside.test/path', fallback: '/\t/outside.test/path', expected: '/' },
  { requested: '', fallback: 'https://outside.test/path', expected: '/' },
])('keeps guest-only login redirects on the same origin ($requested, $fallback)', ({ requested, fallback, expected }) => {
  vi.mocked(getAuth).mockReturnValue({} as never);
  vi.mocked(onAuthStateChanged).mockImplementation((_auth, callback) => {
    (callback as (user: unknown) => void)({ uid: 'alice' });
    return () => {};
  });
  const origin = 'https://campus.test';
  const location = {
    origin,
    search: '?' + new URLSearchParams({ returnUrl: requested }).toString(),
    replace: vi.fn(),
  };
  vi.stubGlobal('window', new Proxy(window, {
    get(target, property) {
      return property === 'location' ? location : Reflect.get(target, property);
    },
  }));
  try {
    const view = render(
      <AuthProvider>
        <GuestOnly redirectTo={fallback}><p>訪客頁面</p></GuestOnly>
      </AuthProvider>,
    );
    expect(location.replace).toHaveBeenCalledTimes(1);
    const destination = new URL(location.replace.mock.calls[0][0], origin);
    expect(destination.origin).toBe(origin);
    expect(destination.pathname + destination.search + destination.hash).toBe(expected);
    expect(screen.queryByText('訪客頁面')).toBeNull();
    view.unmount();
  } finally {
    vi.unstubAllGlobals();
  }
});
