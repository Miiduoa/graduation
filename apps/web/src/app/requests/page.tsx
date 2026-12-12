import type { Metadata } from 'next';
import { isLeaveWebApiServerEnabled } from '@/lib/server/leaveWebApiEnabled';
import { RequestProgressClient } from './RequestProgressClient';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const metadata: Metadata = { title: '申請進度' };

export default function RequestsPage() {
  return <RequestProgressClient leaveApiEnabled={isLeaveWebApiServerEnabled()} />;
}
