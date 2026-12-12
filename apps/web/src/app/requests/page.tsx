import { isLeaveWebApiServerEnabled } from '@/lib/server/leaveWebApiEnabled';
import { RequestProgressClient } from './RequestProgressClient';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export default function RequestsPage() {
  return <RequestProgressClient leaveApiEnabled={isLeaveWebApiServerEnabled()} />;
}
