import type { Metadata } from 'next';
import { SiteShell } from '@/components/SiteShell';
import { platformDestination } from '@/lib/accountDestination';
import { getTronClassCampusLoginCapability } from '@/lib/server/tronClassCampusSignIn';
import { CampusAccountEntry } from './CampusAccountEntry';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const metadata: Metadata = {
  title: '靜宜校園帳號',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default async function CampusAccountPage({
  searchParams,
}: {
  searchParams: Promise<{ returnUrl?: string | string[] }>;
}) {
  const capability = await getTronClassCampusLoginCapability().catch(() => ({
    available: false,
    schoolId: 'pu' as const,
    provider: 'tronclass' as const,
  }));
  const params = await searchParams;
  return (
    <SiteShell title="靜宜校園帳號">
      <CampusAccountEntry
        capability={{
          available: capability.available === true,
          schoolId: capability.schoolId,
          provider: capability.provider,
        }}
        returnUrl={params.returnUrl === undefined ? '/tronclass?campus=pu' : platformDestination(
          typeof params.returnUrl === 'string' ? params.returnUrl : null,
        )}
      />
    </SiteShell>
  );
}
