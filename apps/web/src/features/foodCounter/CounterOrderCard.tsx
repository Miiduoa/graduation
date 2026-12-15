'use client';

import type { ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import {
  FOOD_COUNTER_CASH_PAYMENT_LABEL,
  FOOD_COUNTER_STATE_LABEL,
  formatTwd,
  type FoodCounterOrder,
} from '@/lib/foodCounter/types';
import styles from './FoodCounter.module.css';

export function formatOrderTime(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Taipei' })
    : '';
}

export function CounterOrderCard({
  order,
  showStore = false,
  onCancel,
  children,
}: {
  order: FoodCounterOrder;
  showStore?: boolean;
  onCancel?: () => void;
  children?: ReactNode;
}) {
  const ready = order.state === 'ready';
  return (
    <article
      className={`${styles.order} ${ready ? styles.orderReady : ''}`}
      aria-label={`取餐號碼 ${order.pickupNumber}，${FOOD_COUNTER_STATE_LABEL[order.state]}`}
    >
      <div className={styles.row}>
        <span>
          <span className={styles.srOnly}>取餐號碼</span>
          <span className={styles.pickup}>#{order.pickupNumber}</span>
        </span>
        <span className={`${styles.status} ${ready ? styles.statusReady : ''}`}>
          {FOOD_COUNTER_STATE_LABEL[order.state]}
        </span>
      </div>
      {showStore && order.storeName ? <strong>{order.storeName}</strong> : null}
      <ul className={styles.orderItems}>
        {order.items.map((item) => (
          <li key={item.id}>
            {item.name} × {item.quantity}
          </li>
        ))}
      </ul>
      {order.note ? <p>備註：{order.note}</p> : null}
      <div className={styles.row}>
        <time dateTime={order.createdAt}>{formatOrderTime(order.createdAt)}</time>
        <span className={styles.total}>{formatTwd(order.total)}</span>
      </div>
      <p>{FOOD_COUNTER_CASH_PAYMENT_LABEL}</p>
      {onCancel || children ? (
        <div className={styles.actions}>
          {children}
          {onCancel ? (
            <Button variant="outline" onClick={onCancel}>
              取消訂單
            </Button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
