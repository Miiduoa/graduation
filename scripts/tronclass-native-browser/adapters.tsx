import type { ComponentProps, ReactNode } from 'react';
import { useSyncExternalStore } from 'react';
import styles from '@/app/home.module.css';

/** Only session, Next navigation and surrounding site chrome are fixtures. */
const session = { platformAccountId: 'fixture-account', context: 'b'.repeat(43), courseworkRevision: 'a'.repeat(32) };
const platform = { session, loading: false, pendingLogout: false, error: '', refresh: async () => {}, logout: async () => {} };
export function useOptionalNuniSession() { return platform; }
export function useNuniSession() { return platform; }
export function useAuth() { return { user: null, loading: false, error: null }; }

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
  return { push: (href: string) => window.location.assign(href), replace: (href: string) => window.location.replace(href), back: () => window.history.back() };
}
export default function Link({ children, href, ...props }: ComponentProps<'a'>) {
  return <a href={href} {...props}>{children}</a>;
}
export function AppHeader() { return <header><a href="/">nuni</a></header>; }
export function SiteShell({ header, children }: { header?: ReactNode; children: ReactNode }) {
  return <div className={styles.page}>
    <a className={styles.skip} href="#page-content">跳到主要內容</a>
    {header}
    <main id="page-content" className={styles.main} tabIndex={-1}>{children}</main>
  </div>;
}
