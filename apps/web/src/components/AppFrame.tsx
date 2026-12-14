'use client';

import { useEffect, type ReactNode } from 'react';
import { installDisclosureFocusReveal } from '@/lib/disclosureReveal';
import { AppHeader } from './AppHeader';
import { OfflineBanner } from './OfflineBanner';
import { PWAInstallBanner } from './PWAInstallBanner';
import { UpdateBanner } from './UpdateBanner';
import { SchoolSessionNotice } from './SchoolSessionNotice';
import { ViewTransition, pageTransitionTypes } from './motion/ViewTransition';
import styles from '@/app/home.module.css';
import notices from './SystemNotice.module.css';
import workspace from './AppFrame.module.css';

// Every page renders its own AppFrame, so a route change unmounts one <main>
// and mounts the next. Naming them pairs the two: the content fades through
// while the header, rail and tab bar stay put. Same-page updates (search
// params, refreshes) do not animate.
const pageContentTransition = {
  [pageTransitionTypes.forward]: 'nuni-nav-forward',
  [pageTransitionTypes.back]: 'nuni-nav-back',
  default: 'nuni-page',
};

/** Shared application structure, including the home screen's custom header. */
export function AppFrame({
  children,
  header,
  contentId = 'page-content',
  pageClassName,
  mainClassName,
}: {
  children: ReactNode;
  header?: ReactNode;
  contentId?: string;
  pageClassName?: string;
  mainClassName?: string;
}) {
  useEffect(() => installDisclosureFocusReveal(), []);
  return (
    <div
      className={[styles.page, workspace.workspace, pageClassName].filter(Boolean).join(' ')}
      data-workspace-shell="true"
    >
      <a className={styles.skip} href={`#${contentId}`}>
        跳到主要內容
      </a>
      <OfflineBanner />
      {header ?? <AppHeader />}
      <div className={notices.notices}>
        <SchoolSessionNotice />
        <UpdateBanner />
        <PWAInstallBanner />
      </div>
      <ViewTransition name="nuni-page-content" default="none" share={pageContentTransition}>
        <main id={contentId} className={mainClassName ?? styles.main} tabIndex={-1}>
          {children}
        </main>
      </ViewTransition>
    </div>
  );
}
