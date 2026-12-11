import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from 'react';
import type { LinkProps } from 'next/link';

import { APP_ROUTER_HISTORY_PUSH, APP_ROUTER_HISTORY_REPLACE } from '../../../apps/web/src/app/search/searchResultNavigation';
import { onRouterTransitionStart } from '../../../apps/web/src/instrumentation-client';

// Only data providers, Next routing and network boundaries are replaced. Product
// navigation, disclosures, controls, content components and CSS remain real.
const query = new URLSearchParams(location.search);
export const fixtureOptions = query;
const listeners = new Set<() => void>();
const schools = [
  { id: 'pu', code: 'PU', name: '靜宜大學', shortName: '靜宜', status: 'open' },
  { id: 'nchu', code: 'NCHU', name: '國立中興大學', shortName: '中興', status: 'open' },
];
const routeQuery = new URLSearchParams(query);
for (const key of ['path', 'theme', 'role', 'text', 'motion', 'font']) routeQuery.delete(key);
if (!['school', 'schoolId', 'campus'].some((key) => routeQuery.has(key))) {
  routeQuery.set('schoolId', 'pu');
  routeQuery.set('campus', 'pu');
}
let state = {
  pathname: query.get('path') || (location.pathname === '/index.html' ? '/' : location.pathname),
  search: routeQuery.toString(),
  schoolId: 'pu' as string | null,
  identityLoading: false,
};
history.replaceState(routerState(state), '', state.pathname + '?' + state.search + location.hash);
const role = query.get('role') || 'student';
const ledger = { requests: [] as string[], navigations: [] as string[], logouts: 0 };
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const snapshot = () => state;
function update(next: typeof state) {
  state = next;
  listeners.forEach((listener) => listener());
}
function useFixture() {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

function routerState(route: typeof state) {
  return {
    __NA: true,
    __PRIVATE_NEXTJS_INTERNALS_TREE: {
      tree: [route.pathname],
      renderedSearch: route.search ? '?' + route.search : '',
    },
  };
}

export function navigate(href: string, type: 'push' | 'replace' = 'push') {
  const url = new URL(href, location.origin);
  if (url.origin !== location.origin) throw new Error('Fixture navigation must remain local');
  ledger.navigations.push(href);
  const destination = { ...state, pathname: url.pathname, search: url.search.slice(1) };
  const destinationUrl = url.pathname + url.search + url.hash;
  onRouterTransitionStart(destinationUrl, type);
  const currentUrl = location.pathname + location.search + location.hash;
  const push = type === 'push' && destinationUrl !== currentUrl;
  const entry = routerState(destination);
  Object.defineProperty(entry, push ? APP_ROUTER_HISTORY_PUSH : APP_ROUTER_HISTORY_REPLACE, { value: true });
  if (push) {
    history.pushState(entry, '', destinationUrl);
  } else {
    history.replaceState(entry, '', destinationUrl);
  }
  update(destination);
}
window.addEventListener('popstate', () => {
  onRouterTransitionStart(location.pathname + location.search + location.hash, 'traverse');
  // Search can replace its query directly in browser history between router commits.
  update({
    ...state,
    pathname: location.pathname,
    search: location.search.slice(1),
  });
});
// This fixture navigates synchronously; it does not validate Next pending transitions.
export const useLinkStatus = () => ({ pending: false });

export default function Link({
  href = '/',
  onClick,
  onNavigate,
  replace,
  children,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & Pick<LinkProps, 'onNavigate' | 'replace'>) {
  function follow(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      (event.currentTarget.target && event.currentTarget.target !== '_self') ||
      event.currentTarget.hasAttribute('download') ||
      new URL(event.currentTarget.href).origin !== location.origin
    )
      return;
    event.preventDefault();
    let cancelled = false;
    onNavigate?.({
      preventDefault: () => {
        cancelled = true;
      },
    });
    if (!cancelled) navigate(String(href), replace ? 'replace' : 'push');
  }
  return (
    <a {...props} href={href} onClick={follow}>
      {children}
    </a>
  );
}
export const usePathname = () => useFixture().pathname;
export const useSearchParams = () => new URLSearchParams(useFixture().search);
export const useRouter = () => ({
  push: (href: string) => navigate(href),
  replace: (href: string) => navigate(href, 'replace'),
});
export function useAuth() {
  const current = useFixture();
  return {
    user: null,
    loading: current.identityLoading,
    error: null,
    signOutUser: async () => {
      ledger.logouts += 1;
    },
  };
}
export const useOptionalAuth = useAuth;
export function schoolPreferenceKey(ownerKey: string | null) {
  return `campus.browse-school.v1:${ownerKey === null ? 'guest' : `account:${encodeURIComponent(ownerKey)}`}`;
}

/** Simulates identity revalidation at the provider boundary, never a UI handler. */
export function setRecordFixtureIdentityLoading(identityLoading: boolean) {
  if (state.pathname !== '/interface-record-editing') {
    throw new Error('Identity controls belong only to the isolated record fixture');
  }
  update({ ...state, identityLoading });
}
export const useNuniSession = () => ({
  session:
    role === 'guest'
      ? null
      : {
          platformAccountId: 'synthetic-interface-account',
          context: 'synthetic-session',
          isPlatformOperator: role === 'operator',
        },
  loading: false,
  error: null,
  pendingLogout: false,
  logout: async () => {
    ledger.logouts += 1;
  },
  refresh: async () => {},
});
export const useOptionalNuniSession = useNuniSession;
export function useSelectedSchool() {
  const current = useFixture();
  return {
    schools,
    selectedSchool: schools.find((school) => school.id === current.schoolId) ?? null,
    selectedSchoolId: current.schoolId,
    loading: false,
    catalogStatus: 'ready',
    selectSchool: (schoolId: string | null) => update({ ...state, schoolId }),
  };
}
export const useOptionalSelectedSchool = useSelectedSchool;
export const isFirebaseConfigured = () => false;
// The full assistant is lazy-loaded by the header. Keep its infrastructure
// imports available, but fail loudly if this isolated fixture attempts access.
const unavailableFirebase = () => {
  throw new Error('Firebase access is disabled in the interface fixture');
};
export const getAuth = unavailableFirebase;
export const getDb = unavailableFirebase;
export const getFunctionsInstance = unavailableFirebase;
export const getCloudFunctionUrl = unavailableFirebase;
export const fetchAssistantWritePermissions = unavailableFirebase;
export const watchAccountNotifications = () => () => {};
export const watchMessagingSession = unavailableFirebase;
export const notificationDestination = () => null;
export const usePersonalTodayRecords = () => {
  // The visitor guide may ask about classes saved on this device. This fixture
  // has none; an empty loaded timetable is that guest state, not a network read.
  const current = useFixture();
  return {
    imported: { records: [], loading: false, error: '', retry: () => {} },
    manual: [],
    retry: () => {},
    loaded: true,
    error: '',
    schoolId: current.schoolId,
    scopeKey: `guest:${current.schoolId ?? 'none'}`,
  };
};
export const interpretCampusRequest = async () => {
  throw new Error('Semantic network is disabled in the interface fixture');
};
export const browserRequest = async (action: string) => {
  if (action === 'sign-in-options') return { google: true, studentId: true };
  throw new Error('Platform network is disabled in the interface fixture');
};

window.fetch = async (input) => {
  ledger.requests.push(String(input));
  throw new Error('Unexpected network request in interface fixture: ' + String(input));
};
Object.assign(window, { __interfaceQA: { snapshot: () => ({ ...ledger, role, state }) } });
