import type { Metadata } from 'next';
import { SiteShell } from '@/components/SiteShell';
import { PrivacyRequestForm } from './PrivacyRequestForm';

export const metadata: Metadata = {
  title: '個人資料申請 | nuni',
  description: '準備查詢、更正、停止利用或刪除資料的申請信，核對後自行寄出。',
};

export default function PrivacyRequestsPage() {
  return (
    <SiteShell title="個人資料申請" subtitle="選擇要處理的資料，準備一封可以自行核對與寄出的信。">
      <PrivacyRequestForm />
    </SiteShell>
  );
}
