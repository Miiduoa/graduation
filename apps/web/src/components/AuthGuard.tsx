'use client';

import {
  useEffect,
  useState,
  ReactNode,
  createContext,
  useContext,
  useCallback,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react';
import { onAuthStateChanged, User, signOut } from 'firebase/auth';
import { getAuth } from '@/features/auth/client';
import Link from 'next/link';
import { getSupabaseClient } from '@/lib/supabaseClient';
import { readLoginReturnParam, sanitizeInternalPath } from '@/lib/navigation';
import { clearOwnedPuCampusSessions } from '@/lib/clearOwnedPuCampusSessions';
import { ensureCampusStoryBinding } from '@/lib/campusStoryBinding';
import { clearTronClassSnapshotContinuity } from '@/lib/tronClassSnapshotContinuity';
import { clearPuTimetableSnapshots } from '@/lib/puTimetableSnapshot';
import { canReadSchoolSession, prepareSchoolSessionUser, readHiddenSchoolSessionUsers, readSchoolSessionPending, readServerHiddenSchoolSessionUsers, readServerSchoolSessionPending, subscribeSchoolSessionVisibility } from '@campus/shared/src/tronClassSchoolSession';
import { SchoolSessionOwnerContext } from './SchoolSessionOwnerContext';
import { SchoolSessionSignInContext } from './SchoolSessionSettling';
import { useSchoolSessionBridgeState } from './SchoolSessionNotice';
import { TronClassSignedInNotice } from './TronClassSignedIn';

interface AuthState {
  user: User | null;
  loading: boolean;
  error: Error | null;
}

interface AuthContextType extends AuthState {
  signOutUser: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const initialAuthState: AuthState = { user: null, loading: true, error: null };

function createAuthStore(initialState: AuthState) {
  let state = initialState;
  let initialized = !initialState.loading;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => state,
    getReadySnapshot: () => initialized,
    getServerReadySnapshot: () => !initialState.loading,
    // Each delayed Suspense boundary must hydrate against the server's account-neutral state.
    getServerSnapshot: () => initialState,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setState: (next: AuthState | ((previous: AuthState) => AuthState)) => {
      state = typeof next === 'function' ? next(state) : next;
      initialized ||= !state.loading;
      listeners.forEach((listener) => listener());
    },
  };
}

type AuthStore = ReturnType<typeof createAuthStore>;
type AuthContextValue = {
  store: AuthStore;
  signOutUser: AuthContextType['signOutUser'];
  refreshUser: AuthContextType['refreshUser'];
};
const AuthContext = createContext<AuthContextValue | null>(null);
const absentAuthStore = createAuthStore({ user: null, loading: false, error: null });
const absentAuthValue: AuthContextValue = {
  store: absentAuthStore,
  signOutUser: async () => {},
  refreshUser: async () => {},
};

export function GuestAuthProvider({ children }: { children: ReactNode }) {
  const [store] = useState(() => createAuthStore({ user: null, loading: false, error: null }));
  return (
    <AuthContext.Provider
      value={{
        store,
        signOutUser: async () => {},
        refreshUser: async () => {},
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

function useAuthValue(context: AuthContextValue | null): (AuthContextType & { authReady: boolean }) | null {
  const value = context ?? absentAuthValue;
  const { store, signOutUser, refreshUser } = value;
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);
  const authReady = useSyncExternalStore(store.subscribe, store.getReadySnapshot, store.getServerReadySnapshot);
  const hidden = useSyncExternalStore(subscribeSchoolSessionVisibility, readHiddenSchoolSessionUsers, readServerHiddenSchoolSessionUsers);
  const pending = useSyncExternalStore(subscribeSchoolSessionVisibility, readSchoolSessionPending, readServerSchoolSessionPending);
  const scope = useContext(SchoolSessionOwnerContext);
  // A TronClass sign-in whose school session is still being restored is not
  // signed out: report loading so pages never ask this person to sign in again.
  const { settling, tronClass } = useContext(SchoolSessionSignInContext);
  const bridge = useSchoolSessionBridgeState();
  if (!context) return null;
  if (state.user && (hidden.includes(state.user.uid) || !canReadSchoolSession(state.user, scope))) {
    // A restored Firebase token stays private until the bridge admits it. Once
    // this account's check has failed, let pages present its error/retry state
    // instead of masking that completed check with an endless loading screen.
    const failed = tronClass && !settling && !pending && !state.loading && scope !== null &&
      bridge?.scopeKey === scope && !bridge.busy &&
      (bridge.status === 'error' || bridge.status === 'unverified');
    return { ...state, user: null, loading: !failed, authReady, signOutUser, refreshUser };
  }
  if (!state.user && (pending || (settling && !state.loading && !state.error)))
    return { ...state, user: null, loading: true, authReady, signOutUser, refreshUser };
  return { ...state, authReady, signOutUser, refreshUser };
}

export function useAuth(): AuthContextType & { authReady: boolean } {
  const auth = useAuthValue(useContext(AuthContext));
  if (!auth) throw new Error('useAuth must be used within an AuthProvider');
  return auth;
}

/** 沒有 AuthProvider 時回傳 null（例如單獨測試頁面）。 */
export function useOptionalAuth() {
  return useAuthValue(useContext(AuthContext));
}

interface AuthProviderProps {
  children: ReactNode;
}

async function clearTeachingSession() {
  const client = getSupabaseClient();
  if (!client) return;
  const result = await client.auth.signOut({ scope: 'local' });
  if (result.error) throw result.error;
}

export function AuthProvider({ children }: AuthProviderProps) {
  const [store] = useState(() => createAuthStore(initialAuthState));
  const { setState } = store;
  const identityGeneration = useRef(0);

  useEffect(() => {
    const auth = getAuth();
    if (!auth) {
      void clearTeachingSession().catch(() =>
        console.warn('Could not clear the separate teaching session'),
      );
      setState({ user: null, loading: false, error: null });
      return clearTronClassSnapshotContinuity;
    }

    let previousUid: string | null | undefined;
    const unsubscribe = onAuthStateChanged(
      auth,
      async (user) => {
        const run = ++identityGeneration.current;
        if (user) {
          if (store.getSnapshot().user !== user) setState({ user: null, loading: true, error: null });
          const preparation = prepareSchoolSessionUser(user, () => run === identityGeneration.current && auth.currentUser === user);
          if (preparation) {
            await preparation;
            if (run !== identityGeneration.current || auth.currentUser !== user) return;
          }
        }
        const uid = user?.uid ?? null;
        if (previousUid !== uid) {
          // Initial restoration is not an account change and may run after the
          // independent platform provider has already verified its own session.
          if (previousUid !== undefined) {
            clearTronClassSnapshotContinuity();
            clearPuTimetableSnapshots();
          }
          previousUid = uid;
          void clearTeachingSession().catch(() =>
            console.warn('Could not clear the separate teaching session'),
          );
        }
        setState({ user, loading: false, error: null });
        // Firebase Auth only. Platform Google login never fires this callback.
        if (user) void ensureCampusStoryBinding();
      },
      (error) => {
        ++identityGeneration.current;
        console.error('Auth state change error:', error);
        clearTronClassSnapshotContinuity();
        if (['auth/user-disabled', 'auth/user-token-expired', 'auth/invalid-user-token'].includes(
          (error as Error & { code?: string }).code ?? '',
        ))
          clearPuTimetableSnapshots();
        void clearTeachingSession().catch(() =>
          console.warn('Could not clear the separate teaching session'),
        );
        setState({ user: null, loading: false, error });
      },
    );

    return () => {
      ++identityGeneration.current;
      unsubscribe();
      clearTronClassSnapshotContinuity();
    };
  }, [setState, store]);

  const signOutUser = useCallback(async () => {
    const auth = getAuth();
    const currentUser = auth?.currentUser ?? null;
    // Hide user-scoped readers immediately, including when a network logout later fails.
    ++identityGeneration.current;
    clearTronClassSnapshotContinuity();
    clearPuTimetableSnapshots();
    setState({ user: null, loading: false, error: null });
    const results = await Promise.allSettled([
      clearOwnedPuCampusSessions(currentUser).then(() => (auth ? signOut(auth) : undefined)),
      clearTeachingSession(),
    ]);
    const failure = results.find((result) => result.status === 'rejected');
    if (failure?.status === 'rejected') {
      console.error('Sign out error:', failure.reason);
      throw failure.reason;
    }
  }, [setState]);

  const refreshUser = useCallback(async () => {
    const auth = getAuth();
    const user = auth?.currentUser;
    if (!auth || !user) return;
    const run = identityGeneration.current;
    const current = () => run === identityGeneration.current && auth.currentUser === user;

    try {
      await user.reload();
      if (!current()) return;
      await prepareSchoolSessionUser(user, current);
      if (!current()) return;
      setState((prev) => ({
        ...prev,
        user,
      }));
    } catch (error) {
      console.error('Refresh user error:', error);
    }
  }, [setState]);

  const context = useMemo(
    () => ({ store, signOutUser, refreshUser }),
    [store, signOutUser, refreshUser],
  );

  return <AuthContext.Provider value={context}>{children}</AuthContext.Provider>;
}

interface AuthGuardProps {
  children: ReactNode;
  fallback?: ReactNode;
  redirectTo?: string;
  requireAuth?: boolean;
}

export function AuthGuard({
  children,
  fallback,
  redirectTo = '/login',
  requireAuth = true,
}: AuthGuardProps) {
  const { user, loading } = useAuth();
  // Someone signed in with TronClass is never sent back to the login page.
  const { tronClass } = useContext(SchoolSessionSignInContext);

  useEffect(() => {
    if (!loading && requireAuth && !user && !tronClass) {
      const currentPath = window.location.pathname + window.location.search + window.location.hash;
      const loginUrl = `${redirectTo}?returnUrl=${encodeURIComponent(currentPath)}`;
      window.location.href = loginUrl;
    }
  }, [user, loading, requireAuth, redirectTo, tronClass]);

  if (loading) {
    return fallback ?? <AuthLoadingScreen />;
  }

  if (requireAuth && !user) {
    if (tronClass) return <TronClassSignedInNotice />;
    return fallback ?? <AuthLoadingScreen message="重新導向至登入頁面..." />;
  }

  return <>{children}</>;
}

interface AuthLoadingScreenProps {
  message?: string;
}

function AuthLoadingScreen({ message = '驗證身份中...' }: AuthLoadingScreenProps) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '60vh',
        gap: '16px',
      }}
    >
      <div
        style={{
          width: '48px',
          height: '48px',
          border: '4px solid var(--border)',
          borderTopColor: 'var(--brand)',
          borderRadius: '50%',
          animation: 'spin 1s linear infinite',
        }}
      />
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      <p style={{ color: 'var(--muted)', fontSize: '14px' }}>{message}</p>
    </div>
  );
}

interface ProtectedContentProps {
  children: ReactNode;
  fallback?: ReactNode;
}

export function ProtectedContent({ children, fallback }: ProtectedContentProps) {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div
        style={{
          padding: '20px',
          textAlign: 'center',
          color: 'var(--muted)',
        }}
      >
        <div className="skeleton" style={{ height: '100px', borderRadius: '12px' }} />
      </div>
    );
  }

  if (!user) {
    return (
      fallback ?? (
        <div
          style={{
            padding: '40px 20px',
            textAlign: 'center',
            background: 'var(--panel)',
            borderRadius: 'var(--radius-lg)',
            border: '1px solid var(--border)',
          }}
        >
          <div style={{ fontSize: '48px', marginBottom: '16px' }}>🔒</div>
          <h3
            style={{
              margin: '0 0 8px',
              fontSize: '18px',
              fontWeight: 700,
              color: 'var(--text)',
            }}
          >
            需要登入
          </h3>
          <p
            style={{
              margin: '0 0 20px',
              fontSize: '14px',
              color: 'var(--muted)',
            }}
          >
            請先登入以查看此內容
          </p>
          <Link
            href="/login"
            className="btn primary"
            style={{
              display: 'inline-block',
              padding: '12px 24px',
              borderRadius: '12px',
              background: 'var(--brand)',
              color: '#fff',
              fontWeight: 600,
              textDecoration: 'none',
            }}
          >
            前往登入
          </Link>
        </div>
      )
    );
  }

  return <>{children}</>;
}

interface GuestOnlyProps {
  children: ReactNode;
  redirectTo?: string;
}

export function GuestOnly({ children, redirectTo = '/' }: GuestOnlyProps) {
  const { user, loading } = useAuth();

  useEffect(() => {
    if (!loading && user) {
      const searchParams = new URLSearchParams(window.location.search);
      const fallback = sanitizeInternalPath(redirectTo);
      const target = new URL(
        sanitizeInternalPath(readLoginReturnParam(searchParams), fallback),
        window.location.origin,
      );
      // Validate the browser-normalized destination, not just its raw prefix.
      if (target.origin !== window.location.origin) {
        window.location.replace('/');
        return;
      }
      window.location.replace(target.href);
    }
  }, [user, loading, redirectTo]);

  if (loading) {
    return <AuthLoadingScreen />;
  }

  if (user) {
    return <AuthLoadingScreen message="已登入，重新導向中..." />;
  }

  return <>{children}</>;
}

interface RoleGuardProps {
  children: ReactNode;
  allowedRoles: string[];
  fallback?: ReactNode;
}

export function RoleGuard({ children, allowedRoles, fallback }: RoleGuardProps) {
  const { user, loading } = useAuth();
  const [userRole, setUserRole] = useState<string | null>(null);
  const [roleLoading, setRoleLoading] = useState(true);

  useEffect(() => {
    async function fetchUserRole() {
      if (!user) {
        setRoleLoading(false);
        return;
      }

      try {
        const tokenResult = await user.getIdTokenResult();
        setUserRole((tokenResult.claims.role as string) || 'user');
      } catch (error) {
        console.error('Failed to get user role:', error);
        setUserRole('user');
      } finally {
        setRoleLoading(false);
      }
    }

    fetchUserRole();
  }, [user]);

  if (loading || roleLoading) {
    return <AuthLoadingScreen message="檢查權限中..." />;
  }

  if (!user || !userRole || !allowedRoles.includes(userRole)) {
    return (
      fallback ?? (
        <div
          style={{
            padding: '40px 20px',
            textAlign: 'center',
            background: 'var(--panel)',
            borderRadius: 'var(--radius-lg)',
            border: '1px solid var(--border)',
          }}
        >
          <div style={{ fontSize: '48px', marginBottom: '16px' }}>⛔</div>
          <h3
            style={{
              margin: '0 0 8px',
              fontSize: '18px',
              fontWeight: 700,
              color: 'var(--text)',
            }}
          >
            權限不足
          </h3>
          <p
            style={{
              margin: '0 0 20px',
              fontSize: '14px',
              color: 'var(--muted)',
            }}
          >
            您沒有權限存取此頁面
          </p>
          <Link
            href="/"
            className="btn"
            style={{
              display: 'inline-block',
              padding: '12px 24px',
              borderRadius: '12px',
              background: 'var(--panel2)',
              color: 'var(--text)',
              fontWeight: 600,
              textDecoration: 'none',
              border: '1px solid var(--border)',
            }}
          >
            返回首頁
          </Link>
        </div>
      )
    );
  }

  return <>{children}</>;
}
