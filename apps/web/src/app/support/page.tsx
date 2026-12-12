import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SupportClient } from './SupportClient';
import { publicPageMetadata } from '@/lib/publicPageMetadata';

export const metadata: Metadata = publicPageMetadata({
  title: '支援',
  description: '帳號、資料權利、訂單與素材問題的聯絡方式。',
  path: '/support',
});

export default function SupportPage() {
  return (
    <Suspense>
      <SupportClient />
    </Suspense>
  );
}
