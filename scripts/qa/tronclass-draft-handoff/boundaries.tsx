import { useMemo, useSyncExternalStore, type AnchorHTMLAttributes, type ReactNode } from 'react';

const ROUTE = 'nuni-handoff-fixture-route';
export const fixtureOptions = new URLSearchParams(location.search);
const originalPush = history.pushState.bind(history);
const originalReplace = history.replaceState.bind(history);
history.pushState = (...args) => { originalPush(...args); window.dispatchEvent(new Event(ROUTE)); };
history.replaceState = (...args) => { originalReplace(...args); window.dispatchEvent(new Event(ROUTE)); };
const subscribe = (listener: () => void) => {
  window.addEventListener(ROUTE, listener); window.addEventListener('popstate', listener);
  return () => { window.removeEventListener(ROUTE, listener); window.removeEventListener('popstate', listener); };
};
function useAddress() { return useSyncExternalStore(subscribe, () => location.pathname + location.search); }
export function usePathname() { return useAddress().split('?')[0]; }
export function useSearchParams() {
  const address = useAddress();
  return useMemo(() => new URLSearchParams(address.split('?')[1] ?? ''), [address]);
}
export function useRouter() {
  return { push: (href: string) => history.pushState(null, '', href),
    replace: (href: string) => history.replaceState(null, '', href), back: () => history.back() };
}
export default function Link({ href, children, onClick, ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) {
  return <a {...props} href={href} onClick={event => {
    onClick?.(event); if (event.defaultPrevented || !href || !href.startsWith('/')) return;
    event.preventDefault(); history.pushState(null, '', href);
  }}>{children}</a>;
}
export function useOptionalNuniSession() { return { session: { platformAccountId: 'alice', context: 'c'.repeat(43) }, loading: false, error: '', pendingLogout: false }; }
export const useNuniSession = useOptionalNuniSession;
export function useAuth() { return { user: null, loading: false, error: null }; }
export function SiteShell({ children }: { children: ReactNode }) { return <main className="handoff-fixture-shell">{children}</main>; }
