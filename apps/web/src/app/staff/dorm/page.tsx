'use client';
import Link from 'next/link';
import { DormWorkflow } from '@/components/dorm/DormWorkflow';
import { useAuth } from '@/components/AuthGuard';
import { PageSkeleton } from '@/components/ui/PageSkeleton';
import { SchoolAccountRequired } from '@/components/SchoolAccountRequired';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { SiteShell } from '@/components/SiteShell';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import styles from './staffDorm.module.css';

export default function DormStaffPage() {
  const { user, loading: authLoading } = useAuth();
  const { status, schoolId, schoolName, schoolSearch } = useCampusBrowseContext();
  const returnUrl = `/staff/dorm${schoolSearch}`;
  return (
    <SiteShell title="輔導員工作台" schoolName={schoolName}>
      {authLoading ? (
        <PageSkeleton label="正在確認登入狀態…" />
      ) : status !== 'ready' || !schoolId ? (
        <SchoolScopePlaceholder />
      ) : !user ? (
        <SchoolAccountRequired
          returnUrl={returnUrl}
          alternative="輔導員工作台使用已獲校方指派的工作帳號。需要報修、查包裹或申請外宿，請前往宿舍服務。"
        />
      ) : (
        <DormWorkflow
          key={`${user.uid}:${schoolId}`}
          schoolId={schoolId}
          uid={user.uid}
          initialStaff
        />
      )}
      <p className={styles.residentLink}>
        <Link href={`/dormitory${schoolSearch}`}>
          前往宿舍服務 <span aria-hidden="true">→</span>
        </Link>
      </p>
    </SiteShell>
  );
}
