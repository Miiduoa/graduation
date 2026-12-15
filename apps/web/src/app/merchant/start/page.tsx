import type { Metadata } from 'next';
import { MerchantStart } from '@/features/merchant/MerchantStart';

export const metadata: Metadata = { title: '開店流程' };

export default function MerchantStartPage() {
  return <MerchantStart />;
}
