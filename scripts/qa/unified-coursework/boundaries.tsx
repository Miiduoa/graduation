import type { ComponentProps, ReactNode } from 'react';
import { useSyncExternalStore } from 'react';
import styles from '@/app/home.module.css';
export { resolveBrowseQuerySchoolId, schoolPreferenceKey } from '../../../apps/web/src/components/SelectedSchoolProvider';

// The coursework hooks, NuniSessionProvider and their HTTP decoders stay real.
// These boundaries only replace the campus catalog, Firebase sign-in, Next
// navigation and site chrome. Navigation preserves the JS module/cache lifetime.
const school = { id: 'pu', code: 'PU', name: '靜宜大學', shortName: '靜宜', status: 'open' };
const catalog = { schools: [school], selectedSchool: school, selectedSchoolId: 'pu',
  loading: false, catalogStatus: 'ready', selectSchool: () => {} };
export function useSelectedSchool() { return catalog; }
export const useOptionalSelectedSchool = useSelectedSchool;
export function useAuth() { return { user: null, loading: false, error: null }; }
export function useOptionalAuth() { return null; }
export function AuthGuard({ children }: { children: ReactNode }) { return children; }

function subscribe(listener: () => void) {
  window.addEventListener('popstate', listener);
  return () => window.removeEventListener('popstate', listener);
}
function currentLocation() { return `${location.pathname}${location.search}${location.hash}`; }
export function useFixtureLocation() {
  return useSyncExternalStore(subscribe, currentLocation, currentLocation);
}
function navigate(href: string, replace = false) {
  const url = new URL(href, location.href);
  if (url.origin !== location.origin) throw new Error('Fixture navigation must stay local');
  if (replace) history.replaceState(null, '', url);
  else history.pushState(null, '', url);
  window.dispatchEvent(new PopStateEvent('popstate'));
}
export function useSearchParams() {
  useFixtureLocation();
  return new URLSearchParams(location.search);
}
export function usePathname() { useFixtureLocation(); return location.pathname; }
export function useRouter() {
  return { push: (href: string) => navigate(href), replace: (href: string) => navigate(href, true),
    back: () => history.back(), refresh: () => {}, prefetch: async () => {} };
}
export const useLinkStatus = () => ({ pending: false });
export default function Link({ children, href, onClick, ...props }: ComponentProps<'a'>) {
  return <a href={href} {...props} onClick={event => {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey ||
      event.altKey || event.shiftKey || props.target === '_blank' || !href) return;
    event.preventDefault();
    navigate(href);
  }}>{children}</a>;
}
export function AppHeader() {
  return <header><nav aria-label="合成網站導覽">
    <Link href="/?campus=pu">今天</Link>{' '}
    <Link href="/classroom?campus=pu">課堂</Link>{' '}
    <Link href="/calendar?campus=pu">行事曆</Link>
  </nav></header>;
}
export function SiteShell({ header, title, children }: {
  header?: ReactNode; title?: string; children: ReactNode;
}) {
  return <div className={styles.page}>
    <a className={styles.skip} href="#page-content">跳到主要內容</a>
    {header ?? <AppHeader />}
    <main id="page-content" className={styles.main} tabIndex={-1}>
      {title && <h1>{title}</h1>}{children}
    </main>
  </div>;
}
export const AppFrame = SiteShell;
