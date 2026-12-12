'use client';

import { StatusPill } from '@/components/ui/StatusPill';
import { SummaryCard } from '@/components/ui/Summary';
import { OrderProgressSteps, foodKitStyles, type FoodPill, type OrderStep } from './FoodKit';
import type { NuniFoodCustomerOrderDetail } from '@campus/shared/src/nuniFoodTypes';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import QRCode from 'qrcode';
import {
  FOOD_POLL_MS,
  canShowPickupCredential,
  foodCustomerNextStep,
  isFoodOrderInProgress,
} from '@campus/shared/src/foodOrderGuidance';
import type {
  NuniFoodCustomerCancelReason,
  NuniFoodPaymentSessionProjection,
  NuniFoodOrderState,
} from '@campus/shared/src/nuniFood';
import { NuniNextStep } from '@/components/NuniNextStep';
import { Button, buttonClassName } from '@/components/ui/Button';
import Link from 'next/link';
import { Select, Textarea } from '@/components/ui/Input';
import type { FoodClient } from './FoodWorkspace';
import {
  FoodMutationStatus,
  foodKey,
  foodMoney,
  foodStateLabels,
  foodTime,
  useFoodDraft,
  useFoodClock,
  useFoodMutation,
  useFoodRead,
  type FoodDraftCache,
} from './foodState';
import { FoodOrderReceipt } from './FoodOrderReceipt';
import { FoodPickupAgent } from './FoodPickupAgent';
import styles from './Food.module.css';
import { ExternalMark } from '@/components/ExternalMark';

export function FoodOrders({
  client,
  cache,
  accountId,
  context,
  tenantId,
  schoolId,
  initialOrder,
  orderHref,
}: {
  client: FoodClient;
  cache: FoodDraftCache;
  accountId: string;
  context?: string;
  tenantId: string;
  schoolId: string;
  initialOrder: string;
  /** A host page can keep its own URL while reusing the same order actions. */
  orderHref?: (orderId?: string) => string;
}) {
  const [state, setState] = useState('');
  const [pageCursors, setPageCursors] = useState<string[]>([]);
  const cursor = pageCursors.at(-1);
  const [selected, setSelected] = useFoodDraft(
    cache,
    `food:orders:${tenantId}:selected`,
    initialOrder,
  );
  const listHeadingRef = useRef<HTMLHeadingElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const load = useCallback(
    () =>
      client.listOrders(tenantId, {
        limit: 30,
        cursor,
        ...(state ? { state: state as NuniFoodOrderState } : {}),
      }),
    [client, tenantId, cursor, state],
  );
  const orders = useFoodRead(load, { pollMs: FOOD_POLL_MS });
  const grouped = useMemo(() => {
    const rows = orders.data?.orders ?? [];
    return {
      active: rows.filter((order) => isFoodOrderInProgress(order.state)),
      done: rows.filter((order) => !isFoodOrderInProgress(order.state)),
    };
  }, [orders.data]);
  const detailOpen = !!selected;
  const nextCursor = orders.data?.nextCursor;

  function changePage(cursors: string[]) {
    setPageCursors(cursors);
    listHeadingRef.current?.focus();
  }

  function openOrder(orderId: string, trigger?: HTMLElement | null) {
    returnFocusRef.current = trigger ?? null;
    setSelected(orderId);
    window.history.replaceState(
      null,
      '',
      orderHref?.(orderId) ??
        `/food?tenant=${encodeURIComponent(tenantId)}&order=${encodeURIComponent(orderId)}`,
    );
  }

  function closeOrder() {
    setSelected('');
    window.history.replaceState(
      null,
      '',
      orderHref?.() ?? `/food?tenant=${encodeURIComponent(tenantId)}`,
    );
    queueMicrotask(() => {
      const target = returnFocusRef.current;
      returnFocusRef.current = null;
      if (target && document.contains(target)) {
        target.focus();
        return;
      }
      listHeadingRef.current?.focus();
    });
  }

  return (
    <div className={styles.stack}>
      {selected && (
        <FoodOrderDetail
          key={`${tenantId}:${selected}`}
          client={client}
          cache={cache}
          accountId={accountId}
          context={context}
          tenantId={tenantId}
          schoolId={schoolId}
          orderId={selected}
          onChange={orders.reload}
          onBack={closeOrder}
        />
      )}
      <section
        className={styles.panel}
        aria-label="訂單紀錄"
        hidden={detailOpen}
        inert={detailOpen || undefined}
      >
        <div className={`${styles.bar} ${styles.orderListHeader}`}>
          <div>
            <h2 ref={listHeadingRef} tabIndex={-1}>
              訂單紀錄
            </h2>
          </div>
          <Button variant="ghost" disabled={orders.loading} onClick={() => void orders.reload()}>
            更新訂單紀錄
          </Button>
        </div>
        <Select
          label="訂單狀態"
          value={state}
          options={[
            { value: '', label: '全部訂單' },
            ...Object.entries(foodStateLabels).map(([value, label]) => ({ value, label })),
          ]}
          onChange={(event) => {
            setState(event.target.value);
            setPageCursors([]);
          }}
        />
        {orders.loading && <p role="status">正在查詢訂單…</p>}
        {orders.error && <p role="alert">{orders.error}</p>}
        {orders.data && (
          <>
            {!orders.data.orders.length && <p>這個條件下沒有訂單。</p>}
            {grouped.active.length > 0 && (
              <div className={styles.orderGroup}>
                <h3 className={styles.orderGroupTitle}>進行中</h3>
                {grouped.active.map((order) => (
                  <OrderSummaryRow
                    key={order.id}
                    order={order}
                    selected={selected === order.id}
                    onOpen={(trigger) => openOrder(order.id, trigger)}
                  />
                ))}
              </div>
            )}
            {grouped.done.length > 0 && (
              <div className={styles.orderGroup}>
                <h3 className={styles.orderGroupTitle}>已結束</h3>
                {grouped.done.map((order) => (
                  <OrderSummaryRow
                    key={order.id}
                    order={order}
                    selected={selected === order.id}
                    onOpen={(trigger) => openOrder(order.id, trigger)}
                  />
                ))}
              </div>
            )}
          </>
        )}
        {(cursor || nextCursor) && (
          <nav className={styles.bar} aria-label="訂單分頁">
            <span>第 {pageCursors.length + 1} 頁</span>
            {pageCursors.length > 1 && (
              <Button onClick={() => changePage([])}>回到第一頁訂單</Button>
            )}
            {cursor && (
              <Button onClick={() => changePage(pageCursors.slice(0, -1))}>上一頁訂單</Button>
            )}
            {nextCursor && !pageCursors.includes(nextCursor) && (
              <Button onClick={() => changePage([...pageCursors, nextCursor])}>下一頁訂單</Button>
            )}
          </nav>
        )}
      </section>
    </div>
  );
}

function OrderSummaryRow({
  order,
  selected,
  onOpen,
}: {
  order: {
    id: string;
    locationName: string;
    state: string;
    itemCount: number;
    total: { amountMinor: number; currency: string };
    requestedPickupAt: string;
    allowedActions: readonly string[];
  };
  selected: boolean;
  onOpen(trigger: HTMLElement | null): void;
}) {
  const next = foodCustomerNextStep({
    state: order.state,
    allowedActions: order.allowedActions,
    mode: 'summary',
  });
  return (
    <div className={styles.row} data-selected={selected || undefined}>
      <div className={styles.orderSummary}>
        <h3>{order.locationName}</h3>
        <p>
          {foodStateLabels[order.state] ?? order.state} · {order.itemCount} 份 ·{' '}
          {foodMoney(order.total)}
        </p>
        <p>預計取餐 {foodTime(order.requestedPickupAt)}</p>
        <p className={styles.nextStep}>{next}</p>
      </div>
      <Button
        aria-label={`查看訂單：${order.id}`}
        aria-current={selected ? 'true' : undefined}
        onClick={(event) => onOpen(event.currentTarget)}
      >
        查看訂單
      </Button>
    </div>
  );
}

export function FoodOrderDetail({
  client,
  cache,
  accountId,
  context,
  tenantId,
  schoolId,
  orderId,
  onChange,
  onBack,
}: {
  client: FoodClient;
  cache: FoodDraftCache;
  accountId: string;
  context?: string;
  tenantId: string;
  schoolId: string;
  orderId: string;
  onChange(): Promise<unknown>;
  onBack(): void;
}) {
  const scope = `food:order:${tenantId}:${orderId}`;
  const panelRef = useRef<HTMLElement>(null);
  const load = useCallback(() => client.getOrder(tenantId, orderId), [client, tenantId, orderId]);
  const order = useFoodRead(load, {
    pollMs: FOOD_POLL_MS,
    shouldPoll: (data) => !data || isFoodOrderInProgress(data.state),
  });
  const [reason, setReason] = useFoodDraft<NuniFoodCustomerCancelReason>(
    cache,
    `${scope}:reason`,
    'changed-mind',
  );
  const [detail, setDetail] = useFoodDraft(cache, `${scope}:reason-detail`, '');
  const [cancelConfirmed, setCancelConfirmed] = useState(false);
  const [visibleToken, setVisibleToken] = useState<string | null>(null);
  const now = useFoodClock();
  const [checkout, setCheckout] = useState<NuniFoodPaymentSessionProjection | null>(null);
  const task = useFoodMutation({
    cache,
    scope,
    accountId,
    enabled: !!order.data,
    reload: async () => {
      await order.reload();
      await onChange();
    },
    execute: (intent) =>
      intent.action === 'cancel'
        ? client.cancelOrder(tenantId, orderId, intent.input)
        : client.createPaymentSession(tenantId, orderId, intent.input),
    onSuccess(result, intent) {
      setCancelConfirmed(false);
      setVisibleToken(null);
      if (intent.action === 'pay') setCheckout(result as NuniFoodPaymentSessionProjection);
    },
    onRejected() {
      setCancelConfirmed(false);
    },
  });
  useEffect(() => {
    panelRef.current?.focus();
  }, [orderId]);
  const locked = !order.data || task.busy || !!task.pending || task.storageBlocked;
  const receipt = order.data;
  const payment = checkout ?? receipt?.paymentSession;
  const token = receipt && canShowPickupCredential(receipt, now) ? receipt.pickup.credential : null;
  const nextStep = receipt
    ? foodCustomerNextStep({
        state: receipt.state,
        allowedActions: receipt.allowedActions,
        pickup: receipt.pickup,
        payment: payment ?? null,
        now,
        mode: 'detail',
      })
    : '';
  const inProgress = receipt ? isFoodOrderInProgress(receipt.state) : false;
  const suggestReadyPickup = receipt?.state === 'ready';
  const refreshButton = (
    <Button
      disabled={task.busy || order.loading}
      onClick={() => {
        setVisibleToken(null);
        setCheckout(null);
        void order.reload();
      }}
    >
      更新這筆訂單
    </Button>
  );
  const credential = token && (
    <div className={styles.pickupBlock}>
      <Button
        variant="primary"
        disabled={locked}
        aria-expanded={visibleToken === token.token}
        onClick={() => setVisibleToken((value) => value === token.token ? null : token.token)}
      >
        {visibleToken === token.token ? '隱藏取餐憑證' : '出示取餐憑證'}
      </Button>
      {visibleToken === token.token && (
        <>
          <span id={`${receipt?.id ?? 'order'}-token-hint`} className={foodKitStyles.srOnly}>
            請只交給這間店的店員。取餐號碼不能取代這份一次性憑證。
          </span>
          <code
            className={styles.token}
            aria-label="一次性取餐憑證"
            aria-describedby={`${receipt?.id ?? 'order'}-token-hint`}
          >
            {token.token}
          </code>
          <PickupQr token={token.token} />
          <p>有效至 {foodTime(token.expiresAt)}</p>
        </>
      )}
    </div>
  );
  return (
    <section ref={panelRef} className={styles.panel} aria-label="訂單詳情" tabIndex={-1}>
      <div className={styles.bar}>
        <div>
          {receipt ? (
            <p className={styles.eyebrow}>{inProgress ? '進行中的訂單' : '已結束的訂單'}</p>
          ) : null}
          <h2>訂單進度</h2>
        </div>
        <div className={styles.barActions}>
          <Button disabled={task.busy} onClick={onBack}>
            返回訂單列表
          </Button>
          {(!suggestReadyPickup || token) && refreshButton}
        </div>
      </div>
      {order.loading && <p role="status">正在確認訂單…</p>}
      {order.error && <p role="alert">{order.error}</p>}
      <FoodMutationStatus task={task} />
      {receipt && (
        <div className={styles.stack}>
          {!suggestReadyPickup && (
            <div className={styles.nextStepBanner} role="status">
              <p className={styles.eyebrow}>下一步</p>
              <p>{nextStep}</p>
            </div>
          )}
          <div>
            <div className={styles.bar}>
              <h3>
                {receipt.locationName} · {foodStateLabels[receipt.state]}
              </h3>
              <StatusPill {...customerOrderPill(receipt.state)} />
            </div>
            <details>
              <summary>訂單編號</summary>
              <p>{receipt.id}</p>
            </details>
            <p>
              預計取餐 {foodTime(receipt.requestedPickupAt)} · 取餐號碼 {receipt.pickup.displayCode}
            </p>
          </div>
          <OrderProgressSteps steps={customerOrderSteps(receipt)} />
          {suggestReadyPickup && (
            <NuniNextStep reason={token
              ? `「${receipt.locationName}」的餐點已備妥，請在櫃檯出示取餐憑證。`
              : `「${receipt.locationName}」的餐點已備妥，請更新這筆訂單，重新確認取餐憑證。`}>
              {credential || refreshButton}
              {token ? (
                <Link
                  href={`/orders/${encodeURIComponent(receipt.id)}/pickup?tenant=${encodeURIComponent(tenantId)}`}
                  className={buttonClassName({ variant: 'secondary', size: 'action' })}
                >
                  查看取餐憑證
                </Link>
              ) : null}
            </NuniNextStep>
          )}
          {context && (
            <FoodPickupAgent
              context={context}
              accountId={accountId}
              tenantId={tenantId}
              schoolId={schoolId}
              orderId={receipt.id}
              available={['paid', 'accepted', 'preparing', 'ready'].includes(receipt.state) &&
                Date.parse(receipt.requestedPickupAt) > now}
              suggestion={receipt.state === 'ready' ? null
                : `「${receipt.locationName}」這筆訂單預計 ${foodTime(receipt.requestedPickupAt)} 取餐。可以先確認取餐時間會不會和課表或行事曆撞期。`}
            />
          )}
          <p className={styles.amount}>訂單總額 {foodMoney(receipt.total)}</p>
          {receipt.state === 'payment-pending' &&
            !(
              payment &&
              (payment.progress === 'authorized-awaiting-settlement' || payment.progress === 'paid')
            ) && (
              <SummaryCard
                title="付款尚未完成"
                headingLevel={3}
                items={[
                  { label: '門市', value: receipt.locationName },
                  { label: '應付金額', value: foodMoney(receipt.total) },
                  { label: '取餐時間', value: foodTime(receipt.requestedPickupAt) },
                ]}
              />
            )}
          {receipt.allowedActions.includes('create-payment-session') &&
            !(
              payment &&
              (payment.progress === 'authorized-awaiting-settlement' || payment.progress === 'paid')
            ) && (
              <PaymentActions
                client={client}
                tenantId={tenantId}
                locationId={receipt.locationId}
                task={task}
                disabled={locked}
              />
            )}
          {payment && (
            <div>
              <p>
                付款進度：
                {
                  {
                    opening: '正在準備結帳',
                    'awaiting-payment': '等待付款',
                    'authorized-awaiting-settlement': '等待入帳',
                    paid: '已入帳',
                    failed: '付款未完成',
                    canceled: '已取消付款',
                    expired: '結帳已逾時',
                    refunding: '退款中',
                    refunded: '已退款',
                    'awaiting-offline-payment': '等待現場付款',
                  }[payment.progress]
                }
              </p>
              {payment.failureReason && <p>{payment.failureReason}</p>}
              {receipt.state === 'payment-pending' &&
                payment.allowedActions.includes('open-checkout') &&
                Date.parse(payment.expiresAt) > now && (
                  <a href={payment.checkoutUrl} target="_blank" rel="noopener noreferrer">
                    前往安全付款頁面<ExternalMark glyph={false} />
                  </a>
                )}
            </div>
          )}
          {receipt.refund && (
            <p>
              退款：{receipt.refund.state === 'completed' ? '已完成' : '等待處理'} ·{' '}
              {foodMoney(receipt.refund.amount)}
            </p>
          )}
          {receipt.pickup.callCount > 0 && (
            <p>
              店家已叫號 {receipt.pickup.callCount} 次
              {receipt.pickup.lastCalledAt
                ? `，最近一次 ${foodTime(receipt.pickup.lastCalledAt)}`
                : ''}
              。叫號不代表已取餐。
            </p>
          )}
          {!suggestReadyPickup && credential}
          {receipt.allowedActions.includes('cancel') && (
            <div className={styles.fields}>
              <h3>取消這筆訂單</h3>
              <Select
                label="取消原因"
                disabled={locked}
                value={reason}
                options={[
                  { value: 'changed-mind', label: '改變主意' },
                  { value: 'ordered-by-mistake', label: '點錯餐點' },
                  { value: 'pickup-time-no-longer-works', label: '無法在取餐時間前往' },
                  { value: 'other', label: '其他原因' },
                ]}
                onChange={(event) => {
                  setReason(event.target.value as NuniFoodCustomerCancelReason);
                  setCancelConfirmed(false);
                }}
              />
              {reason === 'other' && (
                <Textarea
                  label="取消原因說明"
                  minLength={3}
                  maxLength={500}
                  disabled={locked}
                  value={detail}
                  onChange={(event) => {
                    setDetail(event.target.value);
                    setCancelConfirmed(false);
                  }}
                />
              )}
              <label className={styles.check}>
                <input
                  type="checkbox"
                  disabled={locked}
                  checked={cancelConfirmed}
                  onChange={(event) => setCancelConfirmed(event.target.checked)}
                />
                我確認要取消這筆訂單
              </label>
              <Button
                disabled={
                  locked || !cancelConfirmed || (reason === 'other' && detail.trim().length < 3)
                }
                onClick={() => {
                  if (
                    !cancelConfirmed ||
                    locked ||
                    (reason === 'other' && detail.trim().length < 3)
                  )
                    return;
                  void task.send({
                    action: 'cancel',
                    input: {
                      reason,
                      ...(reason === 'other' ? { reasonDetail: detail.trim() } : {}),
                      idempotencyKey: foodKey(),
                    },
                  });
                }}
              >
                確認取消訂單
              </Button>
            </div>
          )}
          <FoodOrderReceipt
            expandLines={inProgress}
            order={{
              id: receipt.id,
              locationName: receipt.locationName,
              lines: receipt.lines,
              total: receipt.total,
              createdAt: receipt.createdAt,
              updatedAt: receipt.updatedAt,
            }}
          />
        </div>
      )}
    </section>
  );
}

function PaymentActions({
  client,
  tenantId,
  locationId,
  task,
  disabled,
}: {
  client: FoodClient;
  tenantId: string;
  locationId: string;
  task: ReturnType<typeof useFoodMutation>;
  disabled: boolean;
}) {
  const load = useCallback(
    () => client.getPaymentMethods(tenantId, locationId),
    [client, tenantId, locationId],
  );
  const methods = useFoodRead(load);
  return (
    <div>
      {methods.loading && <p role="status">正在確認可用付款方式…</p>}
      {methods.error && (
        <>
          <p role="alert">{methods.error}</p>
          <Button disabled={methods.loading} onClick={() => void methods.reload()}>
            重新確認付款方式
          </Button>
        </>
      )}
      {methods.data?.unavailableMessage && <p>{methods.data.unavailableMessage}</p>}
      <div className={styles.bar}>
        {methods.data?.methods.map((method) => (
          <div key={method.method}>
            <Button
              disabled={disabled || !method.available}
              onClick={() => {
                if (!method.available || disabled) return;
                void task.send({
                  action: 'pay',
                  input: { method: method.method, idempotencyKey: foodKey() },
                });
              }}
            >
              {method.label}
            </Button>
            {!method.available && method.unavailableMessage && <p>{method.unavailableMessage}</p>}
          </div>
        ))}
      </div>
    </div>
  );
}

export function PickupQr({ token }: { token: string }) {
  const [image, setImage] = useState<{ token: string; data: string } | null>(null);
  useEffect(() => {
    let active = true;
    void QRCode.toDataURL(token, { width: 256, margin: 2, errorCorrectionLevel: 'M' })
      .then((data) => {
        if (active) setImage({ token, data });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [token]);
  return image?.token === token ? (
    <Image
      src={image.data}
      width={256}
      height={256}
      unoptimized
      alt="讓店員核對的一次性取餐 QR Code"
    />
  ) : null;
}

type OrderPillInput = Parameters<typeof customerOrderSteps>[0]['state'];
/** Status pill for a customer order: 待付款 / 已接單 / 準備中 / 可取餐 / 已取餐 / 已取消. */
export function customerOrderPill(state: OrderPillInput): FoodPill {
  switch (state) {
    case 'payment-pending':
      return { label: '待付款', tone: 'warning' };
    case 'paid':
      return { label: '待接單', tone: 'warning' };
    case 'accepted':
      return { label: '已接單', tone: 'brand' };
    case 'preparing':
      return { label: '準備中', tone: 'brand' };
    case 'ready':
      return { label: '可取餐', tone: 'success' };
    case 'fulfilled':
      return { label: '已取餐', tone: 'neutral' };
    case 'cancellation-pending-refund':
    case 'rejection-pending-refund':
      return { label: '退款處理中', tone: 'warning' };
    case 'rejected':
      return { label: '店家未接單', tone: 'danger' };
    case 'payment-expired':
      return { label: '付款已到期', tone: 'danger' };
    default:
      return { label: '已取消', tone: 'neutral' };
  }
}

/** 已接單 → 餐點準備中 → 可取餐. A time only when the order data has one. */
export function customerOrderSteps(order: NuniFoodCustomerOrderDetail): OrderStep[] {
  const rank: Record<string, number> = { accepted: 1, preparing: 2, ready: 3, fulfilled: 4 };
  const at = rank[order.state] ?? 0;
  const step = (index: number): OrderStep['state'] =>
    at > index ? 'done' : at === index ? 'current' : 'pending';
  return [
    { label: '已接單', glyph: 'check', state: at >= 1 ? 'done' : 'pending' },
    { label: '餐點準備中', glyph: 'clock', state: at >= 3 ? 'done' : step(2) },
    {
      label: '可取餐',
      glyph: 'bag',
      state: at >= 4 ? 'done' : step(3),
      time: order.pickup.readyAt ? foodTime(order.pickup.readyAt) : undefined,
    },
  ];
}
