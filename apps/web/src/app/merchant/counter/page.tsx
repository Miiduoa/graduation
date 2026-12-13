import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CounterMerchantPage } from '@/features/foodCounter/CounterMerchantPage';
import { isFoodCounterEnabled } from '@/lib/foodCounter/enabled';

export const metadata: Metadata = { title: '接單' };

export default function MerchantCounterPage() {
  if (!isFoodCounterEnabled()) notFound();
  return <CounterMerchantPage />;
}
