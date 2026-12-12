'use client';

import { SiteShell } from '@/components/SiteShell';
import { CounterMerchantDesk } from './CounterMerchantDesk';

export function CounterMerchantPage() {
  return (
    <SiteShell title="接單">
      <CounterMerchantDesk />
    </SiteShell>
  );
}
