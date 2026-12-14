'use client';

import { Suspense } from 'react';
import { SiteShell } from '@/components/SiteShell';
import { ConnectServices } from '@/features/connect/ConnectServices';

export default function ConnectServicesPage() {
  return (
    <SiteShell title="社群服務">
      <Suspense fallback={<p role="status">正在載入社群服務…</p>}>
        <ConnectServices />
      </Suspense>
    </SiteShell>
  );
}
