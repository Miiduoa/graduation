import type { Metadata } from 'next';
import { segmentTitle } from '@/lib/routeTitle';
export { RouteLayout as default } from '@/components/RouteLayout';
export const metadata: Metadata = {
  title: segmentTitle('個人學習分析'),
  robots: { index: false, follow: false },
};
