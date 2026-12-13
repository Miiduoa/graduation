'use client';

import { Suspense } from 'react';
import { SiteShell } from '@/components/SiteShell';
import { ConnectHome } from '@/features/connect/ConnectHome';

export default function ConnectPage() {
  return (
    <SiteShell title="交流">
      <Suspense fallback={<p role="status">正在載入交流…</p>}>
        <ConnectHome />
      </Suspense>
    </SiteShell>
  );
}
