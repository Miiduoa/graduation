'use client';

import { use, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { SiteShell } from '@/components/SiteShell';
import { LoginLink } from '@/components/LoginLink';
import { SignInPrompt } from '@/components/TronClassSignedIn';
import { useAuth } from '@/components/AuthGuard';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { CourseDiscussion } from './CourseDiscussion';

export default function DiscussionPage({ params }: { params: Promise<{ courseId: string }> }) {
  const { courseId } = use(params);
  const { user, loading } = useAuth();
  const query = useSearchParams();
  const campus = useCampusBrowseContext({
    schoolId: query.get('schoolId') ?? undefined,
    campus: query.get('campus') ?? undefined,
  });
  const uid = user?.uid;
  const scope = useMemo(
    () => (uid && campus.schoolId ? { uid, courseId, schoolId: campus.schoolId } : null),
    [uid, courseId, campus.schoolId],
  );
  const base = `/course/${encodeURIComponent(courseId)}`;
  const back = base + campus.schoolSearch;
  return (
    <SiteShell title="課程討論">
      {loading || campus.status === 'loading' ? (
        <p role="status">正在確認課程…</p>
      ) : !uid ? (
        <SignInPrompt>
          <LoginLink className="btn primary" returnPath={base + '/discussion' + campus.schoolSearch}>
            登入後查看課程討論
          </LoginLink>
        </SignInPrompt>
      ) : !scope ? (
        <>
          <p role="status">請先選擇這門課所屬的校園。</p>
          <Link href={back}>返回課程</Link>
        </>
      ) : (
        <CourseDiscussion key={JSON.stringify(scope)} scope={scope} back={back} />
      )}
    </SiteShell>
  );
}
