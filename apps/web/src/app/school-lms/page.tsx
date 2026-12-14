import { redirect } from 'next/navigation';
import { isSchoolLmsReadonlyEnabled } from '@/lib/server/schoolLmsReadonly';
import { enabledTronClassLoginSchools } from '@/lib/server/tronClassLoginSchoolPolicy';
import { isTronClassIntegrationEnabled } from '@/lib/tronClassIntegrationEnabled';
import { legacyWorkspaceRedirect, type LegacyLmsSearch } from './legacyWorkspaceRedirect';
import LmsPageClient from './LmsPageClient';

export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<LegacyLmsSearch> }) {
  const integrationEnabled = isTronClassIntegrationEnabled();
  if (!isSchoolLmsReadonlyEnabled()) {
    redirect(integrationEnabled ? legacyWorkspaceRedirect(await searchParams) : '/classroom');
  }
  return (
    <LmsPageClient
      integrationEnabled={integrationEnabled}
      tronClassLoginSchoolIds={enabledTronClassLoginSchools().map(school => school.schoolId)}
    />
  );
}
