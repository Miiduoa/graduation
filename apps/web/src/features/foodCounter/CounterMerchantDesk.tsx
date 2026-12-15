'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { useNuniSession } from '@/features/nuni/Session';
import { loginHref } from '@/lib/navigation';
import {
  formatTwd,
  type FoodCounterMenuItem,
  type FoodCounterOrder,
  type FoodCounterStaffAction,
  type FoodCounterStore,
} from '@/lib/foodCounter/types';
import {
  deleteCounterMenuItem,
  foodCounterMessage,
  listStaffStores,
  readStaffStore,
  restoreCounterOrdering,
  saveCounterMenuItem,
  setCounterStoreSettings,
  setStoreAccepting,
  transitionCounterOrder,
} from './client';
import { CounterOrderCard } from './CounterOrderCard';
import { groupMenu } from './CounterOrderPanel';
import styles from './FoodCounter.module.css';

const POLL_MS = 5_000;

export function CounterMerchantDesk() {
  const auth = useNuniSession();
  const context = auth.pendingLogout ? null : (auth.session?.context ?? null);
  const [stores, setStores] = useState<FoodCounterStore[] | null>(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    if (!context) {
      setStores(null);
      return;
    }
    let active = true;
    listStaffStores(context).then(
      (rows) => {
        if (!active) return;
        setStores(rows);
        setSelected((current) =>
          current && rows.some((row) => key(row) === current) ? current : rows[0] ? key(rows[0]) : null,
        );
      },
      (failure) => {
        if (active) setError(foodCounterMessage(failure));
      },
    );
    return () => {
      active = false;
    };
  }, [context]);

  if (auth.loading) return <p role="status">正在確認帳號…</p>;
  if (!context)
    return (
      <Link className="btn" href={loginHref('/merchant/counter')}>
        用 Google 登入
      </Link>
    );
  if (error) return <p role="alert">{error}</p>;
  if (!stores) return <p role="status">正在讀取店家…</p>;
  if (!stores.length) return <p role="status">這個帳號還不是任何店家的店員。</p>;
  const store = stores.find((row) => key(row) === selected) ?? stores[0];
  return (
    <div className={styles.stack}>
      {stores.length > 1 ? (
        <div className={styles.tabs} role="group" aria-label="店家">
          {stores.map((row) => (
            <Button
              key={key(row)}
              aria-pressed={key(row) === key(store)}
              variant={key(row) === key(store) ? 'primary' : 'outline'}
              onClick={() => setSelected(key(row))}
            >
              {row.name}
            </Button>
          ))}
        </div>
      ) : null}
      <StoreDesk
        key={key(store)}
        context={context}
        initial={store}
        onStore={(next) => setStores((rows) => rows?.map((row) => (key(row) === key(next) ? next : row)) ?? rows)}
      />
    </div>
  );
}

function key(store: Pick<FoodCounterStore, 'tenantId' | 'locationId'>) {
  return `${store.tenantId}:${store.locationId}`;
}

function StoreDesk({
  context,
  initial,
  onStore,
}: {
  context: string;
  initial: FoodCounterStore;
  onStore: (store: FoodCounterStore) => void;
}) {
  const [store, setStore] = useState(initial);
  const [items, setItems] = useState<FoodCounterMenuItem[]>([]);
  const [orders, setOrders] = useState<FoodCounterOrder[] | null>(null);
  const [view, setView] = useState<'orders' | 'menu'>('orders');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [incoming, setIncoming] = useState('');
  const [cap, setCap] = useState(String(initial.maxActiveOrders ?? 30));
  const [minutes, setMinutes] = useState(
    initial.estimatedPickupMinutes == null ? '' : String(initial.estimatedPickupMinutes),
  );
  const known = useRef<Set<string> | null>(null);
  const draftsDirty = useRef(false);

  const applyServerSettings = (next: FoodCounterStore) => {
    setCap(String(next.maxActiveOrders ?? 30));
    setMinutes(next.estimatedPickupMinutes == null ? '' : String(next.estimatedPickupMinutes));
    draftsDirty.current = false;
  };

  const load = useCallback(async () => {
    try {
      const value = await readStaffStore(context, initial.tenantId, initial.locationId);
      setStore(value.store);
      if (!draftsDirty.current) applyServerSettings(value.store);
      setItems(value.items);
      setOrders(value.orders);
      const placed = value.orders.filter((order) => order.state === 'placed');
      if (known.current) {
        const fresh = placed.filter((order) => !known.current!.has(order.id));
        if (fresh.length) setIncoming(`新訂單 ${fresh.map((order) => `#${order.pickupNumber}`).join('、')}`);
      }
      known.current = new Set(value.orders.map((order) => order.id));
      setError('');
    } catch (failure) {
      setError(foodCounterMessage(failure));
    }
  }, [context, initial.tenantId, initial.locationId]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') void load();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const waiting = orders?.filter((order) => order.state === 'placed').length ?? 0;
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\) /, '');
    document.title = waiting ? `(${waiting}) ${base}` : base;
    return () => {
      document.title = document.title.replace(/^\(\d+\) /, '');
    };
  }, [waiting]);

  const toggle = async () => {
    setBusy('accepting');
    try {
      const next = await setStoreAccepting(context, store.tenantId, store.locationId, !store.accepting);
      setStore(next);
      onStore(next);
      setError('');
    } catch (failure) {
      setError(foodCounterMessage(failure));
    } finally {
      setBusy(null);
    }
  };

  const act = async (order: FoodCounterOrder, action: FoodCounterStaffAction) => {
    setBusy(order.id);
    try {
      const updated = await transitionCounterOrder(context, order.id, action);
      setOrders((rows) => rows?.map((row) => (row.id === updated.id ? updated : row)) ?? rows);
      setError('');
    } catch (failure) {
      setError(foodCounterMessage(failure));
      void load();
    } finally {
      setBusy(null);
    }
  };

  const saveSettings = async () => {
    const maxActiveOrders = Number(cap);
    const estimatedPickupMinutes = minutes.trim() === '' ? null : Number(minutes);
    if (!Number.isInteger(maxActiveOrders) || maxActiveOrders < 1 || maxActiveOrders > 200) return;
    if (
      estimatedPickupMinutes !== null &&
      (!Number.isInteger(estimatedPickupMinutes) || estimatedPickupMinutes < 1 || estimatedPickupMinutes > 180)
    )
      return;
    setBusy('settings');
    try {
      const next = await setCounterStoreSettings(context, store.tenantId, store.locationId, {
        maxActiveOrders,
        estimatedPickupMinutes,
      });
      setStore(next);
      applyServerSettings(next);
      onStore(next);
      setError('');
    } catch (failure) {
      setError(foodCounterMessage(failure));
    } finally {
      setBusy(null);
    }
  };

  const restore = async (order: FoodCounterOrder) => {
    setBusy(`restore:${order.id}`);
    try {
      await restoreCounterOrdering(context, order.id);
      setError('');
    } catch (failure) {
      setError(foodCounterMessage(failure));
    } finally {
      setBusy(null);
    }
  };

  const lane = (state: FoodCounterOrder['state']) =>
    (orders ?? []).filter((order) => order.state === state).sort((a, b) => a.pickupNumber - b.pickupNumber);
  const done = (orders ?? []).filter((order) =>
    ['picked_up', 'rejected', 'cancelled', 'no_show'].includes(order.state),
  );

  return (
    <section className={styles.stack} aria-labelledby="desk-heading">
      <div className={`${styles.panel} ${styles.row}`}>
        <div className={styles.row}>
          <h2 id="desk-heading">{store.name}</h2>
          <span className={`${styles.status} ${store.accepting ? styles.statusOn : ''}`}>
            {store.accepting ? '接單中' : '未接單'}
          </span>
        </div>
        <Button
          variant={store.accepting ? 'outline' : 'primary'}
          loading={busy === 'accepting'}
          onClick={() => void toggle()}
        >
          {store.accepting ? '暫停接單' : '開始接單'}
        </Button>
      </div>
      <form
        className={`${styles.panel} ${styles.form}`}
        aria-label="接單設定"
        onSubmit={(event) => {
          event.preventDefault();
          void saveSettings();
        }}
      >
        <Input
          label="進行中上限"
          inputMode="numeric"
          value={cap}
          onChange={(event) => {
            draftsDirty.current = true;
            setCap(event.target.value.replace(/[^0-9]/g, ''));
          }}
        />
        <Input
          label="預估分鐘"
          inputMode="numeric"
          value={minutes}
          onChange={(event) => {
            draftsDirty.current = true;
            setMinutes(event.target.value.replace(/[^0-9]/g, ''));
          }}
        />
        <Button type="submit" loading={busy === 'settings'}>
          儲存
        </Button>
      </form>

      {error ? (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      ) : null}
      {incoming ? (
        <p role="alert" className={`${styles.status} ${styles.statusReady}`}>
          {incoming}
        </p>
      ) : null}

      <div className={styles.tabs} role="group" aria-label="檢視">
        <Button aria-pressed={view === 'orders'} variant={view === 'orders' ? 'primary' : 'outline'} onClick={() => setView('orders')}>
          訂單{waiting ? `（${waiting}）` : ''}
        </Button>
        <Button aria-pressed={view === 'menu'} variant={view === 'menu' ? 'primary' : 'outline'} onClick={() => setView('menu')}>
          菜單
        </Button>
      </div>

      {view === 'menu' ? (
        <MenuEditor context={context} store={store} items={items} onChange={setItems} />
      ) : orders === null ? (
        <p role="status">正在讀取訂單…</p>
      ) : (
        <>
          <Lane title="新訂單" orders={lane('placed')}>
            {(order) => (
              <>
                <Button variant="primary" loading={busy === order.id} onClick={() => void act(order, 'accept')}>
                  接單
                </Button>
                <Button variant="outline" disabled={busy === order.id} onClick={() => void act(order, 'reject')}>
                  婉拒
                </Button>
                <Button variant="outline" disabled={busy === order.id} onClick={() => void act(order, 'no-show')}>
                  未取餐
                </Button>
              </>
            )}
          </Lane>
          <Lane title="製作中" orders={lane('accepted')}>
            {(order) => (
              <>
                <Button variant="primary" loading={busy === order.id} onClick={() => void act(order, 'ready')}>
                  做好了，通知取餐
                </Button>
                <Button variant="outline" disabled={busy === order.id} onClick={() => void act(order, 'reject')}>
                  取消這張單
                </Button>
                <Button variant="outline" disabled={busy === order.id} onClick={() => void act(order, 'no-show')}>
                  未取餐
                </Button>
              </>
            )}
          </Lane>
          <Lane title="等待取餐" orders={lane('ready')}>
            {(order) => (
              <>
                <Button variant="primary" loading={busy === order.id} onClick={() => void act(order, 'picked-up')}>
                  已收款取餐
                </Button>
                <Button variant="outline" disabled={busy === order.id} onClick={() => void act(order, 'no-show')}>
                  未取餐
                </Button>
              </>
            )}
          </Lane>
          {done.length ? (
            <details className={styles.panel}>
              <summary>今天已完成 {done.length} 張</summary>
              <div className={styles.stack}>
                {done.map((order) => (
                  <CounterOrderCard key={order.id} order={order}>
                    {order.state === 'no_show' ? (
                      <Button
                        variant="outline"
                        loading={busy === `restore:${order.id}`}
                        onClick={() => void restore(order)}
                      >
                        恢復點餐
                      </Button>
                    ) : null}
                  </CounterOrderCard>
                ))}
              </div>
            </details>
          ) : null}
        </>
      )}
    </section>
  );
}

function Lane({
  title,
  orders,
  children,
}: {
  title: string;
  orders: FoodCounterOrder[];
  children: (order: FoodCounterOrder) => ReactNode;
}) {
  return (
    <section className={styles.panel} aria-label={title}>
      <h3>
        {title}
        {orders.length ? `（${orders.length}）` : ''}
      </h3>
      {orders.length ? (
        orders.map((order) => (
          <CounterOrderCard key={order.id} order={order}>
            {children(order)}
          </CounterOrderCard>
        ))
      ) : (
        <p>沒有訂單</p>
      )}
    </section>
  );
}

type Draft = { id: string | null; category: string; name: string; description: string; price: string; available: boolean };
const emptyDraft = (): Draft => ({ id: null, category: '', name: '', description: '', price: '', available: true });

function MenuEditor({
  context,
  store,
  items,
  onChange,
}: {
  context: string;
  store: FoodCounterStore;
  items: FoodCounterMenuItem[];
  onChange: (items: FoodCounterMenuItem[]) => void;
}) {
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const price = Number(draft.price);
  const valid = draft.name.trim().length > 0 && draft.price.trim() !== '' && Number.isInteger(price) && price >= 0 && price <= 100_000;

  const save = async (item: Omit<FoodCounterMenuItem, 'id'> & { id: string | null }, busyKey: string) => {
    setBusy(busyKey);
    try {
      const saved = await saveCounterMenuItem(context, store.tenantId, store.locationId, item);
      onChange(item.id ? items.map((row) => (row.id === saved.id ? saved : row)) : [...items, saved]);
      setError('');
      return true;
    } catch (failure) {
      setError(foodCounterMessage(failure));
      return false;
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={styles.stack}>
      <form
        className={`${styles.panel} ${styles.form}`}
        aria-label={draft.id ? '修改餐點' : '新增餐點'}
        onSubmit={(event) => {
          event.preventDefault();
          if (!valid) return;
          void save(
            {
              id: draft.id,
              category: draft.category.trim(),
              name: draft.name.trim(),
              description: draft.description.trim(),
              price,
              available: draft.available,
            },
            'draft',
          ).then((ok) => {
            if (ok) setDraft(emptyDraft());
          });
        }}
      >
        <Input label="品名" value={draft.name} maxLength={120} required onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        <Input label="價格（元）" inputMode="numeric" value={draft.price} onChange={(e) => setDraft({ ...draft, price: e.target.value.replace(/[^0-9]/g, '') })} />
        <Input label="分類" value={draft.category} maxLength={60} onChange={(e) => setDraft({ ...draft, category: e.target.value })} />
        <Input label="內容" value={draft.description} maxLength={300} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
        <div className={styles.actions}>
          <Button type="submit" variant="primary" disabled={!valid} loading={busy === 'draft'}>
            {draft.id ? '儲存' : '新增餐點'}
          </Button>
          {draft.id ? (
            <Button variant="outline" onClick={() => setDraft(emptyDraft())}>
              取消修改
            </Button>
          ) : null}
        </div>
      </form>
      {error ? (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      ) : null}
      {groupMenu(items).map(([category, group]) => (
        <div key={category} className={styles.menuGroup}>
          <h3>{category}</h3>
          <ul className={styles.list}>
            {group.map((item) => (
              <li key={item.id} className={styles.line}>
                <span className={styles.lineName}>
                  <strong className={item.available ? undefined : styles.soldOut}>{item.name}</strong>
                  <span className={styles.price}>{formatTwd(item.price)}</span>
                </span>
                <span className={styles.actions}>
                  <Button
                    size="sm"
                    variant={item.available ? 'outline' : 'primary'}
                    loading={busy === item.id}
                    aria-label={item.available ? `將 ${item.name} 標為售完` : `恢復供應 ${item.name}`}
                    onClick={() => void save({ ...item, available: !item.available }, item.id)}
                  >
                    {item.available ? '售完' : '恢復供應'}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`修改 ${item.name}`}
                    onClick={() =>
                      setDraft({
                        id: item.id,
                        category: item.category,
                        name: item.name,
                        description: item.description,
                        price: String(item.price),
                        available: item.available,
                      })
                    }
                  >
                    修改
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`刪除 ${item.name}`}
                    disabled={busy === item.id}
                    onClick={() => {
                      if (!window.confirm(`刪除「${item.name}」？`)) return;
                      setBusy(item.id);
                      void deleteCounterMenuItem(context, store.tenantId, store.locationId, item.id).then(
                        () => {
                          onChange(items.filter((row) => row.id !== item.id));
                          setBusy(null);
                        },
                        (failure) => {
                          setError(foodCounterMessage(failure));
                          setBusy(null);
                        },
                      );
                    }}
                  >
                    刪除
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
