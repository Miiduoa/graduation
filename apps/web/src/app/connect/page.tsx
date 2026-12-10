import { Suspense } from 'react';
import { SocialWorkspace } from '@/features/social/SocialWorkspace';

export default function ConnectPage() {
  return (
    <Suspense fallback={<p role="status">正在載入交流看板…</p>}>
      <SocialWorkspace boardHome />
    </Suspense>
  );
}
