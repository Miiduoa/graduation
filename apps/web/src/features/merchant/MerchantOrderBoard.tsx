import { useId } from 'react';
import type { NuniFoodStaffOrderQueueItem as Order } from '@campus/shared/src/nuniFood';
import { Button } from '@/components/ui/Button';
import { foodMoney, foodStateLabels, foodTime } from '@/features/food/foodState';
import { merchantOrderBucket, merchantOrderNextStep } from '@/features/food/foodOrderGuidance';
import type { MerchantWorkspaceQueue } from '@/lib/merchantWorkspaceNavigation';
import styles from './MerchantOrderDesk.module.css';

export const stationLabels = { hot: '熱食', cold: '冷食', drinks: '飲品', combo: '組餐' };
const cardStatus: Partial<Record<Order['state'], string>> = {
  ready: '可取餐',
  preparing: '備餐中',
  paid: '新訂單',
};
export const actionLabels: Record<string, string> = {
  'record-counter-payment': '登記櫃檯收款',
  accept: '接單',
  reject: '無法接單',
  'cancel-accepted': '取消已接訂單',
  'confirm-counter-refund': '確認已退還款項',
  'fulfill-pickup': '核對憑證並交付餐點',
};
export const channelLabels = {
  cash: '現場現金',
  'campus-ledger': '校內記帳',
  counter: '櫃檯收款',
  online: '線上付款',
  demo: '測試付款',
};

type Controls = {
  locked: boolean;
  selectedId?: string;
  onSelect(order: Order, action: string, trigger: HTMLButtonElement): void;
  onTicket(
    order: Order,
    action: 'start-preparation' | 'mark-ready',
    ticketId: string,
    trigger: HTMLButtonElement,
  ): void;
};

export function splitOrderQueue(orders: Order[]) {
  const incoming: Order[] = [];
  const preparing: Order[] = [];
  const pickup: Order[] = [];
  for (const order of orders) {
    // A read-only order may have no available actions. Its status still determines its lane.
    if (order.state === 'ready') pickup.push(order);
    else if (
      order.state === 'payment-pending' ||
      order.state === 'paid' ||
      order.state.endsWith('-pending-refund') ||
      merchantOrderBucket(order) === 'incoming'
    )
      incoming.push(order);
    else preparing.push(order);
  }
  const byPickup = (a: Order, b: Order) =>
    Date.parse(a.requestedPickupAt) - Date.parse(b.requestedPickupAt);
  return {
    incoming: incoming.sort(byPickup),
    preparing: preparing.sort(byPickup),
    pickup: pickup.sort(byPickup),
  };
}

export function MerchantOrderBoard({
  lanes,
  queue,
  ...controls
}: Controls & { lanes: ReturnType<typeof splitOrderQueue>; queue: MerchantWorkspaceQueue }) {
  const headingId = useId();
  const columns = [
    { name: '待接單', orders: lanes.incoming, visible: queue !== 'active' },
    { name: '備餐中', orders: lanes.preparing, visible: queue !== 'incoming' },
    { name: '等待取餐', orders: lanes.pickup, visible: queue !== 'incoming' },
  ].filter((column) => column.visible);
  return (
    <div className={styles.board}>
      {columns.map(({ name, orders }) => (
        <section className={styles.lane} key={name} aria-labelledby={headingId + name}>
          <h4 id={headingId + name}>{name}</h4>
          {orders.length === 0 && <p>目前沒有訂單</p>}
          {orders.map((order) => (
            <OrderCard key={order.id} order={order} {...controls} />
          ))}
        </section>
      ))}
    </div>
  );
}

function OrderCard({ order, locked, selectedId, onSelect, onTicket }: Controls & { order: Order }) {
  const code = order.pickupDisplayCode;
  const heading = useId();
  const next = merchantOrderNextStep(order);
  const actions = order.allowedActions.filter((action) => action in actionLabels);
  const tickets = order.kitchenTickets ?? [];
  return (
    <article
      className={styles.card}
      aria-labelledby={heading}
      data-selected={order.id === selectedId || undefined}
    >
      <details>
        <summary
          aria-label={
            '訂單明細 ' +
            code +
            '，' +
            foodStateLabels[order.state] +
            '，' +
            foodTime(order.requestedPickupAt) +
            ' 取餐'
          }
        >
          <span className={styles.identity}>
            <strong id={heading}>{code.startsWith('#') ? code : '#' + code}</strong>
            <span
              className={styles.status}
              data-attention={
                ['paid', 'payment-pending'].includes(order.state) ||
                order.state.endsWith('-pending-refund') ||
                undefined
              }
            >
              {cardStatus[order.state] ?? foodStateLabels[order.state]}
            </span>
          </span>
          <time dateTime={order.requestedPickupAt}>{foodTime(order.requestedPickupAt)} 取餐</time>
        </summary>
        <p>
          取餐 {code} · {foodStateLabels[order.state]}
        </p>
        <p>訂單 {order.id}</p>
        {order.tableCode && <p>桌號 {order.tableCode}</p>}
        {order.viewerScope === 'cash-register' && (
          <p>{order.paymentChannel ? channelLabels[order.paymentChannel] : '尚未登記付款'}</p>
        )}
        <p>{next}</p>
      </details>
      <ul>
        {order.lines.map((line, index) => (
          <li key={index}>
            <p className={styles.line}>
              {line.nameSnapshot}
              <span>× {line.quantity}</span>
            </p>
            {line.selectedOptions.length > 0 && (
              <p>{line.selectedOptions.map((option) => option.nameSnapshot).join('、')}</p>
            )}
            {line.customerNote && <p className={styles.specialRequest}>{line.customerNote}</p>}
          </li>
        ))}
      </ul>
      {order.viewerScope === 'cash-register' && (
        <p className={styles.line}>
          合計<span>{foodMoney(order.total)}</span>
        </p>
      )}
      {actions.map((action) => (
        <Button
          key={action}
          variant={
            ['accept', 'record-counter-payment', 'fulfill-pickup'].includes(action)
              ? 'primary'
              : 'default'
          }
          disabled={locked}
          aria-label={actionLabels[action] + '：' + code}
          onClick={(event) => onSelect(order, action, event.currentTarget)}
        >
          {actionLabels[action]}
        </Button>
      ))}
      {order.state === 'ready' && <p className={styles.specialRequest}>尚未核銷</p>}
      {tickets.map((ticket) => {
        const station = stationLabels[ticket.station];
        return (
          <div className={styles.ticket} key={ticket.id}>
            <p>
              {station}工作單 ·{' '}
              {
                {
                  queued: '待準備',
                  preparing: '準備中',
                  ready: '已完成',
                  fulfilled: '已交付',
                  cancelled: '已取消',
                }[ticket.state]
              }
            </p>
            {ticket.allowedActions.map((action) => {
              if (!order.allowedActions.includes(action)) return null;
              const label = action === 'start-preparation' ? '開始備餐' : '餐點已備妥';
              return (
                <Button
                  key={action}
                  variant="primary"
                  disabled={locked}
                  aria-label={label + '：' + code + '，' + station + '，' + ticket.id}
                  onClick={(event) => onTicket(order, action, ticket.id, event.currentTarget)}
                >
                  {label}
                </Button>
              );
            })}
          </div>
        );
      })}
    </article>
  );
}
