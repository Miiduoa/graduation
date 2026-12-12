import type { Metadata } from 'next';
import { MerchantWorkspace } from '@/features/merchant/MerchantWorkspace';

export const metadata: Metadata = { title: '我的門市與申請' };

export default function MerchantLocationsPage() {
  return <MerchantWorkspace view="workspace" />;
}
