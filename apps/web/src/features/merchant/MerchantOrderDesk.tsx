'use client';

import Link from 'next/link';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type MouseEvent } from 'react';
import { NuniError } from '@campus/shared/src/nuni';
import {
  createNuniFoodClient,
  type NuniFoodStaffOrderQueueItem,
  type NuniFoodOrderCommandResult,
  type NuniFoodHandoverReceipt,
  type NuniFoodShiftProjection,
} from '@campus/shared/src/nuniFood';
import { browserRequest, useNuniSession } from '@/features/nuni/Session';
import { Button } from '@/components/ui/Button';
import { SummaryList } from '@/components/ui/Summary';
import { FlowStatePanel } from '@/components/flow/FlowStatePanel';
import { Input, Select, Textarea } from '@/components/ui/Input';
import {
  FOOD_POLL_MS,
  FoodMutationStatus,
  foodKey,
  foodMoney,
  foodStateLabels,
  foodTime,
  useFoodDraft,
  useFoodMutation,
  useFoodRead,
  type FoodReadFlight,
  type FoodDraftCache,
  type FoodIntent,
} from '@/features/food/foodState';
import { merchantOrderBucket, merchantOrderNextStep } from '@/features/food/foodOrderGuidance';
import { isCurrentTabNavigationClick } from '@/lib/currentTabNavigation';
import {
  merchantWorkspaceHref,
  type MerchantWorkspaceQueue,
} from '@/lib/merchantWorkspaceNavigation';
import styles from '@/features/food/Food.module.css';
import { PickupScanner } from './PickupScanner';
import deskStyles from './MerchantOrderDesk.module.css';

const actionLabels: Record<string, string> = {
  'record-counter-payment': '登記櫃檯收款',
  accept: '接單',
  reject: '無法接單',
  'cancel-accepted': '取消已接訂單',
  'confirm-counter-refund': '確認已退還款項',
  'fulfill-pickup': '核對憑證並交付餐點',
};
const channelLabels = {
  cash: '現場現金',
  'campus-ledger': '校內記帳',
  counter: '櫃檯收款',
  online: '線上付款（已收到）',
  demo: '測試付款（沒有實際入帳）',
};
export function MerchantOrderDesk({
  context,
  tenantId,
  locationId,
  cache,
  canSend,
  captureSession,
  accessConfirmed = true,
  beginRead,
  readFlight,
  suspended = false,
  readWhileSuspended = false,
  queue: controlledQueue,
  onQueueChange,
  queueHref,
}: {
  context: string;
  tenantId: string;
  locationId: string;
  cache: FoodDraftCache;
  canSend?: () => boolean;
  captureSession?: () => () => boolean;
  accessConfirmed?: boolean;
  beginRead?: () => { confirm(): void; reject(failure: unknown): void; settle(): void } | null;
  readFlight?: () => FoodReadFlight;
  suspended?: boolean;
  readWhileSuspended?: boolean;
  queue?: MerchantWorkspaceQueue;
  onQueueChange?: (event: MouseEvent<HTMLAnchorElement>, queue: MerchantWorkspaceQueue) => void;
  queueHref?: (queue: MerchantWorkspaceQueue) => string;
}) {
  const auth = useNuniSession();
  const accountId = auth.session?.platformAccountId ?? '';
  const client = useMemo(
    () =>
      createNuniFoodClient((path, input, query) =>
        browserRequest(path, context, input, undefined, query),
      ),
    [context],
  );
  const scope = `merchant-food:${tenantId}:${locationId}`;
  const [cursor, setCursor] = useFoodDraft<string | undefined>(cache, `${scope}:cursor`, undefined);
  const [localQueue, setLocalQueue] = useState<MerchantWorkspaceQueue>('all');
  const currentQueue = controlledQueue ?? localQueue;
  const previousQueue = useRef(currentQueue);
  const queueHintId = useId();
  const load = useCallback(async () => {
    const observation = beginRead?.();
    if (observation === null) throw new NuniError(409, 'SESSION_CHANGED');
    // Each request can invalidate the workspace even after its sibling fails.
    const reject = (failure: unknown): never => {
      observation?.reject(failure);
      throw failure;
    };
    try {
      // Keep the poll in flight until both observations have settled.
      const [queue, shift] = await Promise.allSettled([
        client.listMerchantOrders(tenantId, locationId, { limit: 50, cursor }).catch(reject),
        client.getShift(tenantId, locationId).catch((error: unknown) => {
          if (
            error instanceof NuniError &&
            error.status === 404 &&
            error.code === 'FOOD_SHIFT_NOT_FOUND'
          )
            return null;
          return reject(error);
        }),
      ]);
      if (queue.status === 'rejected') throw queue.reason;
      if (shift.status === 'rejected') throw shift.reason;
      observation?.confirm();
      return { queue: queue.value, shift: shift.value };
    } finally {
      observation?.settle();
    }
  }, [beginRead, client, tenantId, locationId, cursor]);
  const data = useFoodRead(load, {
    pollMs: FOOD_POLL_MS,
    paused: suspended && !readWhileSuspended,
    serializeReads: !readFlight,
    readFlight,
  });
  const [opening, setOpening] = useFoodDraft(cache, `${scope}:opening`, '0');
  const [counted, setCounted] = useFoodDraft(cache, `${scope}:counted`, '');
  const [openNext, setOpenNext] = useFoodDraft(cache, `${scope}:open-next`, false);
  const [nextCash, setNextCash] = useFoodDraft(cache, `${scope}:next-cash`, '0');
  const [handoverNote, setHandoverNote] = useFoodDraft(cache, `${scope}:handover-note`, '');
  const [confirmedShift, setConfirmedShift] = useState<{ id: string | null } | null>(null);
  const shiftConfirm =
    !!confirmedShift && !!data.data && confirmedShift.id === (data.data.shift?.id ?? null);
  const setShiftConfirm = (confirmed: boolean) => {
    setConfirmedShift(confirmed ? { id: data.data?.shift?.id ?? null } : null);
  };
  const [selected, setSelected] = useState<{ action: string; orderId: string } | null>(null);
  const [fields, setFields] = useFoodDraft<
    Record<string, { token: string; reason: string; detail: string }>
  >(cache, `${scope}:order-fields`, {});
  const [confirmed, setConfirmed] = useState(false);
  const [receipt, setReceipt] = useState('');
  /** Server receipts for shift writes (R169D / R173D); only set from a returned projection. */
  const [shiftReceipt, setShiftReceipt] = useState<
    | { kind: 'open'; shift: NuniFoodShiftProjection }
    | { kind: 'handover'; value: NuniFoodHandoverReceipt }
    | null
  >(null);
  const [varianceChecked, setVarianceChecked] = useState(false);
  const [shiftOpen, setShiftOpen] = useState(true);
  const [wasSuspended, setWasSuspended] = useState(suspended);
  if (suspended !== wasSuspended) {
    setWasSuspended(suspended);
    if (suspended) {
      setSelected(null);
      setConfirmed(false);
      setConfirmedShift(null);
    }
  }
  const execute = (intent: FoodIntent) => {
    const args = [tenantId, locationId] as const;
    switch (intent.action) {
      case 'open-shift':
        return client.openShift(...args, intent.input);
      case 'handover':
        return client.handoverShift(...args, intent.input);
      case 'record-counter-payment':
        return client.recordCounterPayment(...args, intent.orderId!, intent.input);
      case 'accept':
        return client.acceptOrder(...args, intent.orderId!, intent.input);
      case 'reject':
        return client.rejectOrder(...args, intent.orderId!, intent.input);
      case 'cancel-accepted':
        return client.cancelAcceptedOrder(...args, intent.orderId!, intent.input);
      case 'confirm-counter-refund':
        return client.confirmCounterRefund(...args, intent.orderId!, intent.input);
      case 'fulfill-pickup':
        return client.fulfillOrder(...args, intent.orderId!, intent.input);
      case 'start-preparation':
        return client.startTicket(...args, intent.orderId!, intent.ticketId!, intent.input);
      case 'mark-ready':
        return client.readyTicket(...args, intent.orderId!, intent.ticketId!, intent.input);
      default:
        throw new Error('Unsupported action');
    }
  };
  // A remounted desk must load its own queue and shift before sending, even
  // when the workspace detail is already confirmed and an old round is draining.
  const canSubmit = !suspended && accessConfirmed && !!data.data;
  const hasSubmitAccess = () => canSubmit && (canSend?.() ?? true);
  const task = useFoodMutation({
    cache,
    scope,
    accountId,
    settleAfterUnmount: true,
    captureSession,
    enabled: canSubmit,
    canSend: hasSubmitAccess,
    execute,
    reload: data.reload,
    onSuccess(result, intent) {
      setSelected(null);
      setConfirmed(false);
      setShiftConfirm(false);
      setVarianceChecked(false);
      if (intent.action === 'open-shift') {
        setReceipt('');
        setShiftReceipt({ kind: 'open', shift: result as NuniFoodShiftProjection });
      } else if (intent.action === 'handover') {
        setReceipt('');
        setShiftReceipt({ kind: 'handover', value: result as NuniFoodHandoverReceipt });
        setCounted('');
      } else {
        const value = result as NuniFoodOrderCommandResult;
        setReceipt(`訂單 ${value.orderId}：${foodStateLabels[value.state] ?? '已更新'}。`);
        if (intent.action === 'fulfill-pickup')
          setFields((current) => ({
            ...current,
            [intent.orderId!]: { token: '', reason: 'item-unavailable', detail: '' },
          }));
      }
    },
  });
  function sendOrderIntent(intent: FoodIntent) {
    void task.send(intent);
  }
  const locked = !canSubmit || task.busy || !!task.pending || task.storageBlocked;
  const incomingOrders = useMemo(
    () =>
      (data.data?.queue.orders ?? []).filter((order) => merchantOrderBucket(order) === 'incoming'),
    [data.data],
  );
  const activeOrders = useMemo(
    () =>
      (data.data?.queue.orders ?? []).filter((order) => merchantOrderBucket(order) === 'active'),
    [data.data],
  );
  useEffect(() => {
    if (previousQueue.current === currentQueue) return;
    // Already submitted work retains its original confirmation and recovery path.
    if (task.busy || task.pending) return;
    previousQueue.current = currentQueue;
    setSelected(null);
    setConfirmed(false);
  }, [currentQueue, task.busy, task.pending]);
  const hrefForQueue = (value: MerchantWorkspaceQueue) =>
    queueHref?.(value) ??
    merchantWorkspaceHref({ tenantId, locationId, section: 'orders', queue: value });
  const changeQueue = (event: MouseEvent<HTMLAnchorElement>, value: MerchantWorkspaceQueue) => {
    if (onQueueChange) {
      onQueueChange(event, value);
      return;
    }
    if (controlledQueue !== undefined || !isCurrentTabNavigationClick(event, event.currentTarget))
      return;
    event.preventDefault();
    setLocalQueue(value);
    if (value !== currentQueue && !task.busy && !task.pending) {
      setSelected(null);
      setConfirmed(false);
    }
  };
  const visibleOrderCount =
    currentQueue === 'incoming'
      ? incomingOrders.length
      : currentQueue === 'active'
        ? activeOrders.length
        : incomingOrders.length + activeOrders.length;
  useEffect(() => {
    if (!confirmedShift || !data.data || task.busy || task.pending) return;
    const shift = data.data.shift;
    if (
      confirmedShift.id !== (shift?.id ?? null) ||
      (shift && !shift.allowedActions.includes('handover'))
    )
      setConfirmedShift(null);
  }, [confirmedShift, data.data, task.busy, task.pending]);
  const chosen = data.data?.queue.orders.find((order) => order.id === selected?.orderId);
  useEffect(() => {
    if (!selected || !data.data || task.busy || task.pending) return;
    if (
      !chosen ||
      !chosen.allowedActions.includes(
        selected.action as NuniFoodStaffOrderQueueItem['allowedActions'][number],
      )
    ) {
      setSelected(null);
      setConfirmed(false);
    }
  }, [selected, data.data, chosen, task.busy, task.pending]);
  const form = selected
    ? (fields[selected.orderId] ?? { token: '', reason: 'item-unavailable', detail: '' })
    : null;
  const setField = (field: 'token' | 'reason' | 'detail', value: string) => {
    if (!selected || locked) return;
    setFields((previous) => ({
      ...previous,
      [selected.orderId]: {
        ...(previous[selected.orderId] ?? { token: '', reason: 'item-unavailable', detail: '' }),
        [field]: value,
      },
    }));
    setConfirmed(false);
  };
  const cashValid = (value: string) => /^\d+$/.test(value) && Number(value) <= 10_000_000;
  function submitOrder() {
    if (
      !selected ||
      !chosen ||
      !form ||
      !confirmed ||
      locked ||
      !chosen.allowedActions.includes(
        selected.action as NuniFoodStaffOrderQueueItem['allowedActions'][number],
      )
    )
      return;
    const reasonRequired = ['reject', 'cancel-accepted'].includes(selected.action);
    if (
      (selected.action === 'fulfill-pickup' &&
        !/^[A-Za-z0-9_-]{32,512}$/.test(form.token.trim())) ||
      (reasonRequired && form.reason === 'other' && form.detail.trim().length < 3)
    )
      return;
    sendOrderIntent({
      action: selected.action,
      orderId: selected.orderId,
      input: {
        idempotencyKey: foodKey(),
        ...(selected.action === 'fulfill-pickup' ? { pickupToken: form.token.trim() } : {}),
        ...(reasonRequired
          ? {
              reason: form.reason,
              ...(form.reason === 'other' ? { reasonDetail: form.detail.trim() } : {}),
            }
          : {}),
      },
    });
  }
  const expectedCash = data.data?.shift?.expectedCash;
  const variance =
    expectedCash && cashValid(counted) ? Number(counted) - expectedCash.amountMinor : 0;
  const varianceBlocked = variance !== 0 && !varianceChecked;
  if (suspended) return null;
  return (
    <section className={styles.panel} aria-label="門市訂單工作台">
      <div className={styles.bar}>
        <h2>門市接單</h2>
        <Button
          disabled={task.busy || data.loading}
          onClick={() => {
            setSelected(null);
            setConfirmed(false);
            setShiftConfirm(false);
            void data.reload();
          }}
        >
          更新工作台
        </Button>
      </div>
      {data.loading && <p role="status">正在核對訂單與班別…</p>}
      {data.error && (
        <div>
          <p role="alert">{data.error}</p>
          {cursor && (
            <Button
              disabled={task.busy}
              onClick={() => {
                setSelected(null);
                setConfirmed(false);
                setShiftConfirm(false);
                setCursor(undefined);
              }}
            >
              回到第一頁待處理訂單
            </Button>
          )}
        </div>
      )}
      <FoodMutationStatus task={task} retryDisabled={!canSubmit} />
      {receipt && <p role="status">{receipt}</p>}
      {shiftReceipt?.kind === 'open' && (
        <FlowStatePanel
          headingLevel={3}
          role="status"
          title="收銀班別已開啟"
          status={{ status: 'done', label: '已開啟' }}
          items={[
            { label: '開班時間', value: foodTime(shiftReceipt.shift.openedAt) },
            { label: '期初現金', value: foodMoney(shiftReceipt.shift.openingCash) },
          ]}
          primary={{ label: '返回工作台', onClick: () => setShiftReceipt(null) }}
        />
      )}
      {shiftReceipt?.kind === 'handover' && (
        <FlowStatePanel
          headingLevel={3}
          role="status"
          title="本班已交班"
          status={{ status: 'done', label: '已交班' }}
          items={[
            {
              label: '應有／實點現金',
              value: `${shiftReceipt.value.closed.expectedCash ? foodMoney(shiftReceipt.value.closed.expectedCash) : '—'} / ${shiftReceipt.value.closed.countedCash ? foodMoney(shiftReceipt.value.closed.countedCash) : '—'}`,
            },
            ...(shiftReceipt.value.closed.expectedCash && shiftReceipt.value.closed.countedCash
              ? [
                  {
                    label: '現金差額',
                    value: cashVarianceLabel(
                      shiftReceipt.value.closed.countedCash.amountMinor -
                        shiftReceipt.value.closed.expectedCash.amountMinor,
                    ),
                    tone:
                      shiftReceipt.value.closed.countedCash.amountMinor ===
                      shiftReceipt.value.closed.expectedCash.amountMinor
                        ? ('default' as const)
                        : ('warning' as const),
                  },
                ]
              : []),
            {
              label: '下一班期初現金',
              value: shiftReceipt.value.next
                ? foodMoney(shiftReceipt.value.next.openingCash)
                : '未開啟下一班',
            },
          ]}
          primary={{ label: '返回工作台', onClick: () => setShiftReceipt(null) }}
        />
      )}
      {data.data && (
        <div className={styles.stack}>
          {!data.data.shift ? (
            <section className={styles.row} aria-label="收銀班別">
              <h3>開始收銀</h3>
              <div className={styles.fields}>
                <p>先開啟班別，才可登記櫃檯收到的款項。</p>
                <Input
                  label="期初現金（元）"
                  type="number"
                  min={0}
                  max={10000000}
                  step={1}
                  disabled={locked}
                  value={opening}
                  onChange={(event) => {
                    setOpening(event.target.value);
                    setShiftConfirm(false);
                  }}
                />
                <label className={styles.check}>
                  <input
                    type="checkbox"
                    disabled={locked}
                    checked={shiftConfirm}
                    onChange={(event) => setShiftConfirm(event.target.checked)}
                  />
                  我已清點這一班的期初現金
                </label>
                <Button
                  disabled={locked || !shiftConfirm || !cashValid(opening)}
                  onClick={() => {
                    if (!shiftConfirm || locked || !cashValid(opening)) return;
                    sendOrderIntent({
                      action: 'open-shift',
                      input: { openingCashMinor: Number(opening), idempotencyKey: foodKey() },
                    });
                  }}
                >
                  確認開班
                </Button>
              </div>
            </section>
          ) : null}
          <section aria-label="待處理訂單" className={styles.stack}>
            <div>
              <h3>待處理訂單</h3>
            </div>
            <div className={deskStyles.filters}>
              <nav aria-label="訂單篩選" aria-describedby={queueHintId}>
                {(
                  [
                    { value: 'all', label: '全部', count: data.data.queue.orders.length },
                    { value: 'incoming', label: '待收款與確認', count: incomingOrders.length },
                    { value: 'active', label: '備餐與取餐', count: activeOrders.length },
                  ] as const
                ).map(({ value, label, count }) => (
                  <Link
                    key={value}
                    href={hrefForQueue(value)}
                    prefetch={false}
                    aria-current={currentQueue === value ? 'page' : undefined}
                    aria-label={`${label}，本頁 ${count} 筆`}
                    onClick={(event) => changeQueue(event, value)}
                  >
                    <span>{label}</span>
                    <span className={deskStyles.count} aria-hidden="true">
                      {count}
                    </span>
                  </Link>
                ))}
              </nav>
              <p id={queueHintId} className={deskStyles.hint}>
                數字只包含目前這一頁已載入的訂單。
              </p>
            </div>
            {visibleOrderCount === 0 && (
              <div className={deskStyles.empty}>
                <p>
                  {currentQueue === 'all'
                    ? '這一頁沒有待處理的訂單。'
                    : currentQueue === 'incoming'
                      ? '這一頁沒有待收款與確認的訂單。'
                      : '這一頁沒有備餐與取餐的訂單。'}
                </p>
                {currentQueue !== 'all' && (
                  <Link
                    href={hrefForQueue('all')}
                    prefetch={false}
                    onClick={(event) => changeQueue(event, 'all')}
                  >
                    清除篩選，查看本頁全部訂單
                  </Link>
                )}
              </div>
            )}
            {currentQueue !== 'active' && incomingOrders.length > 0 && (
              <div className={styles.orderGroup} aria-label="待收款與確認">
                <h4 className={styles.orderGroupTitle}>
                  待收款與確認 <span>{incomingOrders.length}</span>
                </h4>
                {incomingOrders.map((order) => (
                  <MerchantOrderCard
                    key={order.id}
                    order={order}
                    locked={locked}
                    selected={selected}
                    onSelect={(action) => {
                      setSelected({ action, orderId: order.id });
                      setConfirmed(false);
                    }}
                    onTicket={(action, ticketId) =>
                      sendOrderIntent({
                        action,
                        orderId: order.id,
                        ticketId,
                        input: { idempotencyKey: foodKey() },
                      })
                    }
                  />
                ))}
              </div>
            )}
            {currentQueue !== 'incoming' && activeOrders.length > 0 && (
              <div className={styles.orderGroup} aria-label="進行中訂單">
                <h4 className={styles.orderGroupTitle}>
                  備餐與取餐 <span>{activeOrders.length}</span>
                </h4>
                {activeOrders.map((order) => (
                  <MerchantOrderCard
                    key={order.id}
                    order={order}
                    locked={locked}
                    selected={selected}
                    onSelect={(action) => {
                      setSelected({ action, orderId: order.id });
                      setConfirmed(false);
                    }}
                    onTicket={(action, ticketId) =>
                      sendOrderIntent({
                        action,
                        orderId: order.id,
                        ticketId,
                        input: { idempotencyKey: foodKey() },
                      })
                    }
                  />
                ))}
              </div>
            )}
            <div className={styles.bar}>
              {cursor && (
                <Button disabled={task.busy} onClick={() => setCursor(undefined)}>
                  回到第一頁待處理訂單
                </Button>
              )}
              {data.data.queue.nextCursor && (
                <Button disabled={task.busy} onClick={() => setCursor(data.data!.queue.nextCursor)}>
                  下一頁待處理訂單
                </Button>
              )}
            </div>
          </section>
          {data.data.shift ? (
            <details
              className={styles.shiftDetails}
              aria-label="收銀班別"
              open={shiftOpen}
              onToggle={(event) => setShiftOpen(event.currentTarget.open)}
            >
              <summary>
                <span className={styles.shiftSummaryTitle}>目前收銀班別</span>
                <span className={styles.muted}>
                  開班 {foodTime(data.data.shift.openedAt)} · 期初{' '}
                  {foodMoney(data.data.shift.openingCash)} · 校內記帳{' '}
                  {foodMoney(data.data.shift.campusLedgerTotal)}
                </span>
              </summary>
              {data.data.shift.allowedActions.includes('handover') ? (
                <div className={styles.fields}>
                  <Input
                    label="交班實點現金（元）"
                    type="number"
                    min={0}
                    max={10000000}
                    step={1}
                    disabled={locked}
                    value={counted}
                    onChange={(event) => {
                      setCounted(event.target.value);
                      setShiftConfirm(false);
                    }}
                  />
                  <Textarea
                    label="交班備註（選填）"
                    maxLength={300}
                    disabled={locked}
                    value={handoverNote}
                    onChange={(event) => {
                      setHandoverNote(event.target.value);
                      setShiftConfirm(false);
                    }}
                  />
                  <label className={styles.check}>
                    <input
                      type="checkbox"
                      disabled={locked}
                      checked={openNext}
                      onChange={(event) => {
                        setOpenNext(event.target.checked);
                        setShiftConfirm(false);
                      }}
                    />
                    交班後開啟下一班
                  </label>
                  {openNext && (
                    <Input
                      label="下一班期初現金（元）"
                      type="number"
                      min={0}
                      max={10000000}
                      step={1}
                      disabled={locked}
                      value={nextCash}
                      onChange={(event) => {
                        setNextCash(event.target.value);
                        setShiftConfirm(false);
                      }}
                    />
                  )}
                  {expectedCash && cashValid(counted) ? (
                    <section aria-label={variance === 0 ? '交班現金' : '交班現金有差額'}>
                      {variance !== 0 ? <h4>交班現金有差額</h4> : null}
                      <SummaryList
                        items={[
                          { label: '應有現金', value: foodMoney(expectedCash) },
                          {
                            label: '實點現金',
                            value: foodMoney({ ...expectedCash, amountMinor: Number(counted) }),
                          },
                          {
                            label: '差額',
                            value: cashVarianceLabel(variance),
                            tone: variance === 0 ? 'default' : 'warning',
                          },
                        ]}
                      />
                      {variance !== 0 ? (
                        <label className={styles.check}>
                          <input
                            type="checkbox"
                            checked={varianceChecked}
                            disabled={locked}
                            onChange={(event) => setVarianceChecked(event.target.checked)}
                          />
                          已重新清點並確認差額
                        </label>
                      ) : null}
                    </section>
                  ) : null}
                  <label className={styles.check}>
                    <input
                      type="checkbox"
                      checked={shiftConfirm}
                      disabled={locked}
                      onChange={(event) => setShiftConfirm(event.target.checked)}
                    />
                    我已清點現金，確認交班內容
                  </label>
                  <Button
                    disabled={
                      locked ||
                      !shiftConfirm ||
                      varianceBlocked ||
                      !cashValid(counted) ||
                      (openNext && !cashValid(nextCash))
                    }
                    onClick={() => {
                      if (
                        !shiftConfirm ||
                        locked ||
                        varianceBlocked ||
                        !cashValid(counted) ||
                        (openNext && !cashValid(nextCash))
                      )
                        return;
                      sendOrderIntent({
                        action: 'handover',
                        input: {
                          countedCashMinor: Number(counted),
                          openNext,
                          ...(openNext ? { nextOpeningCashMinor: Number(nextCash) } : {}),
                          ...(handoverNote.trim() ? { note: handoverNote.trim() } : {}),
                          idempotencyKey: foodKey(),
                        },
                      });
                    }}
                  >
                    {variance !== 0 && expectedCash && cashValid(counted)
                      ? '確認含差額交班'
                      : '確認交班'}
                  </Button>
                </div>
              ) : null}
            </details>
          ) : null}
          {selected && chosen && form && (
            <section className={styles.row} aria-label="確認訂單操作">
              <h3>
                {actionLabels[selected.action]} · 取餐 {chosen.pickupDisplayCode}
              </h3>
              {chosen.viewerScope === 'cash-register' && <p>金額 {foodMoney(chosen.total)}</p>}
              {selected.action === 'fulfill-pickup' && (
                <>
                  <PickupScanner
                    key={selected.orderId}
                    disabled={locked}
                    onToken={(token) => setField('token', token)}
                  />
                  <Input
                    label="顧客的一次性取餐憑證"
                    autoComplete="off"
                    maxLength={512}
                    value={form.token}
                    disabled={locked}
                    onChange={(event) => setField('token', event.target.value)}
                  />
                </>
              )}
              {['reject', 'cancel-accepted'].includes(selected.action) && (
                <>
                  <Select
                    label="店家處理原因"
                    value={form.reason}
                    disabled={locked}
                    options={[
                      { value: 'item-unavailable', label: '餐點或食材不足' },
                      { value: 'location-closed', label: '門市無法供餐' },
                      { value: 'preparation-capacity', label: '無法負荷目前餐量' },
                      { value: 'payment-problem', label: '付款有問題' },
                      { value: 'other', label: '其他原因' },
                    ]}
                    onChange={(event) => setField('reason', event.target.value)}
                  />
                  {form.reason === 'other' && (
                    <Textarea
                      label="店家原因說明"
                      minLength={3}
                      maxLength={500}
                      value={form.detail}
                      disabled={locked}
                      onChange={(event) => setField('detail', event.target.value)}
                    />
                  )}
                </>
              )}
              <label className={styles.check}>
                <input
                  type="checkbox"
                  checked={confirmed}
                  disabled={locked}
                  onChange={(event) => setConfirmed(event.target.checked)}
                />
                {selected.action === 'record-counter-payment'
                  ? '我已實際收到這筆訂單的款項'
                  : selected.action === 'confirm-counter-refund'
                    ? '我已實際退還這筆款項'
                    : selected.action === 'fulfill-pickup'
                      ? '我已核對憑證，準備把這份餐交給顧客'
                      : '我已確認這筆訂單與處理內容'}
              </label>
              <div className={styles.bar}>
                <Button
                  disabled={
                    locked ||
                    !confirmed ||
                    (selected.action === 'fulfill-pickup' &&
                      !/^[A-Za-z0-9_-]{32,512}$/.test(form.token.trim())) ||
                    (['reject', 'cancel-accepted'].includes(selected.action) &&
                      form.reason === 'other' &&
                      form.detail.trim().length < 3)
                  }
                  onClick={submitOrder}
                >
                  確認：{actionLabels[selected.action]}
                </Button>
                <Button
                  disabled={locked}
                  onClick={() => {
                    setSelected(null);
                    setConfirmed(false);
                  }}
                >
                  先不操作
                </Button>
              </div>
            </section>
          )}
        </div>
      )}
    </section>
  );
}

function MerchantOrderCard({
  order,
  locked,
  selected,
  onSelect,
  onTicket,
}: {
  order: NuniFoodStaffOrderQueueItem;
  locked: boolean;
  selected: { action: string; orderId: string } | null;
  onSelect(action: string): void;
  onTicket(action: 'start-preparation' | 'mark-ready', ticketId: string): void;
}) {
  const next = merchantOrderNextStep(order);
  const highlighted = selected?.orderId === order.id;
  return (
    <article className={styles.row} data-selected={highlighted || undefined}>
      <h4>
        取餐 {order.pickupDisplayCode} · {foodStateLabels[order.state]}
      </h4>
      <p className={styles.nextStep}>{next}</p>
      <p>
        訂單 {order.id} · 預計 {foodTime(order.requestedPickupAt)}
      </p>
      {order.lines.map((line, index) => (
        <p key={index}>
          {[
            `${line.nameSnapshot} × ${line.quantity}`,
            line.selectedOptions.map((option) => option.nameSnapshot).join('、'),
            line.customerNote,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      ))}
      {order.viewerScope === 'cash-register' && (
        <>
          <p className={styles.amount}>應付 {foodMoney(order.total)}</p>
          <p>{order.paymentChannel ? channelLabels[order.paymentChannel] : '尚未登記付款'}</p>
        </>
      )}
      <div className={styles.bar}>
        {order.allowedActions
          .filter((action) => action in actionLabels)
          .map((action) => (
            <Button
              key={action}
              variant={
                action === 'accept' ||
                action === 'record-counter-payment' ||
                action === 'fulfill-pickup'
                  ? 'primary'
                  : 'default'
              }
              disabled={locked}
              onClick={() => onSelect(action)}
            >
              {actionLabels[action]}：{order.pickupDisplayCode}
            </Button>
          ))}
      </div>
      {(order.kitchenTickets ?? []).map((ticket) => (
        <div className={styles.bar} key={ticket.id}>
          <p>
            {{ hot: '熱食', cold: '冷食', drinks: '飲品', combo: '組餐' }[ticket.station]}
            工作單 ·{' '}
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
          {ticket.allowedActions.includes('start-preparation') &&
            order.allowedActions.includes('start-preparation') && (
              <Button disabled={locked} onClick={() => onTicket('start-preparation', ticket.id)}>
                開始備餐：{ticket.id}
              </Button>
            )}
          {ticket.allowedActions.includes('mark-ready') &&
            order.allowedActions.includes('mark-ready') && (
              <Button disabled={locked} onClick={() => onTicket('mark-ready', ticket.id)}>
                餐點已備妥：{ticket.id}
              </Button>
            )}
        </div>
      ))}
    </article>
  );
}

function cashVarianceLabel(delta: number): string {
  if (delta === 0) return 'NT$0';
  const amount = `NT$${Math.abs(delta).toLocaleString('zh-TW')}`;
  return delta < 0 ? `短少 ${amount}` : `多出 ${amount}`;
}
