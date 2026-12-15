'use client';

import { use } from 'react';
import Link from 'next/link';
import { SiteShell } from '@/components/SiteShell';
import { useAuth } from '@/components/AuthGuard';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { SignInPrompt } from '@/components/TronClassSignedIn';
import { StatusView } from '@/components/ui/StatusView';
import { useBrowsingSchoolPageContext } from '@/lib/useBrowsingSchoolPageContext';
import { CourseVerificationDesk } from '../CourseVerificationDesk';

/** 課程認證：本校管理員核對學生建立的課程群組（Figma R728D–R751D）。 */
export default function CourseVerificationPage(props: {
  searchParams?: Promise<{ school?: string; schoolId?: string; campus?: string }>;
}) {
  const params = props.searchParams ? use(props.searchParams) : undefined;
  const { school, ready } = useBrowsingSchoolPageContext(params);
  const { user, loading } = useAuth();
  if (!ready) {
    return (
      <SiteShell title="課程認證">
        <SchoolScopePlaceholder />
      </SiteShell>
    );
  }
  const returnUrl = `/groups/course-verification?schoolId=${encodeURIComponent(school.id)}`;
  return (
    <SiteShell title="課程認證" schoolName={school.name} schoolCode={school.code}>
      {loading ? (
        <StatusView kind="loading" title="正在確認帳號" />
      ) : !user ? (
        <SignInPrompt>
          <StatusView
            kind="unavailable"
            title="登入後處理課程認證"
            action={{ label: '登入 TronClass', href: `/login?returnUrl=${encodeURIComponent(returnUrl)}` }}
          />
        </SignInPrompt>
      ) : (
        <CourseVerificationDesk
          key={`${user.uid}:${school.id}`}
          uid={user.uid}
          schoolId={school.id}
          schoolName={school.name}
        />
      )}
      <p>
        <Link href={`/groups?schoolId=${encodeURIComponent(school.id)}`}>返回我的群組</Link>
      </p>
    </SiteShell>
  );
}
