'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CampusIcon } from '@/components/CampusIcon';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { listStaffStores } from './client';
import styles from './FoodCounter.module.css';

/** 是店員的帳號在店家頁看到「接單」入口；不是店員就不顯示。 */
export function CounterMerchantEntry() {
  const auth = useOptionalNuniSession();
  const context = auth?.pendingLogout ? null : (auth?.session?.context ?? null);
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!context) {
      setCount(0);
      return;
    }
    let active = true;
    listStaffStores(context).then(
      (stores) => {
        if (active) setCount(stores.length);
      },
      () => {
        if (active) setCount(0);
      },
    );
    return () => {
      active = false;
    };
  }, [context]);
  if (!count) return null;
  return (
    <Link className={`${styles.panel} ${styles.row}`} href="/merchant/counter">
      <strong>接單</strong>
      <CampusIcon name="arrow" size={18} />
    </Link>
  );
}
