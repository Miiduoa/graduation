import type { Metadata } from 'next';
import { segmentTitle } from '@/lib/routeTitle';

export { RouteLayout as default } from '@/components/RouteLayout';
export const metadata: Metadata = { title: segmentTitle('我的成就紀錄') };
