import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { isSchoolLmsReadonlyEnabled } from '@/lib/server/schoolLmsReadonly';
import { isTronClassIntegrationEnabled } from '@/lib/tronClassIntegrationEnabled';
import { segmentTitle } from '@/lib/routeTitle';

export const metadata: Metadata = { title: segmentTitle('校方作業與教材') };

export const dynamic = 'force-dynamic';

export default function SchoolLmsLayout({ children }: { children: React.ReactNode }) {
  // Individual pages preserve the selected item when only the integrated reader is enabled.
  if (!isSchoolLmsReadonlyEnabled() && !isTronClassIntegrationEnabled()) redirect('/classroom');
  return children;
}
