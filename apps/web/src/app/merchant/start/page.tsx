import type { Metadata } from 'next';
import { MerchantStart } from '@/features/merchant/MerchantStart';

export const metadata: Metadata = { title: '在 nuni 開店' };

export default function MerchantStartPage() {
  return <MerchantStart />;
}
