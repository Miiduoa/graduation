'use client';

import { Suspense } from 'react';
import { useWebLanguage } from '@/lib/useWebLanguage';
import { AppFrame } from './AppFrame';
import { SiteFooter } from './SiteFooter';
import styles from '@/app/home.module.css';
import { SchoolDataScope } from './SchoolDataScope';
import { AccountDemoFeature } from './AccountDemoFeature';
import { AcademicNavigation } from './academic/AcademicNavigation';
import { ServiceBreadcrumbs } from './ServiceBreadcrumbs';
import { PageLoadingCard } from './PageLoadingCard';

const englishTitles: Record<string, string> = {
  '我的課表': 'My timetable', '探索': 'Explore', '我的': 'Profile', '匯入我的資料': 'Import my records',
  '訊息': 'Messages', '通知': 'Notifications', '課程與作業': 'Courses and assignments', '登入': 'Sign in',
};
export function SiteShell(props: {
  header?: React.ReactNode;
  title?: string;
  subtitle?: string;
  schoolName?: string;
  schoolCode?: string;
  compactHeading?: boolean;
  showAcademicNavigation?: boolean;
  /** Optional action alongside the page title. */
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const t = useWebLanguage();
  const title = props.title && t(props.title, englishTitles[props.title] ?? props.title);
  return (
    <AppFrame
      header={props.header}
      mainClassName={props.compactHeading ? `${styles.main} ${styles.mainMap}` : styles.main}
    >
      <Suspense fallback={null}>
        <ServiceBreadcrumbs title={title} />
      </Suspense>
      {props.title && (
        <header
          className={
            props.compactHeading ? `${styles.heading} ${styles.headingMap}` : styles.heading
          }
        >
          <div className={props.action ? styles.headingRow : undefined}>
            <div>
              {props.schoolName && <p className={styles.eyebrow}>{props.schoolName}</p>}
              <h1>{title}</h1>
            </div>
            {props.action && <div className={styles.headingAction}>{props.action}</div>}
          </div>
          {props.subtitle && <p className={styles.intro}>{props.subtitle}</p>}
        </header>
      )}
      {props.schoolName && <SchoolDataScope schoolName={props.schoolName} />}
      <Suspense fallback={null}>
        {props.showAcademicNavigation !== false && <AcademicNavigation />}
        <AccountDemoFeature />
      </Suspense>
      <Suspense fallback={<PageLoadingCard message="載入中…" />}>{props.children}</Suspense>
      <SiteFooter />
    </AppFrame>
  );
}
