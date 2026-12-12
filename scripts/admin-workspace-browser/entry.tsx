import React, { useEffect, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { AdminWorkspace } from '@/features/admin/AdminWorkspace';
import { SchoolAdminConsole } from '@/features/school-admin/SchoolAdminConsole';
import { CampusIcon } from '@/components/CampusIcon';
import { WORKSPACE_LABELS, workspaceLinks } from '@/lib/desktopWorkspaces';
import '@/app/globals.css';
import { initializeFixtureSession } from './session';

const params = new URLSearchParams(window.location.search);
document.documentElement.dataset.theme = params.get('theme') === 'dark' ? 'dark' : 'light';
initializeFixtureSession(params.get('role') || 'operator');

/**
 * The desktop site shell rail (AppHeader roleNav) that lists the five
 * platform areas from 1024px, where AdminWorkspace hides its in-page
 * sidebar. Rendered from the same workspaceLinks data as production so
 * the browser check exercises the real destinations and current marking.
 */
function PlatformRail() {
  const hash = useSyncExternalStore(
    (listener) => {
      window.addEventListener('hashchange', listener);
      window.addEventListener('popstate', listener);
      return () => {
        window.removeEventListener('hashchange', listener);
        window.removeEventListener('popstate', listener);
      };
    },
    () => window.location.hash,
    () => '',
  );
  useEffect(() => {
    document.body.classList.add('fixture-has-rail');
    return () => document.body.classList.remove('fixture-has-rail');
  }, []);
  const links = workspaceLinks('platform', { pathname: '/admin', hash });
  return (
    <nav aria-label={`${WORKSPACE_LABELS.platform}導覽`} className="fixture-platform-rail">
      {links.map((link) => (
        <a
          key={link.id}
          href={link.href}
          aria-current={link.current ? 'page' : undefined}
        >
          <CampusIcon name={link.icon} size={20} />
          <span>{link.label}</span>
        </a>
      ))}
    </nav>
  );
}

const schoolAdmin = window.location.pathname.startsWith('/school/admin');
createRoot(document.getElementById('root')!).render(
  schoolAdmin ? (
    <SchoolAdminConsole />
  ) : (
    <>
      <PlatformRail />
      <AdminWorkspace />
    </>
  ),
);
