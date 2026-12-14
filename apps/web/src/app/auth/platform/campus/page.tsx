import type { Metadata } from 'next';
import { getTronClassLoginSchool } from '@campus/shared/src/tronClassLoginSchools';
import { SiteShell } from '@/components/SiteShell';
import { campusLoginDestination } from '@/lib/accountDestination';
import { getTronClassCampusLoginCapability } from '@/lib/server/tronClassCampusSignIn';
import { CampusAccountEntry, type CampusLoginSchool } from './CampusAccountEntry';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const metadata: Metadata = {
  title: 'TronClass 登入',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

/** 登入後回到的頁面；沒有指定學校時，帶上這次登入的學校。 */
function campusDestination(returnUrl: string | string[] | undefined, schoolId: string): string {
  if (returnUrl === undefined) return `/?campus=${schoolId}`;
  const destination = campusLoginDestination(typeof returnUrl === 'string' ? returnUrl : null);
  const url = new URL(destination, 'https://campus.local');
  if (['campus', 'schoolId', 'school'].some(key => url.searchParams.get(key)?.trim())) return destination;
  url.searchParams.set('campus', schoolId);
  const scoped = `${url.pathname}${url.search}${url.hash}`;
  return campusLoginDestination(scoped) === scoped ? scoped : destination;
}

export default async function CampusAccountPage({
  searchParams,
}: {
  searchParams: Promise<{ returnUrl?: string | string[]; mode?: string | string[]; school?: string | string[] }>;
}) {
  const capability = await getTronClassCampusLoginCapability().catch(() => ({
    available: false,
    schoolIds: [] as readonly string[],
    provider: 'tronclass' as const,
  }));
  const params = await searchParams;
  const schools: CampusLoginSchool[] = capability.schoolIds.flatMap(schoolId => {
    const school = getTronClassLoginSchool(schoolId);
    return school && school.schoolId === schoolId
      ? [{ schoolId, name: school.name, returnUrl: campusDestination(params.returnUrl, schoolId) }]
      : [];
  });
  const requested = typeof params.school === 'string' ? getTronClassLoginSchool(params.school)?.schoolId : undefined;
  const initial = schools.find(school => school.schoolId === requested) ?? schools[0];
  return (
    <SiteShell title="TronClass 登入">
      <CampusAccountEntry
        capability={{
          available: capability.available === true && schools.length > 0,
          schools,
          provider: capability.provider,
        }}
        {...(initial ? { initialSchoolId: initial.schoolId } : {})}
        {...(params.mode === 'link-existing' ? { linkExistingOnly: true } : {})}
        returnUrl={initial?.returnUrl ?? campusDestination(params.returnUrl, 'pu')}
      />
    </SiteShell>
  );
}
