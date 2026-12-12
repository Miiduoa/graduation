import { useRef, useState } from 'react';
import type {
  NuniFoodCashRegisterOrderQueueItem as Transaction,
  NuniFoodShiftProjection,
} from '@campus/shared/src/nuniFood';
import { Button } from '@/components/ui/Button';
import { foodMoney, foodStateLabels, foodTime } from '@/features/food/foodState';
import { actionLabels, channelLabels } from './MerchantOrderBoard';
import styles from './MerchantOrderDesk.module.css';

const amount = (amountMinor: number) => foodMoney({ amountMinor, currency: 'TWD' });

export function cashDifference(expected: number, counted: number) {
  const delta = counted - expected;
  return (delta < 0 ? '−' : delta > 0 ? '+' : '') + amount(Math.abs(delta));
}

export function ShiftBalance({
  shift,
  counted,
}: {
  shift: NuniFoodShiftProjection;
  counted: number | undefined;
}) {
  // The queue contains only work in progress. Never infer drawer cash from its contents.
  const expected = shift.expectedCash?.amountMinor;
  const ready = counted !== undefined && expected !== undefined;
  return (
    <dl className={styles.balance} aria-label="現金交班">
      <div>
        <dt>開班現金</dt>
        <dd>{foodMoney(shift.openingCash)}</dd>
      </div>
      <div>
        <dt>應有現金</dt>
        <dd>{expected === undefined ? '待交班核對' : amount(expected)}</dd>
      </div>
      <div>
        <dt>實際盤點</dt>
        <dd>{counted === undefined ? '待盤點' : amount(counted)}</dd>
      </div>
      <div data-discrepancy={(ready && expected !== counted) || undefined}>
        <dt>待核對差額</dt>
        <dd aria-live="polite">{ready ? cashDifference(expected, counted) : '待核對'}</dd>
      </div>
    </dl>
  );
}

function statusFor(order: Transaction) {
  if (order.paymentChannel === 'demo') return '測試付款';
  if (order.state.endsWith('-pending-refund')) return '待退款';
  if (order.state === 'payment-pending') return '待收款';
  if (order.paymentChannel === 'campus-ledger') return '校內記帳';
  return order.paidAt && order.paymentChannel ? '已收款' : '待核對';
}

export function MerchantCashReview({
  rows,
  locked,
  onSelect,
  onInspect,
}: {
  rows: Transaction[];
  onInspect(): void;
  locked: boolean;
  onSelect(order: Transaction, action: string, trigger: HTMLButtonElement): void;
}) {
  const [selected, setSelected] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const order =
    rows.find((row) => row.id === selected) ??
    rows.find((row) => statusFor(row) === '待退款') ??
    rows[0];
  if (!order) return <p>此頁沒有可核對的交易</p>;
  return (
    <section className={styles.review} aria-label="收款與對帳">
      <h3>本頁待處理訂單</h3>
      <dl className={styles.totals}>
        {['已收款', '待收款', '待退款'].map((status) => (
          <div key={status}>
            <dt>{status}</dt>
            <dd>
              {amount(
                rows.reduce(
                  (sum, row) => (statusFor(row) === status ? sum + row.total.amountMinor : sum),
                  0,
                ),
              )}
            </dd>
          </div>
        ))}
      </dl>
      <div className={styles.columns}>
        <table className={styles.transactions}>
          <caption>交易紀錄</caption>
          <thead>
            <tr>
              {['訂單', '金額', '方式', '狀態'].map((name) => (
                <th key={name} scope="col">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} data-selected={row.id === order.id || undefined}>
                <th scope="row">
                  <Button
                    variant="ghost"
                    aria-pressed={row.id === order.id}
                    aria-label={'核對 ' + row.pickupDisplayCode + '，訂單 ' + row.id}
                    onClick={() => {
                      onInspect();
                      setSelected(row.id);
                      heading.current?.focus();
                    }}
                  >
                    {row.pickupDisplayCode}
                  </Button>
                </th>
                <td>{foodMoney(row.total)}</td>
                <td>{row.paymentChannel ? channelLabels[row.paymentChannel] : '未登記'}</td>
                <td>{statusFor(row)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <section className={styles.detail} aria-label="交易詳情">
          <h4 tabIndex={-1} ref={heading}>
            {order.pickupDisplayCode} ·{' '}
            {order.state.endsWith('-pending-refund') ? '取消與退款' : '收款明細'}
          </h4>
          <p>訂單 {order.id}</p>
          <p>訂單金額 {foodMoney(order.total)}</p>
          {order.paidAt && <p>收款時間 {foodTime(order.paidAt)}</p>}
          <p>{foodStateLabels[order.state]}</p>
          {order.allowedActions
            .filter((action) =>
              [
                'record-counter-payment',
                'confirm-counter-refund',
                'cancel-accepted',
                'reject',
              ].includes(action),
            )
            .map((action) => (
              <Button
                key={action}
                disabled={locked}
                variant="primary"
                onClick={(event) => onSelect(order, action, event.currentTarget)}
              >
                {actionLabels[action]}：{order.pickupDisplayCode}
              </Button>
            ))}
        </section>
      </div>
    </section>
  );
}
