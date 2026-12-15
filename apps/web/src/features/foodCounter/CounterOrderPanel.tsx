'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { NuniError } from '@campus/shared/src/nuni';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { loginHref } from '@/lib/navigation';
import {
  FOOD_COUNTER_ACTIVE_STATES,
  FOOD_COUNTER_CASH_PAYMENT_LABEL,
  FOOD_COUNTER_ERROR_TEXT,
  formatTwd,
  type FoodCounterMenuItem,
  type FoodCounterOrder,
  type FoodCounterStore,
} from '@/lib/foodCounter/types';
import {
  cancelCounterOrder,
  foodCounterMessage,
  listMyCounterOrders,
  placeCounterOrder,
  readCounterEligibility,
  readCounterStore,
} from './client';
import { CounterOrderCard } from './CounterOrderCard';
import { useReadyNotice } from './useReadyNotice';
import styles from './FoodCounter.module.css';

const POLL_MS = 8_000;

export function groupMenu(items: FoodCounterMenuItem[]) {
  const groups = new Map<string, FoodCounterMenuItem[]>();
  for (const item of items) {
    const key = item.category || '餐點';
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups.entries()];
}

/**
 * 到店付款點餐。這間店沒有開通時回傳 null，讓店面維持原本的內容。
 */
export function CounterOrderPanel({
  tenantId,
  locationId,
  returnPath,
  onLoaded,
}: {
  tenantId: string;
  locationId: string;
  returnPath: string;
  onLoaded?: (store: FoodCounterStore | null) => void;
}) {
  const auth = useOptionalNuniSession();
  const context = auth?.pendingLogout ? null : (auth?.session?.context ?? null);
  const [store, setStore] = useState<FoodCounterStore | null | undefined>(undefined);
  const [items, setItems] = useState<FoodCounterMenuItem[]>([]);
  const [loadError, setLoadError] = useState('');
  const [cart, setCart] = useState<Record<string, number>>({});
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [orders, setOrders] = useState<FoodCounterOrder[]>([]);
  const [verified, setVerified] = useState<boolean | null>(null);
  const pendingKey = useRef<string | null>(null);
  const onLoadedRef = useRef(onLoaded);
  useLayoutEffect(() => {
    onLoadedRef.current = onLoaded;
  }, [onLoaded]);

  const loadStore = useCallback(async () => {
    try {
      const value = await readCounterStore(tenantId, locationId);
      setStore(value.store);
      setItems(value.items);
      setLoadError('');
      onLoadedRef.current?.(value.store);
    } catch (error) {
      setLoadError(foodCounterMessage(error));
      setStore((current) => (current === undefined ? null : current));
      onLoadedRef.current?.(null);
    }
  }, [tenantId, locationId]);

  useEffect(() => {
    void loadStore();
  }, [loadStore]);

  const loadOrders = useCallback(async () => {
    if (!context) {
      setOrders([]);
      return;
    }
    try {
      const all = await listMyCounterOrders(context);
      setOrders(all.filter((order) => order.tenantId === tenantId && order.locationId === locationId));
    } catch {
      /* 下一輪再讀。 */
    }
  }, [context, tenantId, locationId]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  useEffect(() => {
    if (!context) {
      setVerified(null);
      return;
    }
    let cancelled = false;
    void readCounterEligibility(context, tenantId)
      .then((value) => {
        if (!cancelled) setVerified(value);
      })
      .catch(() => {
        if (!cancelled) setVerified(false);
      });
    return () => {
      cancelled = true;
    };
  }, [context, tenantId]);

  const active = orders.filter((order) => FOOD_COUNTER_ACTIVE_STATES.includes(order.state));
  const hasActive = active.length > 0;
  useEffect(() => {
    if (!hasActive && !store?.accepting) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      if (hasActive) void loadOrders();
      void loadStore();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [hasActive, store?.accepting, loadOrders, loadStore]);

  const readyNotice = useReadyNotice(orders);

  const lines = useMemo(
    () =>
      Object.entries(cart)
        .map(([id, quantity]) => ({ item: items.find((entry) => entry.id === id), quantity }))
        .filter(
          (line): line is { item: FoodCounterMenuItem; quantity: number } =>
            !!line.item && line.item.available && line.quantity > 0,
        ),
    [cart, items],
  );
  const total = lines.reduce((sum, line) => sum + line.item.price * line.quantity, 0);
  const count = lines.reduce((sum, line) => sum + line.quantity, 0);

  if (store === undefined) return <p role="status">正在讀取菜單…</p>;
  if (!store) return loadError ? <p role="alert">{loadError}</p> : null;

  const canOrder = store.accepting && !!context && verified === true;
  const change = (id: string, delta: number) => {
    setSubmitError('');
    pendingKey.current = null;
    setCart((current) => {
      const next = Math.max(0, Math.min(20, (current[id] ?? 0) + delta));
      const copy = { ...current };
      if (next) copy[id] = next;
      else delete copy[id];
      return copy;
    });
  };

  const submit = async () => {
    if (!context || !lines.length || submitting) return;
    setSubmitting(true);
    setSubmitError('');
    pendingKey.current ??= crypto.randomUUID();
    try {
      const order = await placeCounterOrder(context, {
        tenantId,
        locationId,
        items: lines.map((line) => ({ id: line.item.id, quantity: line.quantity })),
        note: note.trim(),
        idempotencyKey: pendingKey.current,
      });
      pendingKey.current = null;
      setCart({});
      setNote('');
      setOrders((current) => [order, ...current.filter((row) => row.id !== order.id)]);
      if (typeof Notification !== 'undefined' && Notification.permission === 'default')
        void Notification.requestPermission().catch(() => undefined);
    } catch (error) {
      // 結果不明（斷線、逾時）時保留同一個 key，重送不會變成兩張單。
      if (error instanceof NuniError && error.status >= 400 && error.status < 500) pendingKey.current = null;
      setSubmitError(foodCounterMessage(error));
      if (error instanceof NuniError && ['ITEM_UNAVAILABLE', 'STORE_NOT_ACCEPTING'].includes(error.code))
        void loadStore();
    } finally {
      setSubmitting(false);
    }
  };

  const cancel = async (order: FoodCounterOrder) => {
    if (!context) return;
    try {
      const updated = await cancelCounterOrder(context, order.id);
      setOrders((current) => current.map((row) => (row.id === updated.id ? updated : row)));
    } catch (error) {
      setSubmitError(foodCounterMessage(error));
      void loadOrders();
    }
  };

  return (
    <section className={styles.stack} aria-labelledby="counter-order-heading">
      <div className={styles.row}>
        <h2 id="counter-order-heading">點餐</h2>
        <span className={`${styles.status} ${store.accepting ? styles.statusOn : ''}`}>
          {store.accepting ? '接單中' : '目前未接單'}
        </span>
      </div>
      {store.estimatedPickupMinutes ? <p>約 {store.estimatedPickupMinutes} 分鐘</p> : null}

      {readyNotice ? (
        <p role="alert" className={`${styles.status} ${styles.statusReady}`}>
          {readyNotice}
        </p>
      ) : null}

      {orders.length ? (
        <div className={styles.stack} aria-label="我的訂單">
          {orders.slice(0, 5).map((order) => (
            <CounterOrderCard
              key={order.id}
              order={order}
              onCancel={order.state === 'placed' ? () => void cancel(order) : undefined}
            />
          ))}
        </div>
      ) : null}

      {items.length === 0 ? <p>菜單準備中。</p> : null}
      {groupMenu(items).map(([category, group]) => (
        <div key={category} className={styles.menuGroup}>
          <h3>{category}</h3>
          <ul className={styles.list}>
            {group.map((item) => {
              const quantity = cart[item.id] ?? 0;
              return (
                <li key={item.id} className={styles.line}>
                  <span className={styles.lineName}>
                    <strong className={item.available ? undefined : styles.soldOut}>{item.name}</strong>
                    <span className={styles.price}>
                      {item.available ? formatTwd(item.price) : '售完'}
                    </span>
                  </span>
                  {canOrder && item.available ? (
                    <span className={styles.stepper}>
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={`減少 ${item.name}`}
                        disabled={!quantity}
                        onClick={() => change(item.id, -1)}
                      >
                        −
                      </Button>
                      <output aria-label={`${item.name} 數量`}>{quantity}</output>
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={`增加 ${item.name}`}
                        disabled={quantity >= 20}
                        onClick={() => change(item.id, 1)}
                      >
                        +
                      </Button>
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ))}

      {store.accepting && !context ? (
        <Link className="btn" href={loginHref(returnPath)}>
          登入後點餐
        </Link>
      ) : null}

      {store.accepting && context && verified === false ? (
        <p role="alert" className={styles.error}>
          {FOOD_COUNTER_ERROR_TEXT.SCHOOL_NOT_VERIFIED}
        </p>
      ) : null}

      {canOrder && count > 0 ? (
        <form
          className={styles.cart}
          aria-label="訂單內容"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className={styles.row}>
            <span>{count} 份</span>
            <span className={styles.total}>{formatTwd(total)}</span>
          </div>
          <Input
            label="備註"
            value={note}
            maxLength={200}
            onChange={(event) => {
              setNote(event.target.value);
              pendingKey.current = null;
            }}
          />
          {submitError ? (
            <p role="alert" className={styles.error}>
              {submitError}
            </p>
          ) : null}
          <Button type="submit" variant="primary" loading={submitting} fullWidth>
            送出訂單・{FOOD_COUNTER_CASH_PAYMENT_LABEL}
          </Button>
        </form>
      ) : submitError ? (
        <p role="alert" className={styles.error}>
          {submitError}
        </p>
      ) : null}
    </section>
  );
}
