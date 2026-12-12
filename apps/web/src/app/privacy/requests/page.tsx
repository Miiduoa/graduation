import type { Metadata } from 'next';
import { SiteShell } from '@/components/SiteShell';
import { ServiceBackLink, ServiceWorkspace } from '@/components/services/ServiceWorkspace';
import { getPrivacyRequestPreset } from '@/lib/privacyRequest';
import { PrivacyRequestForm } from './PrivacyRequestForm';
import { publicPageMetadata } from '@/lib/publicPageMetadata';

export const metadata: Metadata = publicPageMetadata({
  title: '個人資料申請',
  description: '準備查詢、更正、停止利用或刪除資料的申請信，核對後自行寄出。',
  path: '/privacy/requests',
});

export default async function PrivacyRequestsPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const preset = getPrivacyRequestPreset((await searchParams) ?? {});
  return (
    <SiteShell title="個人資料申請">
      <ServiceWorkspace>
        <ServiceBackLink href="/privacy/manage" />
        <PrivacyRequestForm key={`${preset.right}:${preset.scope}`} initialRequest={preset} />
      </ServiceWorkspace>
    </SiteShell>
  );
}
