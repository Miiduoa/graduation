'use client';

import { Suspense } from 'react';
import { SiteShell } from '@/components/SiteShell';
import { ServiceDirectory, ServiceDirectorySkeleton } from '@/components/ServiceDirectory';

export default function LifePage() {
  return (
    <SiteShell title="生活">
      <Suspense fallback={<ServiceDirectorySkeleton label="正在載入生活服務…" />}>
        <ServiceDirectory journey="life" />
      </Suspense>
    </SiteShell>
  );
}
