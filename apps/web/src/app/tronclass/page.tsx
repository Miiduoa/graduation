import { TronClassWorkspace } from '@/features/tronclass/TronClassWorkspace';
import { googleAccountManagementEnabled } from '@/lib/nuni/googleAccountLink';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'TronClass · nuni' };

export default function TronClassPage() {
  return <TronClassWorkspace googleManagementEnabled={googleAccountManagementEnabled()} />;
}
