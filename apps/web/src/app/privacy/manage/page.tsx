import type { Metadata } from 'next';
import { SiteShell } from '@/components/SiteShell';
import {
  ServiceBackLink,
  ServiceLink,
  ServiceSection,
  ServiceWorkspace,
} from '@/components/services/ServiceWorkspace';

export const metadata: Metadata = { title: '政策與資料管理' };

export default function PrivacyManagementPage() {
  return (
    <SiteShell title="政策與資料管理">
      <ServiceWorkspace>
        <ServiceBackLink href="/profile" />
        <ServiceSection title="管理資料">
          <ServiceLink href="/privacy/requests">個人資料申請</ServiceLink>
          <ServiceLink href="/cookies">Cookie 設定</ServiceLink>
          <ServiceLink href="/unsubscribe">通知與行銷退訂</ServiceLink>
          <ServiceLink href="/account-deletion/status">查詢刪除進度</ServiceLink>
        </ServiceSection>
        <ServiceSection title="公開資訊">
          <ServiceLink href="/about">營運資訊</ServiceLink>
          <ServiceLink href="/refunds">退款政策</ServiceLink>
          <ServiceLink href="/cookies/policy">Cookie 政策</ServiceLink>
          <ServiceLink href="/licenses">素材與授權</ServiceLink>
          <ServiceLink href="/privacy">隱私權政策</ServiceLink>
          <ServiceLink href="/terms">服務條款</ServiceLink>
          <ServiceLink href="/support">聯絡支援</ServiceLink>
        </ServiceSection>
      </ServiceWorkspace>
    </SiteShell>
  );
}
