import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot, type Root } from 'react-dom/client';
import { Suspense } from 'react';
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
function Status() {
  const { user, loading } = useAuth();
  return <div>{loading ? 'Checking account' : user ? `Account ${user.uid}` : 'Signed out'}</div>;
}
beforeEach(() => {
  clearTronClassSnapshotContinuity();
  vi.clearAllMocks();
  teachingSignOut.mockResolvedValue({ error: null });
  vi.mocked(signOut).mockResolvedValue();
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
  vi.mocked(signOut).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Log out' }));
  expect(readTronClassSnapshot(snapshotScope, schoolConnection)).toBeNull();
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
  render(<AuthProvider><Status /></AuthProvider>);
  await act(async () => changed({ uid: 'alice' }));
  expect(readTronClassSnapshot(snapshotScope, schoolConnection)).not.toBeNull();
  await act(async () => changed({ uid: 'alice' }));
  expect(readTronClassSnapshot(snapshotScope, schoolConnection)).not.toBeNull();
  await act(async () => changed({ uid: 'bob' }));
  expect(readTronClassSnapshot(snapshotScope, schoolConnection)).toBeNull();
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

it('retries an unresolved account in place without reloading the page', async () => {
  const listeners: Array<{ next: (user: unknown) => void; fail: (error: Error) => void; stop: ReturnType<typeof vi.fn> }> = [];
  vi.mocked(getAuth).mockReturnValue({} as never);
  vi.mocked(onAuthStateChanged).mockImplementation((_auth, next, fail) => {
    const stop = vi.fn();
    listeners.push({ next: next as (user: unknown) => void, fail: fail as (error: Error) => void, stop });
    return stop;
  });
  function Retryable() {
    const { user, loading, error, retryAuth } = useAuth();
    return (
      <>
        <p>{loading ? 'Checking account' : error ? 'Account unknown' : user ? `Account ${user.uid}` : 'Signed out'}</p>
        <button type="button" onClick={retryAuth}>Retry</button>
      </>
    );
  }
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    render(<AuthProvider><Retryable /></AuthProvider>);
    // A confirmed state is never reset by a stray retry.
    await act(async () => listeners[0].next(null));
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(listeners).toHaveLength(1);
    expect(screen.getByText('Signed out')).toBeTruthy();

    await act(async () => listeners[0].fail(new Error('Network unavailable')));
    expect(screen.getByText('Account unknown')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    // Back to checking (never shown as signed out), with a fresh listener.
    expect(screen.getByText('Checking account')).toBeTruthy();
    expect(listeners[0].stop).toHaveBeenCalledOnce();
    expect(listeners).toHaveLength(2);
    await act(async () => listeners[1].next({ uid: 'alice' }));
    expect(screen.getByText('Account alice')).toBeTruthy();
  } finally {
    log.mockRestore();
  }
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
