import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { isSchoolLmsReadonlyEnabled } from '@/lib/server/schoolLmsReadonly';
import { isTronClassIntegrationEnabled } from '@/lib/tronClassIntegrationEnabled';
import LmsPageClient from './LmsPageClient';

export const metadata: Metadata = { title: '作業說明' };

export const dynamic = 'force-dynamic';

export default function Page() {
  if (!isSchoolLmsReadonlyEnabled()) redirect('/classroom');
  return <LmsPageClient integrationEnabled={isTronClassIntegrationEnabled()} />;
}
