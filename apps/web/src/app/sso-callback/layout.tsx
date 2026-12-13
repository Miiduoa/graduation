import type { Metadata } from 'next';
import { segmentTitle } from '@/lib/routeTitle';

export { RouteLayout as default } from '@/components/RouteLayout';
export const metadata: Metadata = { title: segmentTitle('TronClass 登入') };
