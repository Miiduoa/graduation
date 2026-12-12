import type { Metadata } from 'next';
import { Suspense } from 'react';
import { segmentTitle } from '@/lib/routeTitle';
import TeachingWorkspace from './TeachingWorkspace';

export const metadata: Metadata = { title: segmentTitle('教學管理') };

export default function TeachingLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={null}>
      <TeachingWorkspace>{children}</TeachingWorkspace>
    </Suspense>
  );
}
