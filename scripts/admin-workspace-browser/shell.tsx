import React, { useSyncExternalStore } from 'react';
import styles from '@/app/home.module.css';
import frame from '@/components/AppFrame.module.css';
import headerStyles from '@/components/AppHeader.module.css';
import { WORKSPACE_LABELS, workspaceForPath, workspaceLinks } from '@/lib/desktopWorkspaces';

const DESKTOP = '(min-width: 1140px)';

function subscribe(listener: () => void) {
  const query = window.matchMedia(DESKTOP);
  query.addEventListener('change', listener);
  window.addEventListener('hashchange', listener);
  window.addEventListener('popstate', listener);
  return () => {
    query.removeEventListener('change', listener);
    window.removeEventListener('hashchange', listener);
    window.removeEventListener('popstate', listener);
  };
}

/**
 * The real header's desktop rail: from 1140px the site shell lists the role
 * space's destinations (real `workspaceLinks`, real header CSS). The rest of
 * the toolbar (search, 問 nuni, account) is out of scope.
 */
function DesktopRail() {
  const desktop = useSyncExternalStore(subscribe, () => window.matchMedia(DESKTOP).matches);
  const at = useSyncExternalStore(
    subscribe,
    () => window.location.pathname + window.location.search + window.location.hash,
  );
  if (!desktop) return null;
  const url = new URL(at, window.location.origin);
  const workspace = workspaceForPath(url.pathname);
  const links = workspaceLinks(workspace, { pathname: url.pathname, search: url.searchParams, hash: url.hash });
  return (
    <header className={headerStyles.header} data-campus-navigation="true">
      <div className={headerStyles.navigationRail} data-campus-navigation-rail data-workspace={workspace}>
        <nav aria-label={`${WORKSPACE_LABELS[workspace]}導覽`} className={headerStyles.roleNav}>
          {links.map((link) => (
            <a key={link.id} href={link.href} aria-current={link.current ? 'page' : undefined}>
              <span>{link.label}</span>
            </a>
          ))}
        </nav>
      </div>
    </header>
  );
}

/** Preserve the real page geometry; peripheral school/student chrome is out of scope. */
export function SiteShell({
  header,
  title,
  children,
}: {
  header?: React.ReactNode;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`${styles.page} ${frame.workspace}`} data-workspace-shell="true">
      <a className={styles.skip} href="#page-content">跳到主要內容</a>
      {header ?? <DesktopRail />}
      <main id="page-content" className={styles.main} tabIndex={-1}>
        {title ? <h1>{title}</h1> : null}
        {children}
      </main>
    </div>
  );
}
