import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { segmentTitle } from '@/lib/routeTitle';

export const metadata: Metadata = {
  title: segmentTitle('平台權限'),
  description: '管理目前帳號的功能與資料權限。',
  robots: { index: false, follow: false },
};

export default function AccountDemoLayout({ children }: { children: ReactNode }) {
  return children;
}
