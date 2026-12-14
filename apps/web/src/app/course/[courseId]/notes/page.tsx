'use client';

import { use, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useAuth } from '@/components/AuthGuard';
import { SiteShell } from '@/components/SiteShell';
import { LoginLink } from '@/components/LoginLink';
import { SignInPrompt } from '@/components/TronClassSignedIn';
import { Button } from '@/components/ui/Button';
import { CourseNotes } from '@/features/nuni/CourseNotes';
import { watchCourseAccess } from '@/lib/courseDiscussion';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';

type Scope = { uid: string; schoolId: string; courseId: string };
type Access = Parameters<Parameters<typeof watchCourseAccess>[1]>[0];

function MemberNotes({ scope, back }: { scope: Scope; back: string }) {
  const router = useRouter();
  const [access, setAccess] = useState<Access>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    let stop: undefined | (() => void);
    try {
      stop = watchCourseAccess(scope, (state) => {
        if (active) setAccess(state);
      });
    } catch {
      queueMicrotask(() => {
        if (active) setAccess({ status: 'error' });
      });
    }
    return () => {
      active = false;
      stop?.();
    };
  }, [scope, attempt]);
  if (access.status === 'ready')
    return (
      <CourseNotes
        scope={{
          source: 'school-group',
          ownerId: scope.uid,
          schoolId: scope.schoolId,
          courseId: scope.courseId,
        }}
        courseName={access.name}
        onBack={() => router.replace(back)}
      />
    );
  if (access.status === 'loading') return <p role="status">正在確認課程權限…</p>;
  return (
    <>
      <p role="alert">
        {access.status === 'denied' ? '目前無法開啟這門課的筆記。' : '課程資格讀取失敗。'}
      </p>
      <Button
        onClick={() => {
          setAccess({ status: 'loading' });
          setAttempt((n) => n + 1);
        }}
      >
        重新讀取
      </Button>
      <Link href={back}>返回課程</Link>
    </>
  );
}

export default function CourseNotesPage({ params }: { params: Promise<{ courseId: string }> }) {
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
  return (
    <SiteShell title="課程筆記">
      {loading || campus.status === 'loading' ? (
        <p role="status">正在確認帳號與校園…</p>
      ) : !uid ? (
        <SignInPrompt>
          <LoginLink className="btn primary" returnPath={base + '/notes' + campus.schoolSearch}>
            登入後查看課程筆記
          </LoginLink>
        </SignInPrompt>
      ) : !scope ? (
        <p role="status">請先選擇這門課所屬的校園。</p>
      ) : (
        <MemberNotes key={JSON.stringify(scope)} scope={scope} back={base + campus.schoolSearch} />
      )}
    </SiteShell>
  );
}
