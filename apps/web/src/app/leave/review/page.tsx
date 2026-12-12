import type { Metadata } from 'next';
import { isLeaveWebApiServerEnabled } from '@/lib/server/leaveWebApiEnabled';
import { LeaveReviewPageClient } from './LeaveReviewPageClient';

export const metadata: Metadata = { title: '請假核閱' };

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export default function LeaveReviewPage() {
  return <LeaveReviewPageClient leaveApiEnabled={isLeaveWebApiServerEnabled()} />;
}
