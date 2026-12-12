import type { Metadata } from 'next';
import { platformDestination } from '@/lib/accountDestination';
import { notFound, redirect } from 'next/navigation';
import { SiteShell } from '@/components/SiteShell';
import { getTronClassCampusLoginCapability } from '@/lib/server/tronClassCampusSignIn';
import { googleAccountManagementEnabled } from '@/lib/nuni/googleAccountLink';
import { GoogleLinkEntry } from './GoogleLinkEntry';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Google 登入方式',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default async function GoogleLinkPage({
  searchParams,
}: {
  searchParams: Promise<{ result?: string | string[]; returnUrl?: string | string[] }>;
}) {
  if (!googleAccountManagementEnabled()) notFound();
  const [params, campus] = await Promise.all([searchParams, getTronClassCampusLoginCapability()]);
  return (
    <SiteShell title="管理登入方式">
      <GoogleLinkEntry campusLoginAvailable={campus.available} result={typeof params.result === 'string' ? params.result : ''} />
    </SiteShell>
  );
}
