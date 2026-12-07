'use client';

import { StatusView } from '@/components/ui/StatusView';
import { use } from 'react';
import { SiteShell } from '@/components/SiteShell';
import { useAuth } from '@/components/AuthGuard';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { useBrowsingSchoolPageContext } from '@/lib/useBrowsingSchoolPageContext';
import { ClubPortal } from '../../groups/ClubPortal';

export default function ClubDetailPage(props: {
  params: Promise<{ groupId: string }>;
  searchParams?: Promise<{ school?: string; schoolId?: string; campus?: string; tab?: string }>;
}) {
  const groupId = use(props.params).groupId;
  const params = props.searchParams ? use(props.searchParams) : undefined;
  const { school, ready } = useBrowsingSchoolPageContext(params);
  const { user, loading } = useAuth();
  const listHref =
    ready && school.id ? `/clubs?schoolId=${encodeURIComponent(school.id)}&tab=discover` : '/clubs';
  return (
    <SiteShell title="社團" schoolName={ready ? school.name : undefined}>
      {!ready ? (
        <SchoolScopePlaceholder />
      ) : loading ? (
        <p role="status">正在確認帳號…</p>
      ) : !user ? (
        <StatusView
          kind="signin"
          title="登入後查看社團"
          description="請先登入學校帳號，才能查看社團功能與權限。"
          action={{
            label: '登入學校帳號',
            href: `/login?returnUrl=${encodeURIComponent(`/clubs/${encodeURIComponent(groupId)}?schoolId=${encodeURIComponent(school.id)}&tab=discover`)}`,
          }}
        />
      ) : (
        <ClubPortal
          key={`${user.uid}:${school.id}:${groupId}`}
          uid={user.uid}
          schoolId={school.id}
          groupId={groupId}
          listHref={listHref}
        />
      )}
    </SiteShell>
  );
}
