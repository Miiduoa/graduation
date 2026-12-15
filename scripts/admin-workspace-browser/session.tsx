import { useSyncExternalStore } from 'react';

const operatorSession = {
  platformAccountId: 'pa_00000000-0000-4000-8000-000000000001',
  context: 'a'.repeat(43),
  isPlatformOperator: true,
};

type FixtureSession = typeof operatorSession & {
  schoolRoles?: Array<{ tenantId: string; schoolName: string; role: 'school_admin' | 'school_staff' }>;
};

let snapshot = {
  session: operatorSession as FixtureSession | null,
  loading: false,
  pendingLogout: false,
  error: '',
};
const listeners = new Set<() => void>();

function update(change: Partial<typeof snapshot>) {
  snapshot = { ...snapshot, ...change };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function initializeFixtureSession(role: string) {
  snapshot = {
    session:
      role === 'guest'
        ? null
        : {
            ...operatorSession,
            isPlatformOperator: role === 'operator',
            ...(role === 'school-admin'
              ? {
                  schoolRoles: [
                    { tenantId: 'school-b', schoolName: '海風大學', role: 'school_admin' as const },
                  ],
                }
              : {}),
          },
    loading: false,
    pendingLogout: false,
    error: '',
  };
  Object.assign(window, {
    __adminFixtureSession: (change: Partial<typeof snapshot>) => update(change),
    __adminFixtureOperator: operatorSession,
  });
}

export function useNuniSession() {
  const value = useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
  return {
    ...value,
    refresh: async () => update({ loading: false, error: '' }),
    logout: async () => update({ session: null, loading: false, pendingLogout: false }),
  };
}
