import type { Metadata } from 'next';
import { SiteShell } from '@/components/SiteShell';
import { CookiePreferences } from '@/components/privacy/CookiePreferences';
import { ServiceBackLink, ServiceWorkspace } from '@/components/services/ServiceWorkspace';

export const metadata: Metadata = { title: 'Cookie 與儲存設定 | nuni' };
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
