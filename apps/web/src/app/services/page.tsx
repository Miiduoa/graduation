import type { Metadata } from 'next';
import { AllServiceLinks } from '@/components/services/AllServiceLinks';
import { Suspense } from 'react';
import { SiteShell } from '@/components/SiteShell';
import { ServiceDirectory, ServiceDirectorySkeleton } from '@/components/ServiceDirectory';
import { ServiceWorkspace } from '@/components/services/ServiceWorkspace';

export const metadata: Metadata = { title: '全部服務' };

export default function AllServicesPage() {
  return (
    <SiteShell title="全部服務">
      <ServiceWorkspace wide>
        <Suspense fallback={<ServiceDirectorySkeleton label="正在載入服務…" />}>
          <ServiceDirectory journey="all" />
        </Suspense>
        <Suspense fallback={null}>
          <AllServiceLinks />
        </Suspense>
      </ServiceWorkspace>
    </SiteShell>
  );
}
