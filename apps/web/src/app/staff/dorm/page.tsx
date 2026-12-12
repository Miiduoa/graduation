'use client';
import Link from 'next/link';
import { DormWorkflow } from '@/components/dorm/DormWorkflow';
import { useAuth } from '@/components/AuthGuard';
import { SchoolAccountRequired } from '@/components/SchoolAccountRequired';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { SiteShell } from '@/components/SiteShell';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
export default function DormStaffPage() {
  const { user, loading: authLoading } = useAuth();
  const { status, schoolId, schoolName, schoolSearch } = useCampusBrowseContext();
  const returnUrl = `/staff/dorm${schoolSearch}`;
  return (
    <SiteShell
      title="宿舍服務台"
      schoolName={schoolName}
    >
      {authLoading ? (
        <p role="status">正在確認登入狀態…</p>
      ) : status !== 'ready' || !schoolId ? (
        <SchoolScopePlaceholder />
      ) : !user ? (
        <>
          <SchoolAccountRequired returnUrl={returnUrl} />
          <p>
            <Link href={`/dormitory${schoolSearch}`}>宿舍服務</Link>
          </p>
        </>
      ) : (
        <DormWorkflow
          key={`${user.uid}:${schoolId}`}
          schoolId={schoolId}
          uid={user.uid}
          initialStaff
          residentHref={`/dormitory${schoolSearch}`}
        />
      )}
    </SiteShell>
  );
}
