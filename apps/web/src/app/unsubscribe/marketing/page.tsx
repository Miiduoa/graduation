import type { Metadata } from 'next';
import { SiteShell } from '@/components/SiteShell';
import { ServiceBackLink, ServiceWorkspace } from '@/components/services/ServiceWorkspace';
import { MarketingUnsubscribeDraft } from '../MarketingUnsubscribeDraft';

export const metadata: Metadata = { title: '行銷退訂信' };

export default function MarketingUnsubscribePage() {
  return (
    <SiteShell title="行銷退訂信">
      <ServiceWorkspace>
        <ServiceBackLink href="/unsubscribe" />
        <MarketingUnsubscribeDraft />
      </ServiceWorkspace>
    </SiteShell>
  );
}
