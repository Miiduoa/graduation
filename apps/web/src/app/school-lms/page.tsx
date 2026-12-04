import { redirect } from 'next/navigation';
import { isSchoolLmsReadonlyEnabled } from '@/lib/server/schoolLmsReadonly';
import { isTronClassIntegrationEnabled } from '@/lib/tronClassIntegrationEnabled';
import LmsPageClient from './LmsPageClient';

export const dynamic = 'force-dynamic';

export default function Page() {
  if (!isSchoolLmsReadonlyEnabled()) redirect('/classroom');
  return <LmsPageClient integrationEnabled={isTronClassIntegrationEnabled()} />;
}
