import type { Metadata } from 'next';
import { SiteShell } from '@/components/SiteShell';
import { campusLoginDestination } from '@/lib/accountDestination';
import { getTronClassCampusLoginCapability } from '@/lib/server/tronClassCampusSignIn';
import { CampusAccountEntry } from './CampusAccountEntry';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const metadata: Metadata = {
  title: '靜宜校園帳號',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

function campusDestination(returnUrl: string | string[] | undefined): string {
  if (returnUrl === undefined) return '/?campus=pu';
  const destination = campusLoginDestination(typeof returnUrl === 'string' ? returnUrl : null);
  const url = new URL(destination, 'https://campus.local');
  if (['campus', 'schoolId', 'school'].some(key => url.searchParams.get(key)?.trim())) return destination;
  url.searchParams.set('campus', 'pu');
  const scoped = `${url.pathname}${url.search}${url.hash}`;
  return campusLoginDestination(scoped) === scoped ? scoped : destination;
}

export default async function CampusAccountPage({
  searchParams,
}: {
  searchParams: Promise<{ returnUrl?: string | string[]; mode?: string | string[] }>;
}) {
  const capability = await getTronClassCampusLoginCapability().catch(() => ({
    available: false,
    schoolId: 'pu' as const,
    provider: 'tronclass' as const,
  }));
  const params = await searchParams;
  return (
    <SiteShell title="TronClass 登入">
      <CampusAccountEntry
        capability={{
          available: capability.available === true,
          schoolId: capability.schoolId,
          provider: capability.provider,
        }}
        {...(params.mode === 'link-existing' ? { linkExistingOnly: true } : {})}
        returnUrl={campusDestination(params.returnUrl)}
      />
    </SiteShell>
  );
}
