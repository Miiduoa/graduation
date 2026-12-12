import type { Metadata } from 'next';
import { MerchantWorkspace } from '@/features/merchant/MerchantWorkspace';

export const metadata: Metadata = { title: '店家進駐申請' };

export default function MerchantApplyPage() {
  return <MerchantWorkspace view="apply" />;
}
