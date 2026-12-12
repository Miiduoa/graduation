'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useAuth } from '@/components/AuthGuard';
import { RequireAdmin } from '@/components/RequireAdmin';
import { SiteShell } from '@/components/SiteShell';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { isLmsV2Enabled } from '@/lib/lmsV2FeatureFlag';
import styles from './workbench.module.css';

const management = [
  ['課程', '/lms-admin/courses'],
  ['成員', '/lms-admin/members'],
  ['通知', '/lms-admin/notify'],
  ['報表', '/lms-admin/reports'],
];
const records = [
  ['操作紀錄', '/lms-admin/audit'],
  ['匯出工作', '/lms-admin/export-jobs'],
  ['通知紀錄', '/lms-admin/push-logs'],
];

function Navigation({ children, history }: { children: React.ReactNode; history: boolean }) {
  const { user, loading } = useAuth();
  const path = usePathname();
  const campus = useCampusNavigationSearch(useSearchParams());
  if (!isLmsV2Enabled() || !user || loading) return null;
  return (
    <div key={JSON.stringify([user.uid, campus])}>
      <nav className={styles.tabs} aria-label={history ? '紀錄與匯出' : '教學管理'}>
        {(history ? records : management).map(([label, page]) => (
          <Link
            key={page}
            href={campusServiceHref(page, campus)}
            prefetch={false}
            aria-current={
              path === page || (path === '/lms-admin' && page === '/lms-admin/courses')
                ? 'page'
                : undefined
            }
          >
            {label}
          </Link>
        ))}
        {!history && (
          <Link href={campusServiceHref('/lms-admin/audit', campus)} prefetch={false}>
            紀錄與匯出
          </Link>
        )}
        {path !== '/lms-admin' && (
          <Link href={campusServiceHref('/lms-admin', campus)}>返回工作台</Link>
        )}
      </nav>
      {children}
    </div>
  );
}

export default function TeachingWorkspace({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const history = records.some(([, page]) => path === page);
  return (
    <SiteShell title={history ? '紀錄與匯出' : '教學管理'} showAcademicNavigation={false}>
      <div className={styles.workspace}>
        <RequireAdmin>
          <Navigation history={history}>{children}</Navigation>
        </RequireAdmin>
      </div>
    </SiteShell>
  );
}
