import type { Metadata } from 'next';
import { CounterMerchantPage } from '@/features/foodCounter/CounterMerchantPage';

export const metadata: Metadata = { title: '接單' };

export default function MerchantCounterPage() {
  return <CounterMerchantPage />;
}
