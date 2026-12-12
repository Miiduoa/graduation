import type { Metadata } from 'next';
import { SiteShell } from '@/components/SiteShell';
import { CookiePreferences } from '@/components/privacy/CookiePreferences';
import { ServiceBackLink, ServiceWorkspace } from '@/components/services/ServiceWorkspace';
import { publicPageMetadata } from '@/lib/publicPageMetadata';

export const metadata: Metadata = publicPageMetadata({
  title: 'Cookie 與儲存設定',
  description: '網站使用的必要儲存、告知紀錄及你的控制方式。',
  path: '/cookies',
});

export default function CookiesPage() {
  return (
    <SiteShell title="Cookie 與儲存設定">
      <ServiceWorkspace>
        <ServiceBackLink href="/privacy/manage" />
        <CookiePreferences />
      </ServiceWorkspace>
    </SiteShell>
  );
}
