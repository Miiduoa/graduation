'use client';

import Link from 'next/link';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type MouseEvent } from 'react';
import { NuniError } from '@campus/shared/src/nuni';
import {
  createNuniFoodClient,
  type NuniFoodStaffOrderQueueItem,
  type NuniFoodOrderCommandResult,
  type NuniFoodHandoverReceipt,
} from '@campus/shared/src/nuniFood';
import { browserRequest, useNuniSession } from '@/features/nuni/Session';
import { Button } from '@/components/ui/Button';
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
import {
  actionLabels,
  stationLabels,
  MerchantOrderBoard,
  splitOrderQueue,
} from './MerchantOrderBoard';
import { MerchantCashReview, ShiftBalance, cashDifference } from './MerchantCashReview';
import { isCurrentTabNavigationClick } from '@/lib/currentTabNavigation';
import {
  merchantWorkspaceHref,
  type MerchantWorkspaceQueue,
} from '@/lib/merchantWorkspaceNavigation';
import styles from '@/features/food/Food.module.css';
import { MerchantPublishedMenu } from './MerchantPublishedMenu';
import { PickupScanner } from './PickupScanner';
import deskStyles from './MerchantOrderDesk.module.css';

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
  availability,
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
  availability?: { open: boolean; revision: number; campusId: string | null; onChange(): void };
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
  const [previousQueue, setPreviousQueue] = useState(currentQueue);
  const queueHintId = useId();
  const [view, setView] = useState<'orders' | 'cash' | 'menu'>('orders');
  const [changing, setChanging] = useState<string | null>(null);
  const storeVersion = availability
    ? JSON.stringify([availability.revision, availability.open])
    : null;
  const countedInput = useRef<HTMLInputElement>(null);
  const shiftTarget = useRef<HTMLElement>(null);
  const confirmTarget = useRef<HTMLElement>(null);
  const returnTarget = useRef<HTMLButtonElement>(null);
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
  const shift = data.data?.shift;
  const shiftVersion = JSON.stringify([
    shift?.id,
    shift?.openingCash,
    shift?.expectedCash,
    shift?.campusLedgerTotal,
  ]);
  const [confirmedShift, setConfirmedShift] = useState<string | null>(null);
  const shiftConfirm = !!data.data && confirmedShift === shiftVersion;
  const setShiftConfirm = (value: boolean) => setConfirmedShift(value ? shiftVersion : null);
  const [selected, setSelected] = useState<{
    action: string;
    orderId: string;
    ticketId?: string;
  } | null>(null);
  const [fields, setFields] = useFoodDraft<
    Record<string, { token: string; reason: string; detail: string }>
  >(cache, `${scope}:order-fields`, {});
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const [receipt, setReceipt] = useState('');
  const [shiftOpen, setShiftOpen] = useState(true);
  const [wasSuspended, setWasSuspended] = useState(suspended);
  if (suspended !== wasSuspended) {
    setWasSuspended(suspended);
    if (suspended) {
      setSelected(null);
      setConfirmation(null);
      setConfirmedShift(null);
      setView('orders');
      setChanging(null);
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
    onRejected() {
      setConfirmation(null);
      setShiftConfirm(false);
    },
    onSuccess(result, intent) {
      setSelected(null);
      setConfirmation(null);
      setShiftConfirm(false);
      if (intent.action === 'open-shift') setReceipt('已開啟收銀班別。');
      else if (intent.action === 'handover') {
        const value = result as NuniFoodHandoverReceipt;
        const { expectedCash, countedCash } = value.closed;
        const difference =
          expectedCash && countedCash && expectedCash.amountMinor !== countedCash.amountMinor
            ? '待核對差額 ' +
              cashDifference(expectedCash.amountMinor, countedCash.amountMinor) +
              '。'
            : '';
        setReceipt(
          `交班已完成。應有現金 ${value.closed.expectedCash ? foodMoney(value.closed.expectedCash) : '請查看班別紀錄'}，實點 ${value.closed.countedCash ? foodMoney(value.closed.countedCash) : '已登記'}。${difference}${value.next ? '下一班已開啟。' : '目前沒有開啟的班別。'}`,
        );
        setCounted('');
        setHandoverNote('');
        setOpenNext(false);
        setNextCash('0');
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
  const { lanes, cashRows } = useMemo(() => {
    const orders = data.data?.queue.orders ?? [];
    return {
      lanes: splitOrderQueue(orders),
      cashRows: orders.filter((order) => order.viewerScope === 'cash-register'),
    };
  }, [data.data]);
  const activeCount = lanes.preparing.length + lanes.pickup.length;
  const showReview = view === 'cash' && cashRows.length > 0;
  const showMenu = view === 'menu' && !!availability;
  const switchTo = (target: typeof view) => {
    setView(target);
    setChanging(null);
    if (!task.pending && !task.busy) {
      setSelected(null);
      setConfirmation(null);
      setShiftConfirm(false);
    }
  };
  if (changing !== null && (storeVersion !== changing || !data.data)) setChanging(null);
  const chosen = data.data?.queue.orders.find((order) => order.id === selected?.orderId);
  // A poll can change the amount, food, payment state or current shift without
  // changing the order id or its permitted action. Require a fresh check in that case.
  const orderVersion = chosen ? JSON.stringify([selected, chosen, shift?.id]) : null;
  const confirmed = !!confirmation && confirmation === orderVersion;
  const selectOrder = (
    order: NuniFoodStaffOrderQueueItem,
    action: string,
    trigger: HTMLButtonElement,
    ticketId?: string,
  ) => {
    setChanging(null);
    returnTarget.current = trigger;
    setSelected({ action, orderId: order.id, ticketId });
    setConfirmation(null);
  };
  useEffect(() => {
    if (selected) confirmTarget.current?.focus();
  }, [selected]);
  if (confirmation && confirmation !== orderVersion) setConfirmation(null);
  // Invalidate a selection before drawing a different filter or a replaced ticket.
  // Submitted requests retain the original confirmation and recovery path.
  const ticket = chosen?.kitchenTickets?.find((item) => item.id === selected?.ticketId);
  const actionAllowed =
    !!selected &&
    !!chosen &&
    chosen.allowedActions.includes(
      selected.action as NuniFoodStaffOrderQueueItem['allowedActions'][number],
    ) &&
    (selected.action !== 'mark-ready' || !!ticket?.allowedActions.includes('mark-ready'));
  const actionLabel =
    selected?.action === 'mark-ready' ? '完成備餐單' : selected && actionLabels[selected.action];
  if (!task.busy && !task.pending) {
    if (previousQueue !== currentQueue || (selected && data.data && !actionAllowed)) {
      setPreviousQueue(currentQueue);
      setSelected(null);
      setConfirmation(null);
    }
    if (
      confirmedShift &&
      (!data.data ||
        confirmedShift !== shiftVersion ||
        (shift && !shift.allowedActions.includes('handover')))
    ) {
      setConfirmedShift(null);
    }
  }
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
      setConfirmation(null);
    }
  };
  const visibleOrderCount =
    currentQueue === 'incoming'
      ? lanes.incoming.length
      : currentQueue === 'active'
        ? activeCount
        : lanes.incoming.length + activeCount;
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
    setConfirmation(null);
  };
  const cashValid = (value: string) => /^\d+$/.test(value) && Number(value) <= 10_000_000;
  const discrepancy =
    cashValid(counted) &&
    shift?.expectedCash !== undefined &&
    Number(counted) !== shift.expectedCash.amountMinor;
  function submitOrder() {
    if (!selected || !actionAllowed || !form || !confirmed || locked) return;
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
      ...(selected.ticketId ? { ticketId: selected.ticketId } : {}),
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
  if (suspended) return null;
  return (
    <section className={deskStyles.desk} aria-label="門市訂單工作台">
      <div className={styles.bar}>
        <h2>{showMenu ? '菜單與門市' : showReview ? '櫃檯訂單' : '門市接單'}</h2>
        <div className={deskStyles.actions}>
          {(showMenu || showReview) && <Button onClick={() => switchTo('orders')}>返回訂單</Button>}
          {availability && data.data && !showMenu && (
            <Button variant="primary" onClick={() => switchTo('menu')}>
              門市設定
            </Button>
          )}
          {cashRows.length > 0 && !showReview && (
            <Button onClick={() => switchTo('cash')}>收款與對帳</Button>
          )}
          {availability && data.data && (
            <Button
              disabled={locked}
              onClick={() => {
                switchTo(view);
                setChanging(storeVersion);
              }}
            >
              {availability.open ? '暫停接單' : '恢復接單'}
            </Button>
          )}
          {data.data && (
            <Button
              onClick={() => {
                setShiftOpen(true);
                shiftTarget.current?.focus();
              }}
            >
              開班與交班
            </Button>
          )}
          <Button
            disabled={task.busy || data.loading}
            onClick={() => {
              setSelected(null);
              setConfirmation(null);
              setShiftConfirm(false);
              void data.reload();
            }}
          >
            更新工作台
          </Button>
        </div>
      </div>
      {changing && availability && (
        <section className={deskStyles.confirm} aria-label="確認門市接單狀態">
          <h3>{availability.open ? '暫停門市接單' : '恢復門市接單'}</h3>
          <p>
            {availability.open ? '暫停後，已接訂單仍需繼續處理。' : '恢復後，顧客可送出新訂單。'}
          </p>
          <div className={deskStyles.actions}>
            <Button
              variant="primary"
              disabled={locked}
              onClick={() => {
                if (changing !== storeVersion || locked) return;
                setChanging(null);
                availability.onChange();
              }}
            >
              {availability.open ? '確認暫停門市接單' : '確認恢復門市接單'}
            </Button>
            <Button onClick={() => setChanging(null)}>先不變更</Button>
          </div>
        </section>
      )}
      {data.loading && <p role="status">正在核對訂單與班別…</p>}
      {data.error && (
        <div>
          <p role="alert">{data.error}</p>
          {cursor && (
            <Button
              disabled={task.busy}
              onClick={() => {
                setSelected(null);
                setConfirmation(null);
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
      {data.data && (
        <div className={styles.stack}>
          {selected && chosen && form && (
            <section
              ref={confirmTarget}
              tabIndex={-1}
              className={deskStyles.confirm}
              aria-label="確認訂單操作"
            >
              <h3>
                {actionLabel} · 取餐 {chosen.pickupDisplayCode}
              </h3>
              {ticket && (
                <p>
                  {stationLabels[ticket.station]}工作單 · {ticket.id}
                </p>
              )}
              {chosen.viewerScope === 'cash-register' && <p>金額 {foodMoney(chosen.total)}</p>}
              {selected.action === 'record-counter-payment' && (
                <p>只在實際收到這筆款項後確認。此操作登記現場收款，不會替顧客刷卡。</p>
              )}
              {selected.action === 'confirm-counter-refund' && (
                <p>請先實際把款項退給顧客，才確認退款紀錄。</p>
              )}
              {selected.action === 'fulfill-pickup' && (
                <>
                  <p>請核對顧客出示的一次性憑證。單靠取餐號碼不能交付餐點。</p>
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
                  onChange={(event) => setConfirmation(event.target.checked ? orderVersion : null)}
                />
                {selected.action === 'mark-ready'
                  ? '我已核對備餐單與餐點'
                  : selected.action === 'record-counter-payment'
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
                  確認：{actionLabel}
                </Button>
                <Button
                  disabled={locked}
                  onClick={() => {
                    returnTarget.current?.focus();
                    setSelected(null);
                    setConfirmation(null);
                  }}
                >
                  先不操作
                </Button>
              </div>
            </section>
          )}
          {!data.data.shift ? (
            <section
              ref={shiftTarget}
              tabIndex={-1}
              className={deskStyles.opening}
              aria-label="收銀班別"
            >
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
          {showMenu && availability ? (
            <MerchantPublishedMenu
              client={client}
              tenantId={tenantId}
              locationId={locationId}
              campusId={availability.campusId}
            />
          ) : (
            <section aria-label="待處理訂單" className={styles.stack}>
              {showReview ? (
                <MerchantCashReview
                  rows={cashRows}
                  locked={locked}
                  onSelect={selectOrder}
                  onInspect={() => switchTo('cash')}
                />
              ) : (
                <>
                  <h3 className={deskStyles.srOnly}>待處理訂單</h3>
                  <div className={deskStyles.filters}>
                    <nav aria-label="訂單篩選" aria-describedby={queueHintId}>
                      {(
                        [
                          { value: 'all', label: '全部', count: data.data.queue.orders.length },
                          {
                            value: 'incoming',
                            label: '待收款與確認',
                            count: lanes.incoming.length,
                          },
                          { value: 'active', label: '備餐與取餐', count: activeCount },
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
                    <p id={queueHintId} className={deskStyles.srOnly}>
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
                  {visibleOrderCount > 0 && (
                    <MerchantOrderBoard
                      queue={currentQueue}
                      lanes={lanes}
                      locked={locked}
                      selectedId={selected?.orderId}
                      onSelect={selectOrder}
                      onTicket={(order, action, ticketId, trigger) =>
                        action === 'mark-ready'
                          ? selectOrder(order, action, trigger, ticketId)
                          : sendOrderIntent({
                              action,
                              orderId: order.id,
                              ticketId,
                              input: { idempotencyKey: foodKey() },
                            })
                      }
                    />
                  )}
                </>
              )}
              <div className={styles.bar} hidden={!cursor && !data.data.queue.nextCursor}>
                {cursor && (
                  <Button disabled={task.busy} onClick={() => setCursor(undefined)}>
                    回到第一頁待處理訂單
                  </Button>
                )}
                {data.data.queue.nextCursor && (
                  <Button
                    disabled={task.busy}
                    onClick={() => setCursor(data.data!.queue.nextCursor)}
                  >
                    下一頁待處理訂單
                  </Button>
                )}
              </div>
            </section>
          )}
          {data.data.shift ? (
            <details
              ref={(node) => {
                shiftTarget.current = node;
              }}
              tabIndex={-1}
              className={deskStyles.shift}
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
                <div className={deskStyles.columns}>
                  <div className={styles.fields}>
                    <ShiftBalance
                      shift={data.data.shift}
                      counted={cashValid(counted) ? Number(counted) : undefined}
                    />
                    <Input
                      ref={countedInput}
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
                  </div>
                  <div className={deskStyles.detail}>
                    <h3>接續新班</h3>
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
                    <label className={styles.check}>
                      <input
                        type="checkbox"
                        checked={shiftConfirm}
                        disabled={locked}
                        onChange={(event) => setShiftConfirm(event.target.checked)}
                      />
                      {discrepancy ? '已重新清點並確認差額' : '我已清點現金，確認交班內容'}
                    </label>
                    <Button
                      variant="primary"
                      disabled={
                        locked ||
                        !shiftConfirm ||
                        !cashValid(counted) ||
                        (openNext && !cashValid(nextCash))
                      }
                      onClick={() => {
                        if (
                          !shiftConfirm ||
                          locked ||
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
                      {discrepancy ? '確認含差額交班' : '確認交班'}
                    </Button>
                    {discrepancy && (
                      <Button
                        disabled={locked}
                        onClick={() => {
                          setShiftConfirm(false);
                          countedInput.current?.focus();
                          countedInput.current?.select();
                        }}
                      >
                        重新清點
                      </Button>
                    )}
                  </div>
                </div>
              ) : (
                <p role="status">這一班目前沒有交班操作。</p>
              )}
            </details>
          ) : null}
        </div>
      )}
    </section>
  );
}
