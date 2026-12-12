import type { Metadata } from 'next';
import { SiteShell } from '@/components/SiteShell';
import { PageRecovery } from '@/components/PageRecovery';

export const metadata: Metadata = { title: '找不到這個頁面' };

export default function NotFound() {
  return (
    <SiteShell>
      <PageRecovery kind="missing" />
    </SiteShell>
  );
}
