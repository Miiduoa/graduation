import { isLeaveWebApiServerEnabled } from '@/lib/server/leaveWebApiEnabled';
import { TeacherOverviewPage } from './TeacherOverviewPage';

export const dynamic = 'force-dynamic';

export default function Page() {
  return <TeacherOverviewPage leaveApiEnabled={isLeaveWebApiServerEnabled()} />;
}
