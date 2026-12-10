import type { Metadata } from 'next';
import { platformDestination } from '@/lib/accountDestination';
import { notFound } from 'next/navigation';
import { SiteShell } from '@/components/SiteShell';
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
  const params = await searchParams;
  const returnUrl = typeof params.returnUrl === 'string' ? platformDestination(params.returnUrl) : undefined;
  if (!googleAccountManagementEnabled()) {
    if (!returnUrl) notFound();
    return <SiteShell title="綁定 Google"><p role="status">Google 綁定服務目前尚未開放。</p>
      <a className="btn primary" href={returnUrl}>繼續查看課務</a></SiteShell>;
  }
  return (
    <SiteShell title="管理登入方式">
      <GoogleLinkEntry returnUrl={returnUrl} result={typeof params.result === 'string' ? params.result : ''} />
    </SiteShell>
  );
}
