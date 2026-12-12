import { NuniApp } from '@/features/nuni/NuniApp';
import { googleAccountManagementEnabled } from '@/lib/nuni/googleAccountLink';

export const dynamic = 'force-dynamic';

export default function ClassroomPage() {
  return <NuniApp googleLinkEnabled={googleAccountManagementEnabled()} />;
}
