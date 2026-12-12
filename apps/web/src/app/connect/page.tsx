'use client';

import { Suspense } from 'react';
import { ServiceDirectory } from '@/components/ServiceDirectory';
import { ConnectStream } from './ConnectStream';
import { SiteShell } from '@/components/SiteShell';

export default function ConnectPage() {
  return (
    <SiteShell title="交流">
      <Suspense fallback={<p role="status">正在載入交流服務…</p>}>
        <ServiceDirectory journey="connect">
          <ConnectStream />
        </ServiceDirectory>
      </Suspense>
    </SiteShell>
  );
}
