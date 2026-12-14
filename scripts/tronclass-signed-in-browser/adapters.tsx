import type { ComponentProps, ReactNode } from 'react';
import { useSyncExternalStore } from 'react';

/** Only Next navigation, the platform session and the site chrome are fixtures. */
const session = {
  platformAccountId: 'fixture-account',
  context: 'b'.repeat(43),
  courseworkRevision: 'a'.repeat(32),
};
// ?state=guest has no platform session; every other state signed in with TronClass.
const signedIn = new URLSearchParams(window.location.search).get('state') !== 'guest';
const platform = {
  session: signedIn ? session : null,
  loading: false,
  settled: true,
  pendingLogout: false,
  error: '',
  refresh: async () => {},
  logout: async () => {},
};
export function useOptionalNuniSession() { return platform; }
export function useNuniSession() { return platform; }

function subscribe(listener: () => void) {
  window.addEventListener('popstate', listener);
  return () => window.removeEventListener('popstate', listener);
}
export function useSearchParams() {
  const search = useSyncExternalStore(subscribe, () => window.location.search, () => '');
  return new URLSearchParams(search);
}
export function usePathname() { return window.location.pathname; }
export function useRouter() {
  return {
    push: (href: string) => window.location.assign(href),
    replace: (href: string) => window.location.replace(href),
    back: () => window.history.back(),
    prefetch: () => undefined,
  };
}
export default function Link({ children, href, ...props }: ComponentProps<'a'> & { prefetch?: boolean }) {
  delete (props as { prefetch?: boolean }).prefetch;
  return <a href={typeof href === 'string' ? href : String(href)} {...props}>{children}</a>;
}
export function SiteShell({ title, children }: { title?: string; children: ReactNode }) {
  return <main id="page-content" style={{ maxWidth: 960, margin: '0 auto', padding: '16px' }}>
    {title && <h1>{title}</h1>}
    {children}
  </main>;
}
/** The fixture has no API: sign-in options read as the defaults. */
export async function browserRequest(): Promise<unknown> { return {}; }
export async function browserUpload(): Promise<unknown> { return {}; }
