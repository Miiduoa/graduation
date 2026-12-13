'use client';

import { useEffect, useRef, useState } from 'react';
import type { FoodCounterOrder } from '@/lib/foodCounter/types';

/** 訂單從「製作中」變成「可以取餐」時，在頁面上提示，並在允許時送出瀏覽器通知。 */
export function useReadyNotice(orders: FoodCounterOrder[]): string {
  const previous = useRef(new Map<string, FoodCounterOrder['state']>());
  const [notice, setNotice] = useState('');
  useEffect(() => {
    const seen = previous.current;
    const ready = orders.filter((order) => order.state === 'ready' && seen.has(order.id) && seen.get(order.id) !== 'ready');
    previous.current = new Map(orders.map((order) => [order.id, order.state]));
    if (!ready.length) {
      if (!orders.some((order) => order.state === 'ready')) setNotice('');
      return;
    }
    const numbers = ready.map((order) => `#${order.pickupNumber}`).join('、');
    const message = `${numbers} 可以取餐了`;
    setNotice(message);
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        new Notification(message, { body: ready[0].storeName || undefined, tag: `food-counter-${ready[0].id}` });
      } catch {
        /* 頁面上的提示仍會顯示。 */
      }
    }
  }, [orders]);
  return notice;
}
