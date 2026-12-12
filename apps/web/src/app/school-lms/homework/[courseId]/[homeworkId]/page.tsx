import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { isSchoolLmsReadonlyEnabled } from '@/lib/server/schoolLmsReadonly';
import { isTronClassIntegrationEnabled } from '@/lib/tronClassIntegrationEnabled';
import { legacyWorkspaceRedirect, type LegacyHomeworkParams, type LegacyLmsSearch } from '../../../legacyWorkspaceRedirect';
import LmsPageClient from './LmsPageClient';

export const metadata: Metadata = { title: '作業說明' };

export const dynamic = 'force-dynamic';

export default async function Page({ params, searchParams }: {
  params: Promise<LegacyHomeworkParams>;
  searchParams: Promise<LegacyLmsSearch>;
}) {
  const integrationEnabled = isTronClassIntegrationEnabled();
  if (!isSchoolLmsReadonlyEnabled()) {
    redirect(integrationEnabled ? legacyWorkspaceRedirect(await searchParams, await params) : '/classroom');
  }
  return <LmsPageClient integrationEnabled={integrationEnabled} />;
}
