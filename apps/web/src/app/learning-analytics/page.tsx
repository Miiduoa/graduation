'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { SiteShell } from '@/components/SiteShell';
import { useAuth } from '@/components/AuthGuard';
import { useSelectedSchool } from '@/components/SelectedSchoolProvider';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { loginHref } from '@/lib/navigation';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { AnalyticsWorkspace } from './AnalyticsWorkspace';
import styles from './analytics.module.css';

export default function LearningAnalyticsPage() {
  const auth = useAuth(),
    platform = useOptionalNuniSession(),
    campus = useSelectedSchool(),
    params = useSearchParams();
  const search = useCampusNavigationSearch(params);
  const section = params.get('view') || '';
  const uid = auth.user && !auth.user.isAnonymous ? auth.user.uid : null;
  const platformId = platform?.session?.platformAccountId;
  const schoolId = campus.selectedSchoolId;
  let content: ReactNode;
  if (auth.loading || platform?.loading || campus.loading || campus.catalogStatus === 'loading')
    content = <p role="status">正在讀取學習資料</p>;
  else if (
    auth.error ||
    platform?.error ||
    platform?.pendingLogout ||
    campus.catalogStatus === 'error'
  )
    content = (
      <>
        <h2>學習資料尚未完整讀取</h2>
        <button onClick={() => window.location.reload()}>重新讀取</button>
      </>
    );
  else if (!uid && !platformId)
    content = (
      <>
        <h2>登入後查看學習分析</h2>
        <Link
          className={styles.action}
          href={loginHref(campusServiceHref('/learning-analytics', search))}
        >
          登入 nuni
        </Link>
        <Link href={campusServiceHref('/classroom', search)}>返回學習</Link>
      </>
    );
  else if (
    !schoolId ||
    schoolId === 'personal' ||
    campus.requestedUnavailable ||
    !campus.selectedSchool
  )
    content = <p role="status">請先選擇校園。</p>;
  else {
    const scope = { uid, schoolId, owner: platformId ? `platform:${platformId}` : `school:${uid}` };
    content = (
      <AnalyticsWorkspace
        key={JSON.stringify([scope, platform?.session?.context])}
        scope={scope}
        section={section}
        search={search}
      />
    );
  }
  return (
    <SiteShell title="個人學習分析" compactHeading showAcademicNavigation={false}>
      <section className={styles.panel}>{content}</section>
    </SiteShell>
  );
}
