'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useFoodCounterEnabled } from '@/components/FoodCounterEnabledProvider';
import { FOOD_COUNTER_ACTIVE_STATES, type FoodCounterOrder } from '@/lib/foodCounter/types';
import { cancelCounterOrder, foodCounterMessage, listMyCounterOrders } from './client';
import { CounterOrderCard } from './CounterOrderCard';
import { useReadyNotice } from './useReadyNotice';
import styles from './FoodCounter.module.css';

/** 到店付款的訂單。沒有任何訂單時不顯示。 */
export function CounterMyOrders({ context }: { context: string }) {
  const enabled = useFoodCounterEnabled();
  const [orders, setOrders] = useState<FoodCounterOrder[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      setOrders(await listMyCounterOrders(context));
      setError('');
    } catch (failure) {
      setError(foodCounterMessage(failure));
    }
  }, [context]);
  useEffect(() => {
    if (!enabled) {
      setOrders(null);
      return;
    }
    void load();
  }, [enabled, load]);
  const hasActive = !!orders?.some((order) => FOOD_COUNTER_ACTIVE_STATES.includes(order.state));
  useEffect(() => {
    if (!hasActive) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') void load();
    }, 8_000);
    return () => window.clearInterval(timer);
  }, [hasActive, load]);
  const notice = useReadyNotice(orders ?? []);
  if (!enabled || !orders?.length) return null;
  return (
    <section className={styles.stack} aria-labelledby="counter-orders-heading">
      <h2 id="counter-orders-heading">到店取餐</h2>
      {notice ? (
        <p role="alert" className={`${styles.status} ${styles.statusReady}`}>
          {notice}
        </p>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
      {orders.slice(0, 10).map((order) => (
        <CounterOrderCard
          key={order.id}
          order={order}
          showStore
          onCancel={
            order.state === 'placed'
              ? () =>
                  void cancelCounterOrder(context, order.id).then(
                    (updated) => setOrders((rows) => rows?.map((row) => (row.id === updated.id ? updated : row)) ?? rows),
                    (failure) => setError(foodCounterMessage(failure)),
                  )
              : undefined
          }
        >
          <Link
            className="btn"
            href={`/cafeteria/${encodeURIComponent(order.locationId)}?schoolId=${encodeURIComponent(order.tenantId)}`}
          >
            店面
          </Link>
        </CounterOrderCard>
      ))}
    </section>
  );
}
