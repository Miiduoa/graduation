'use client';

import { Suspense } from 'react';
import { ServiceDirectory } from '@/components/ServiceDirectory';
import { SocialWorkspace } from '@/features/social/SocialWorkspace';
import { ConnectStream } from './ConnectStream';

export default function ConnectPage() {
  return (
    <Suspense fallback={<p role="status">正在載入交流看板…</p>}>
      <SocialWorkspace boardHome>
        <ServiceDirectory journey="connect">
          <ConnectStream />
        </ServiceDirectory>
      </SocialWorkspace>
    </Suspense>
  );
}
