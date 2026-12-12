'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { createNuniFoodClient } from '@campus/shared/src/nuniFood';
import {
  FOOD_POLL_MS,
  canShowPickupCredential,
  isFoodOrderInProgress,
} from '@campus/shared/src/foodOrderGuidance';
import { browserRequest, useNuniSession } from '@/features/nuni/Session';
import { NuniSignIn } from '@/components/NuniSignIn';
import { Button, buttonClassName } from '@/components/ui/Button';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryList } from '@/components/ui/Summary';
import { PickupTicketCard, foodKitStyles, type FoodPill } from './FoodKit';
import { PickupQr, customerOrderPill } from './FoodOrders';
import { foodMoney, foodTime, useFoodRead } from './foodState';
import styles from './Food.module.css';

/**
 * M33 取餐憑證 (web). The one-time token stays hidden until the student chooses
 * 「出示取餐憑證」; an expired token shows 「取餐憑證已到期」 with a refresh, never the old code.
 */
export function FoodPickupTicket({ tenantId, orderId }: { tenantId: string; orderId: string }) {
  const auth = useNuniSession();
  const orderHref = `/food?tenant=${encodeURIComponent(tenantId)}&order=${encodeURIComponent(orderId)}`;
  if (auth.loading) return <StatusView kind="loading" description="正在確認帳號…" />; // ui-gate: allow-helper-copy: loading status text, not an entry caption
  if (!auth.session || auth.pendingLogout)
    return <NuniSignIn returnUrl={`/orders/${encodeURIComponent(orderId)}/pickup?tenant=${encodeURIComponent(tenantId)}`} />;
  return (
    <Ticket
      key={`${auth.session.platformAccountId}:${auth.session.context}`}
      context={auth.session.context}
      tenantId={tenantId}
      orderId={orderId}
      orderHref={orderHref}
    />
  );
}

function Ticket({
  context,
  tenantId,
  orderId,
  orderHref,
}: {
  context: string;
  tenantId: string;
  orderId: string;
  orderHref: string;
}) {
  const client = useMemo(
    () =>
      createNuniFoodClient((path, input, query) =>
        browserRequest(path, context, input, undefined, query),
      ),
    [context],
  );
  const load = useCallback(() => client.getOrder(tenantId, orderId), [client, tenantId, orderId]);
  const order = useFoodRead(load, {
    pollMs: FOOD_POLL_MS,
    shouldPoll: (data) => !data || isFoodOrderInProgress(data.state),
  });
  const [shown, setShown] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const actions = (
    <div className={styles.bar}>
      <Link href={orderHref} className={buttonClassName({ variant: 'primary', size: 'action' })}>
        返回訂單
      </Link>
      <Link href="/today" className={buttonClassName({ variant: 'secondary', size: 'action' })}>
        回到今天
      </Link>
    </div>
  );
  const data = order.data;
  if (!data)
    return (
      <div className={styles.stack}>
        {order.error ? (
          <StatusView
            kind="error"
            title="訂單讀取失敗"
            details={[{ label: '錯誤', value: order.error }]}
            onRetry={() => void order.reload()}
            retryLabel="重新讀取訂單"
          />
        ) : (
          <>
            {/* ui-gate: allow-helper-copy: loading status text, not an entry caption */}
            <StatusView kind="loading" description="正在讀取取餐憑證…" />
          </>
        )}
        {actions}
      </div>
    );
  if (data.state === 'fulfilled')
    return (
      <div className={styles.stack}>
        <StatusView
          kind="empty"
          title="已取餐"
          details={[
            ...(data.pickup.fulfilledAt
              ? [{ label: '核銷時間', value: foodTime(data.pickup.fulfilledAt) }]
              : []),
            { label: '訂單狀態', value: '已交付' },
          ]}
          action={{ label: '返回訂單紀錄', href: orderHref }}
        />
      </div>
    );
  const ready = data.state === 'ready';
  const current = !order.error && !order.loading;
  const token =
    current && ready && canShowPickupCredential(data, now) ? data.pickup.credential : null;
  const status: FoodPill = ready
    ? { label: '待取餐', tone: 'success' }
    : isFoodOrderInProgress(data.state)
      ? { label: '製作中', tone: 'brand' }
      : customerOrderPill(data.state);
  return (
    <div className={styles.stack}>
      {order.error ? <p role="alert">{order.error}</p> : null}
      <PickupTicketCard
        status={status}
        store={data.locationName}
        code={data.pickup.displayCode}
        time={
          ready && data.pickup.readyAt
            ? `${foodTime(data.pickup.readyAt)} 可取餐`
            : `預計 ${foodTime(data.requestedPickupAt)} 取餐`
        }
        rows={[
          ...data.lines.map((line) => ({
            label: `${line.nameSnapshot} · ${line.quantity} 份`,
            value: foodMoney(line.lineTotal),
          })),
          { label: '合計', value: foodMoney(data.total) },
        ]}
        orderLine={`訂單 ${data.id}`}
      >
        {ready && shown && token ? (
          <>
            <span id="pickup-token-hint" className={foodKitStyles.srOnly}>
              這組憑證只能使用一次；請勿轉傳給他人。
            </span>
            <div className={foodKitStyles.qr}>
              <PickupQr token={token.token} />
            </div>
            <SummaryList
              items={[
                { label: '有效期限', value: foodTime(token.expiresAt) },
                {
                  label: '文字憑證',
                  value: (
                    <code aria-label="一次性取餐憑證" aria-describedby="pickup-token-hint">
                      {token.token}
                    </code>
                  ),
                },
              ]}
            />
          </>
        ) : null}
      </PickupTicketCard>
      {ready && token ? (
        <div className={styles.bar}>
          {shown ? (
            <>
              <Button variant="secondary" size="action" onClick={() => setShown(false)}>
                收起憑證
              </Button>
              <Button
                variant="ghost"
                size="action"
                disabled={order.loading}
                onClick={() => void order.reload()}
              >
                重新取得憑證
              </Button>
            </>
          ) : (
            <Button variant="primary" size="action" onClick={() => setShown(true)}>
              出示取餐憑證
            </Button>
          )}
        </div>
      ) : ready ? (
        <StatusView
          kind="error"
          title="取餐憑證已到期"
          onRetry={() => void order.reload()}
          retryLabel="更新憑證"
        />
      ) : isFoodOrderInProgress(data.state) ? (
        <StatusView
          kind="unavailable"
          title="餐點製作中"
          details={[
            { label: '門市', value: data.locationName },
            { label: '預計取餐', value: foodTime(data.requestedPickupAt) },
            { label: '訂單狀態', value: status.label },
          ]}
          action={{ label: '更新訂單', onClick: () => void order.reload() }}
        />
      ) : null}
      {actions}
    </div>
  );
}
