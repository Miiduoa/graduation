'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { useAuth } from '@/components/AuthGuard';
import { SiteShell } from '@/components/SiteShell';
import { ContextActions } from '@/components/ContextActions';
import { CreditPlannerTimetable } from '@/components/academic/CreditPlannerTimetable';
import { CreditPlannerWorkspace } from '@/components/academic/CreditPlannerWorkspace';
import { GradesTabs } from '@/components/academic/GradesTabs';
import { SchoolEnrollmentCredits } from '@/components/academic/SchoolEnrollmentCredits';
import { SchoolOfficialCreditAudit } from '@/components/academic/SchoolOfficialCreditAudit';
import { PersonalImportSummary } from '@/components/imports/PersonalImportSummary';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import styles from '@/components/academic/SchoolOfficialCreditAudit.module.css';

export default function CreditPlannerPage() {
  const auth = useAuth();
  const params = useSearchParams();
  const browse = useCampusBrowseContext({
    school: params.get('school') ?? undefined,
    schoolId: params.get('schoolId') ?? undefined,
    campus: params.get('campus') ?? undefined,
  });
  const selected = browse.status === 'ready' && !!browse.schoolId;
  const returnUrl = `/credit-planner${browse.schoolSearch}`;
  const [planEpoch, setPlanEpoch] = useState(0);
  return (
    <SiteShell title="學分規劃">
      <GradesTabs active="credits" />
      <ContextActions screen="credits" />
      {browse.status === 'loading' ? <p role="status">正在確認所選校園…</p>
        : browse.status === 'error' ? <p role="alert">暫時無法確認所選校園，請重新整理。</p>
          : !selected ? <p role="status">請先選擇學校以查看學分試算。</p>
            : isProvidenceSchoolId(browse.schoolId) ? <>
              <SchoolOfficialCreditAudit schoolId={browse.schoolId!} returnUrl={returnUrl} />
              <SchoolEnrollmentCredits />
            </> : <p role="status">這所學校尚未提供校方學分試算。</p>}
      {selected && <>
        <PersonalImportSummary kind="timetable" />
        {!auth.loading && <CreditPlannerTimetable
          userId={auth.user?.uid ?? null} schoolId={browse.schoolId!}
          onPlanApplied={() => setPlanEpoch((value) => value + 1)} />}
        {!auth.loading && !auth.error && <details className={styles.planning}>
          <summary>自行規劃學分</summary>
          <PersonalImportSummary kind="grades" />
          {isProvidenceSchoolId(browse.schoolId) && <Link className="btn"
            href={`/credit-planner/review?school=${encodeURIComponent(browse.schoolId!)}`}>
            從成績核對並帶入已修學分
          </Link>}
          <CreditPlannerWorkspace key={JSON.stringify([auth.user?.uid ?? null, browse.schoolId, planEpoch])}
            userId={auth.user?.uid ?? null} schoolId={browse.schoolId} schoolName={browse.schoolName} />
        </details>}
      </>}
    </SiteShell>
  );
}
