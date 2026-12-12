import type { Metadata } from 'next';
import { MerchantWorkspace } from '@/features/merchant/MerchantWorkspace';

export const metadata: Metadata = { title: '店家工作台' };

export default function MerchantPage() {
  return <MerchantWorkspace />;
}
