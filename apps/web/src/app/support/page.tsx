import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SupportClient } from './SupportClient';

export const metadata: Metadata = {
  title: '支援 | nuni',
  description: '帳號、資料權利、訂單與素材問題的聯絡方式。',
};

export default function SupportPage() {
  return (
    <Suspense>
      <SupportClient />
    </Suspense>
  );
}
