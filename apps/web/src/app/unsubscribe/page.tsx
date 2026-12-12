import type { Metadata } from 'next';
import { SiteShell } from '@/components/SiteShell';
import {
  ServiceBackLink,
  ServiceLink,
  ServiceSection,
  ServiceWorkspace,
} from '@/components/services/ServiceWorkspace';
import { BrowserPushUnsubscribe } from './BrowserPushUnsubscribe';
import { publicPageMetadata } from '@/lib/publicPageMetadata';

export const metadata: Metadata = publicPageMetadata({
  title: '通知與行銷退訂',
  description: '取消這個瀏覽器的推播、調整帳號通知，或提出行銷訊息退訂。',
  path: '/unsubscribe',
});

export default function UnsubscribePage() {
  return (
    <SiteShell title="通知與退訂">
      <ServiceWorkspace>
        <ServiceBackLink href="/privacy/manage" />
        <ServiceSection title="這台瀏覽器">
          <p>取消這台瀏覽器的推播訂閱。</p>
          <BrowserPushUnsubscribe />
          <ServiceLink href="/settings?section=notifications">通知設定</ServiceLink>
        </ServiceSection>
        <ServiceSection title="行銷訊息">
          <ServiceLink href="/unsubscribe/marketing">準備行銷退訂信</ServiceLink>
        </ServiceSection>
        <ServiceSection title="其他事項">
          <ServiceLink href="/refunds">退款政策</ServiceLink>
          <ServiceLink href="/privacy/requests?right=delete">個人資料申請</ServiceLink>
        </ServiceSection>
      </ServiceWorkspace>
    </SiteShell>
  );
}
