import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, ScrollView, Text, View } from 'react-native';
import * as Crypto from 'expo-crypto';
import QRCode from 'react-native-qrcode-svg';
import {
  FOOD_POLL_MS,
  canShowPickupCredential,
  foodCustomerNextStep,
  isFoodOrderInProgress,
} from '@campus/shared/src/foodOrderGuidance';
import { canStartFoodOrder, foodQuoteProblem } from '@campus/shared/src/nuniFood';
import type {
  NuniFoodCancelInput,
  NuniFoodCustomerOrderDetail,
  NuniFoodCreateOrderInput,
  NuniFoodMenuItem,
  NuniFoodOrderCommandResult,
  NuniFoodQuoteInput,
  NuniFoodQuoteProjection,
  NuniFoodQuoteLine,
} from '@campus/shared/src/nuniFoodTypes';
import { useNuniSession } from '../../state/nuniSession';
import {
  ActionButton,
  PageTitle,
  StatePanel,
  StatusPill,
  SummaryCard,
  SummaryRow,
  kitType,
  type StatusPillTone,
} from '../../ui/kit';
import {
  OrderProgressSteps,
  PickupTicketCard,
  RestaurantCard,
  type OrderStep,
} from '../../ui/food/FoodKit';
import { theme } from '../../ui/theme';
import { useThemeVersion } from '../../ui/useThemeStyleSheet';
import { safeNavigate } from '../../utils/safeNavigate';
import { useNuniDraftState } from '../../state/nuniDrafts';
import {
  FoodButton,
  FoodCard,
  FoodField,
  FoodQuantityStepper,
  FoodReadState,
  FoodStorageRecovery,
  FoodText,
  foodTime,
  money,
  orderState,
  useFoodClient,
  useFoodLoad,
  useFoodMutation,
  type FoodClient,
} from './NuniFoodUi';
import { isMobileOnlineOrderingEnabled, ONLINE_ORDERING_OFF_TEXT } from '../../utils/onlineOrdering';

import { PickupTimePicker } from './PickupTimePicker';
import { FoodQuickAdd } from './FoodQuickAdd';
import { formatPickupTime, pickupTimeFromMinutes } from './foodPickupTime';

const page = { padding: 20, paddingBottom: 48, gap: 16 };
const key = () => `food-${Crypto.randomUUID()}`;
type Selection = { tenantId: string; name: string; mode: 'menu' | 'orders' };
export function NuniFood() {
  const auth = useNuniSession();
  if (auth.loading || auth.pendingLogout || auth.error || !auth.session)
    return <FoodText>請先確認登入狀態。</FoodText>;
  return (
    <FoodAccount
      key={`${auth.session.platformAccountId}:${auth.session.context}`}
      context={auth.session.context}
    />
  );
}
function FoodAccount({ context }: { context: string }) {
  const client = useFoodClient(context);
  const [selected, select] = useNuniDraftState<Selection | null>('food:selected-realm', null);
  const orderingOn = isMobileOnlineOrderingEnabled();
  const active = selected && (orderingOn || selected.mode === 'orders') ? selected : null;
  if (active)
    return (
      <FoodRealm
        key={`${active.tenantId}:${active.mode}`}
        context={context}
        selection={active}
        onBack={() => select(null)}
      />
    );
  return (
    <ScrollView contentContainerStyle={page}>
      <FoodText title>點餐與取餐</FoodText>
      {!orderingOn ? <StatePanel kind="unavailable" title={ONLINE_ORDERING_OFF_TEXT} /> : null}
      {orderingOn ? <DiningRealms client={client} onSelect={select} /> : null}
      <OrderRealms client={client} onSelect={select} />
    </ScrollView>
  );
}

type RealmChoicesProps = { client: FoodClient; onSelect(selection: Selection): void };

function DiningRealms({ client, onSelect }: RealmChoicesProps) {
  const resource = useFoodLoad(client.listRealms);
  const realms = resource.data?.filter((realm) => realm.services.includes('food'));
  return (
    <>
      <FoodText title>選擇用餐校區</FoodText>
      <FoodReadState resource={resource} reloadLabel="重新讀取用餐校區" />
      {realms?.map((realm) => (
        <FoodButton key={realm.tenantId} onPress={() => onSelect({ ...realm, mode: 'menu' })}>
          {`查看餐點：${realm.name}`}
        </FoodButton>
      ))}
      {realms?.length === 0 ? <FoodText>目前沒有開放接單的門市。</FoodText> : null}
    </>
  );
}

function OrderRealms({ client, onSelect }: RealmChoicesProps) {
  const resource = useFoodLoad(client.listOrderRealms);
  return (
    <>
      <FoodText title>我的訂單</FoodText>
      <FoodReadState resource={resource} reloadLabel="重新讀取訂單校區" />
      {resource.data?.map((realm) => (
        <FoodButton key={realm.tenantId} onPress={() => onSelect({ ...realm, mode: 'orders' })}>
          {`訂單紀錄：${realm.name}`}
        </FoodButton>
      ))}
      {resource.data?.length === 0 ? <FoodText>目前沒有訂單紀錄。</FoodText> : null}
    </>
  );
}

function FoodRealm({
  context,
  selection,
  onBack,
}: {
  context: string;
  selection: Selection;
  onBack(): void;
}) {
  const client = useFoodClient(context);
  const [locationId, selectLocation] = useNuniDraftState<string | null>(
    `food:${selection.tenantId}:location`,
    null,
  );
  const [orderId, selectOrder] = useNuniDraftState<string | null>(
    `food:${selection.tenantId}:order`,
    null,
  );
  const orderingOn = isMobileOnlineOrderingEnabled();
  const [list, setList] = useState<{ mode: Selection['mode']; cursors: string[] }>({
    mode: selection.mode,
    cursors: [],
  });
  const mode = orderingOn ? list.mode : 'orders';
  const cursors = mode === list.mode ? list.cursors : [];
  const cursor = cursors.at(-1);
  const scroll = useRef<ScrollView>(null);
  useEffect(() => {
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, [mode, cursor]);
  const changeMode = (next: Selection['mode']) => {
    if (next !== list.mode) setList({ mode: next, cursors: [] });
  };
  const loader = useCallback(
    async () =>
      mode === 'menu'
        ? {
            kind: 'menu' as const,
            value: await client.listLocations(selection.tenantId, {
              limit: 20,
              ...(cursor ? { cursor } : {}),
            }),
          }
        : {
            kind: 'orders' as const,
            value: await client.listOrders(selection.tenantId, {
              limit: 20,
              ...(cursor ? { cursor } : {}),
            }),
          },
    [client, selection.tenantId, mode, cursor],
  );
  const resource = useFoodLoad(loader, {
    pollMs: mode === 'orders' ? FOOD_POLL_MS : undefined,
  });
  if (orderId)
    return (
      <FoodOrder
        key={orderId}
        context={context}
        tenantId={selection.tenantId}
        orderId={orderId}
        onBack={() => {
          selectOrder(null);
          if (mode === 'orders') void resource.load();
          else {
            selectLocation(null);
            changeMode('orders');
          }
        }}
      />
    );
  if (locationId && mode === 'menu')
    return (
      <FoodMenu
        key={locationId}
        context={context}
        tenantId={selection.tenantId}
        locationId={locationId}
        onBack={() => selectLocation(null)}
        onOrder={selectOrder}
      />
    );
  const nextCursor = resource.data?.value.nextCursor;
  return (
    <ScrollView ref={scroll} contentContainerStyle={page}>
      <FoodButton onPress={onBack}>返回用餐校區</FoodButton>
      <FoodText title>{selection.name}</FoodText>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        {orderingOn ? (
          <FoodButton
            selected={mode === 'menu'}
            onPress={() => changeMode('menu')}
          >
            餐點門市
          </FoodButton>
        ) : null}
        <FoodButton
          selected={mode === 'orders'}
          onPress={() => changeMode('orders')}
        >
          我的訂單
        </FoodButton>
      </View>
      {cursor || nextCursor ? <FoodText status>{`第 ${cursors.length + 1} 頁`}</FoodText> : null}
      <FoodReadState resource={resource} />
      {resource.data?.kind === 'menu' ? (
        <>
          {resource.data.value.locations.map((location) => (
            <FoodCard key={location.id}>
              <FoodText title>{location.name}</FoodText>
              {!(
                location.state === 'open' &&
                location.description === '店家進駐已核准，尚待完成營運設定。'
              ) ? (
                <FoodText>{location.description}</FoodText>
              ) : null}
              <FoodText>{location.zoneLabel}</FoodText>
              {location.merchantMode === 'full' && location.allowedActions.includes('view-menu') ? (
                <FoodButton
                  onPress={() => selectLocation(location.id)}
                >{`選餐：${location.name}`}</FoodButton>
              ) : (
                <FoodText>這間門市目前沒有開放站內點餐。</FoodText>
              )}
            </FoodCard>
          ))}
          {!resource.data.value.locations.length ? (
            <FoodText>
              {cursor ? '這一頁沒有門市，可以返回上一頁。' : '目前沒有開放的門市，已有訂單可至「我的訂單」查詢。'}
            </FoodText>
          ) : null}
        </>
      ) : null}
      {resource.data?.kind === 'orders' ? (
        <>
          {resource.data.value.orders.map((order) => (
            <FoodCard key={order.id}>
              <FoodText title>{order.locationName}</FoodText>
              <FoodText>{`${orderState[order.state]} · ${money(order.total)}`}</FoodText>
              <FoodText>{`預計取餐 ${foodTime(order.requestedPickupAt)}`}</FoodText>
              <FoodButton
                onPress={() => selectOrder(order.id)}
                accessibilityLabel={`查看訂單 ${order.id}`}
              >
                查看訂單
              </FoodButton>
            </FoodCard>
          ))}
          {!resource.data.value.orders.length ? (
            <FoodText>{cursor ? '這一頁沒有訂單，可以返回上一頁。' : '這個校區目前沒有你的訂單。'}</FoodText>
          ) : null}
        </>
      ) : null}
      {cursor ? (
        <FoodButton onPress={() => setList({ mode, cursors: cursors.slice(0, -1) })}>上一頁</FoodButton>
      ) : null}
      {nextCursor && !cursors.includes(nextCursor) ? (
        <FoodButton onPress={() => setList({ mode, cursors: [...cursors, nextCursor] })}>下一頁</FoodButton>
      ) : null}
      {cursors.length > 1 ? (
        <FoodButton onPress={() => setList({ mode, cursors: [] })}>回到第一頁</FoodButton>
      ) : null}
    </ScrollView>
  );
}

type CartLine = { quantity: string; selectedOptionIds: string[]; note: string; inBasket?: boolean };
type MenuStage = 'menu' | 'customize' | 'basket';
type MenuIntent =
  | { kind: 'quote'; input: NuniFoodQuoteInput }
  | { kind: 'order'; input: NuniFoodCreateOrderInput };
type LineIssue = { kind: 'quantity' | 'options' | 'item'; message: string };
const emptyLine = (): CartLine => ({ quantity: '0', selectedOptionIds: [], note: '' });
const activeCartEntries = (cart: Record<string, CartLine>) =>
  Object.entries(cart).filter(
    ([, value]) =>
      value.inBasket !== false && value.quantity !== '' && Number(value.quantity) !== 0,
  );
function OrderLines({ lines }: { lines: NuniFoodQuoteLine[] }) {
  return (
    <>
      {lines.map((line, index) => (
        <View key={`${line.menuItemId}:${index}`} style={{ gap: 4 }}>
          <FoodText>{`${line.nameSnapshot} × ${line.quantity} · ${money(line.lineTotal)}`}</FoodText>
          {line.selectedOptions.length ? (
            <FoodText subdued>
              {line.selectedOptions.map((option) => option.nameSnapshot).join('、')}
            </FoodText>
          ) : null}
          {line.customerNote ? <FoodText subdued>{`備註：${line.customerNote}`}</FoodText> : null}
        </View>
      ))}
    </>
  );
}
function describeOptions(item: NuniFoodMenuItem, line: CartLine) {
  const names = item.optionGroups.flatMap((group) =>
    group.options
      .filter((option) => line.selectedOptionIds.includes(option.id))
      .map((option) => option.name),
  );
  return names.length ? names.join('、') : item.optionGroups.length ? '尚未選配料' : '未加選配料';
}
function toggleOption(
  line: CartLine,
  group: NuniFoodMenuItem['optionGroups'][number],
  optionId: string,
) {
  if (line.selectedOptionIds.includes(optionId))
    return line.selectedOptionIds.filter((id) => id !== optionId);
  const previous =
    group.maximumSelections === 1
      ? line.selectedOptionIds.filter((id) => !group.options.some((option) => option.id === id))
      : line.selectedOptionIds;
  return [...previous, optionId];
}
function validateLine(item: NuniFoodMenuItem | undefined, line: CartLine): LineIssue | null {
  if (!item || !item.available || !item.allowedActions.includes('add-to-quote'))
    return { kind: 'item', message: `${item?.name ?? '此餐點'}目前無法加入。` };
  if (!/^\d+$/.test(line.quantity) || Number(line.quantity) < 1 || Number(line.quantity) > 20)
    return { kind: 'quantity', message: `${item.name}數量需為 1–20 份。` };
  for (const group of item.optionGroups) {
    const count = group.options.filter((option) =>
      line.selectedOptionIds.includes(option.id),
    ).length;
    if (count < group.minimumSelections || count > group.maximumSelections)
      return {
        kind: 'options',
        message: `「${item.name}」請選擇「${group.name}」（${group.minimumSelections}–${group.maximumSelections} 項）。`,
      };
  }
  if (
    line.selectedOptionIds.some(
      (id) =>
        !item.optionGroups.some((group) =>
          group.options.some((option) => option.id === id && option.available),
        ),
    )
  )
    return { kind: 'options', message: `「${item.name}」有無法使用的配料，請重新選擇。` };
  return null;
}
function FoodMenu({
  context,
  tenantId,
  locationId,
  onBack,
  onChooseOther,
  onOrder,
}: {
  context: string;
  tenantId: string;
  locationId: string;
  /** Embedded (NuniWorkspace) mode only: an in-page 返回門市列表 button. */
  onBack?(): void;
  /** Stack mode: 選擇其他餐廳 on a paused/closed store (the top bar owns back). */
  onChooseOther?(): void;
  onOrder(id: string): void;
}) {
  const client = useFoodClient(context);
  const chooseOther = onChooseOther ?? onBack;
  const scope = `food:${tenantId}:${locationId}`;
  const [cart, setCart] = useNuniDraftState<Record<string, CartLine>>(`${scope}:cart`, {});
  const [minutes, setMinutes] = useNuniDraftState(`${scope}:minutes`, '30');
  const [quote, setQuote] = useState<NuniFoodQuoteProjection | null>(null);
  const [submittingPickupAt, setSubmittingPickupAt] = useState<string>();
  const preparingQuote = useRef(false);
  const [stage, setStage] = useState<MenuStage>('menu');
  const [focusId, setFocusId] = useState<string | null>(null);
  const [customizeDraft, setCustomizeDraft] = useState<CartLine | null>(null);
  const [error, setError] = useState('');
  const [lineErrors, setLineErrors] = useState<Record<string, string>>({});
  const [confirmClear, setConfirmClear] = useState(false);
  const [now, setNow] = useState(Date.now());
  const loader = useCallback(
    () => client.getMenu(tenantId, locationId),
    [client, tenantId, locationId],
  );
  const resource = useFoodLoad(loader);
  const mutation = useFoodMutation<MenuIntent>(
    `${scope}:intent`,
    (intent) =>
      intent.kind === 'quote'
        ? client.createQuote(tenantId, intent.input)
        : client.createOrder(tenantId, intent.input),
    (receipt, intent) => {
      if (intent.kind === 'quote') setQuote(receipt as NuniFoodQuoteProjection);
      else {
        setCart({});
        setQuote(null);
        setStage('menu');
        setFocusId(null);
        setCustomizeDraft(null);
        setLineErrors({});
        onOrder((receipt as NuniFoodOrderCommandResult).orderId);
      }
    },
  );
  useEffect(() => {
    // A failed verification read may follow a successful save. Keep the time
    // fixed until storage recovery or a confirmed result unlocks the operation.
    if (!mutation.locked) setSubmittingPickupAt(undefined);
  }, [mutation.locked]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setNow(Date.now());
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, []);
  const locked = mutation.locked || !!quote;
  const currentMenu =
    !resource.loading && !resource.error && resource.data?.location.id === locationId
      ? resource.data
      : null;
  const acceptingOrders = !!currentMenu && canStartFoodOrder(currentMenu.location);
  function orderProblem(currentQuote: NuniFoodQuoteProjection, at: number) {
    if (!currentMenu) return '請重新讀取門市菜單，再確認這份報價。';
    if (!acceptingOrders) return '門市目前未開放點餐，請返回選擇其他門市或稍後重新讀取。';
    if (currentQuote.locationId !== locationId) return '報價門市不符，請返回購物車重新確認金額。';
    return foodQuoteProblem(currentQuote, currentMenu.menuVersion, at);
  }
  const quoteNotice = quote ? orderProblem(quote, now) : '';
  const catalog = useMemo(
    () => resource.data?.sections.flatMap((section) => section.items) ?? [],
    [resource.data],
  );
  const selected = useMemo(() => activeCartEntries(cart), [cart]);
  const cartCount = selected.reduce((sum, [, line]) => {
    const quantity = Number(line.quantity);
    return sum + (Number.isFinite(quantity) && quantity > 0 ? quantity : 0);
  }, 0);
  const focusItem = focusId ? catalog.find((item) => item.id === focusId) : undefined;
  const focusLine = customizeDraft ?? (focusId ? (cart[focusId] ?? emptyLine()) : emptyLine());
  const update = (id: string, patch: Partial<CartLine>) => {
    if (locked || !acceptingOrders) return;
    setCart((previous) => ({
      ...previous,
      [id]: { ...emptyLine(), ...previous[id], ...patch },
    }));
  };
  const updateCustomize = (patch: Partial<CartLine>) => {
    if (!focusId || locked || !acceptingOrders) return;
    if (customizeDraft) setCustomizeDraft({ ...customizeDraft, ...patch });
    else update(focusId, patch);
  };
  const openCustomize = (item: NuniFoodMenuItem) => {
    if (
      locked ||
      !acceptingOrders ||
      !item.available ||
      !item.allowedActions.includes('add-to-quote')
    )
      return;
    setError('');
    setLineErrors((previous) => {
      const next = { ...previous };
      delete next[item.id];
      return next;
    });
    const current = cart[item.id];
    setCustomizeDraft(
      current && current.inBasket !== false && Number(current.quantity) > 0 ? current : null,
    );
    setCart((previous) => {
      const current = previous[item.id];
      if (current && current.quantity !== '' && Number(current.quantity) > 0) return previous;
      return {
        ...previous,
        [item.id]: { ...emptyLine(), ...current, quantity: '1', inBasket: false },
      };
    });
    setFocusId(item.id);
    setStage('customize');
  };
  const saveCustomize = () => {
    if (!focusItem || locked || !acceptingOrders) return;
    const line = focusLine;
    const issue = validateLine(focusItem, line);
    if (issue) {
      setError('');
      setLineErrors((previous) => ({ ...previous, [focusItem.id]: issue.message }));
      return;
    }
    setLineErrors((previous) => {
      const next = { ...previous };
      delete next[focusItem.id];
      return next;
    });
    setError('');
    update(focusItem.id, { ...line, inBasket: true });
    setFocusId(null);
    setCustomizeDraft(null);
    setStage('menu');
  };
  const removeLine = (id: string) => {
    if (locked) return;
    setCart((previous) => {
      return {
        ...previous,
        [id]: { ...emptyLine(), ...previous[id], quantity: '0' },
      };
    });
    setLineErrors((previous) => {
      const next = { ...previous };
      delete next[id];
      return next;
    });
    if (focusId === id) {
      setFocusId(null);
      setCustomizeDraft(null);
      setStage('menu');
    }
  };
  const prepareQuote = () => {
    if (locked || preparingQuote.current || !acceptingOrders) return;
    setError('');
    const nextErrors: Record<string, string> = {};
    try {
      const requestedAt = Date.now();
      setNow(requestedAt);
      const requestedPickupAt = pickupTimeFromMinutes(minutes, requestedAt);
      if (!requestedPickupAt) {
        setError('預計取餐時間需為 1–1,440 分鐘後。');
        return;
      }
      if (selected.length === 0) {
        setError('請先選至少一道餐點。');
        return;
      }
      if (selected.length > 20) {
        setError('一次最多確認 20 道品項。');
        return;
      }
      const input: NuniFoodQuoteInput = {
        locationId,
        requestedPickupAt,
        idempotencyKey: key(),
        items: selected.map(([id, value]) => {
          const item = catalog.find((candidate) => candidate.id === id);
          const issue = validateLine(item, value);
          if (issue) {
            nextErrors[id] = issue.message;
            throw new Error(issue.kind);
          }
          return {
            menuItemId: id,
            quantity: Number(value.quantity),
            selectedOptionIds: value.selectedOptionIds,
            ...(value.note.trim() ? { customerNote: value.note.trim() } : {}),
          };
        }),
      };
      setLineErrors({});
      preparingQuote.current = true;
      setSubmittingPickupAt(requestedPickupAt);
      void mutation.send({ kind: 'quote', input }).finally(() => {
        preparingQuote.current = false;
      });
    } catch (failure) {
      setLineErrors(nextErrors);
      const first = Object.values(nextErrors)[0];
      setError(
        first
          ? ''
          : failure instanceof Error && failure.message === 'quantity'
            ? '請確認品項數量（每項 1–20 份）。'
            : '請確認品項數量（每項 1–20 份）、必選配料與預計取餐時間（1–1,440 分鐘後）。',
      );
    }
  };
  const renderBrowseItem = (item: NuniFoodMenuItem) => {
    const line = cart[item.id];
    const qty = line && line.quantity !== '' ? Number(line.quantity) : 0;
    const inCart = line?.inBasket !== false && qty > 0;
    const canAdd =
      acceptingOrders && item.available && item.allowedActions.includes('add-to-quote');
    return (
      <FoodCard key={item.id}>
        <FoodText title>{item.name}</FoodText>
        <FoodText>{money(item.basePrice)}</FoodText>
        {!item.available ? <StatusPill label="已售完" tone="neutral" icon={null} /> : null}
        {inCart ? (
          <>
            <FoodText status>{`已選 ${qty} 份 · ${describeOptions(item, line)}`}</FoodText>
            {line.note.trim() ? <FoodText subdued>{`備註：${line.note.trim()}`}</FoodText> : null}
          </>
        ) : null}
        {lineErrors[item.id] ? <FoodText alert>{lineErrors[item.id]}</FoodText> : null}
        {canAdd ? (
          <FoodButton
            disabled={locked}
            accessibilityLabel={inCart ? `調整${item.name}` : `選擇${item.name}`}
            onPress={() => openCustomize(item)}
          >
            {inCart ? `調整：${item.name}` : `選擇：${item.name}`}
          </FoodButton>
        ) : null}
      </FoodCard>
    );
  };
  const renderCustomize = () => {
    if (!focusItem) return null;
    const disabled =
      locked ||
      !acceptingOrders ||
      !focusItem.available ||
      !focusItem.allowedActions.includes('add-to-quote');
    return (
      <FoodCard>
        <FoodText title>{focusItem.name}</FoodText>
        {focusItem.description ? <FoodText subdued>{focusItem.description}</FoodText> : null}
        <FoodText>{money(focusItem.basePrice)}</FoodText>
        {focusItem.allergenTags.length ? (
          <SummaryRow label="過敏原" value={focusItem.allergenTags.join('、')} />
        ) : null}
        <FoodQuantityStepper
          label={`${focusItem.name}數量`}
          value={focusLine.quantity === '0' ? '1' : focusLine.quantity}
          disabled={disabled}
          onChange={(quantity) => updateCustomize({ quantity })}
        />
        {focusItem.optionGroups.map((group) => (
          <View key={group.id} style={{ gap: 8 }}>
            <FoodText>{`${group.name}（選 ${group.minimumSelections}–${group.maximumSelections} 項）`}</FoodText>
            {group.options.map((option) => (
              <FoodButton
                key={option.id}
                selected={focusLine.selectedOptionIds.includes(option.id)}
                disabled={
                  disabled ||
                  !option.available ||
                  (!focusLine.selectedOptionIds.includes(option.id) &&
                    group.maximumSelections !== 1 &&
                    group.options.filter((value) => focusLine.selectedOptionIds.includes(value.id))
                      .length >= group.maximumSelections)
                }
                onPress={() =>
                  updateCustomize({
                    selectedOptionIds: toggleOption(focusLine, group, option.id),
                  })
                }
              >{`${focusItem.name}：${option.name}（${money(option.priceDelta)}）`}</FoodButton>
            ))}
          </View>
        ))}
        {lineErrors[focusItem.id] ? <FoodText alert>{lineErrors[focusItem.id]}</FoodText> : null}
        <FoodField
          label={`${focusItem.name}備註`}
          value={focusLine.note}
          disabled={disabled}
          onChange={(note) => updateCustomize({ note })}
        />
        <FoodButton variant="primary" disabled={disabled} onPress={saveCustomize}>
          放入購物車
        </FoodButton>
        <FoodButton
          disabled={locked}
          onPress={() => {
            if (
              !customizeDraft &&
              (focusLine.quantity === '0' ||
                focusLine.quantity === '' ||
                Number(focusLine.quantity) === 0)
            )
              removeLine(focusItem.id);
            else {
              setFocusId(null);
              setStage('menu');
            }
            setCustomizeDraft(null);
            setLineErrors((previous) => {
              const next = { ...previous };
              delete next[focusItem.id];
              return next;
            });
            setError('');
          }}
        >
          返回菜單
        </FoodButton>
        {selected.some(([id]) => id === focusItem.id) ? (
          <FoodButton disabled={locked} onPress={() => removeLine(focusItem.id)}>
            {`從購物車移除：${focusItem.name}`}
          </FoodButton>
        ) : null}
      </FoodCard>
    );
  };
  const renderBasket = () => (
    <>
      {!selected.length ? (
        <StatePanel
          kind="empty"
          title="購物車是空的"
          primaryAction={{
            label: '選擇餐點',
            onPress: () => {
              setStage('menu');
              setError('');
            },
          }}
        />
      ) : null}
      {selected.map(([id, line]) => {
        const item = catalog.find((candidate) => candidate.id === id);
        if (!item)
          return (
            <FoodCard key={id}>
              <FoodText>這道餐點已不在目前菜單中</FoodText>
              <FoodText alert>{lineErrors[id] || '請移除後重新選餐。'}</FoodText>
              <FoodButton disabled={locked} onPress={() => removeLine(id)}>
                移除下架餐點
              </FoodButton>
            </FoodCard>
          );
        const disabled =
          locked ||
          !acceptingOrders ||
          !item.available ||
          !item.allowedActions.includes('add-to-quote');
        return (
          <FoodCard key={id}>
            <FoodText title>{item.name}</FoodText>
            <FoodText subdued>{describeOptions(item, line)}</FoodText>
            <FoodQuantityStepper
              label={`${item.name}數量`}
              value={line.quantity}
              min={0}
              disabled={disabled}
              onChange={(quantity) => update(id, { quantity })}
            />
            {item.optionGroups.map((group) => (
              <View key={group.id} style={{ gap: 8 }}>
                <FoodText>{`${group.name}（選 ${group.minimumSelections}–${group.maximumSelections} 項）`}</FoodText>
                {group.options.map((option) => (
                  <FoodButton
                    key={option.id}
                    selected={line.selectedOptionIds.includes(option.id)}
                    disabled={
                      disabled ||
                      !option.available ||
                      (!line.selectedOptionIds.includes(option.id) &&
                        group.maximumSelections !== 1 &&
                        group.options.filter((value) => line.selectedOptionIds.includes(value.id))
                          .length >= group.maximumSelections)
                    }
                    onPress={() =>
                      update(id, {
                        selectedOptionIds: toggleOption(line, group, option.id),
                      })
                    }
                  >{`${item.name}：${option.name}（${money(option.priceDelta)}）`}</FoodButton>
                ))}
              </View>
            ))}
            {lineErrors[id] ? <FoodText alert>{lineErrors[id]}</FoodText> : null}
            <FoodField
              label={`${item.name}備註`}
              value={line.note}
              disabled={disabled}
              onChange={(note) => update(id, { note })}
            />
            <FoodButton disabled={locked} onPress={() => removeLine(id)}>
              {`移除：${item.name}`}
            </FoodButton>
          </FoodCard>
        );
      })}
      {/* Keep quantity fields visible while a pending mutation locks the form. */}
      {locked && !selected.length
        ? catalog
            .filter((item) => cart[item.id])
            .map((item) => (
              <FoodQuantityStepper
                key={`locked-${item.id}`}
                label={`${item.name}數量`}
                value={cart[item.id]?.quantity ?? '0'}
                disabled
                onChange={() => undefined}
              />
            ))
        : null}
      <PickupTimePicker
        disabled={locked}
        value={minutes}
        now={now}
        location={resource.data!.location}
        pendingPickupAt={
          mutation.pending?.kind === 'quote'
            ? mutation.pending.input.requestedPickupAt
            : submittingPickupAt
        }
        onChange={(value) => {
          if (locked) return;
          setMinutes(value);
          setNow(Date.now());
          setError('');
        }}
      />
      <FoodButton
        variant="primary"
        disabled={locked || !acceptingOrders || !selected.length}
        onPress={prepareQuote}
      >
        確認餐點與金額
      </FoodButton>
      <FoodButton
        disabled={locked}
        onPress={() => {
          setStage('menu');
          setError('');
        }}
      >
        繼續選餐
      </FoodButton>
      {selected.length > 0 && !confirmClear ? (
        <FoodButton disabled={locked} onPress={() => setConfirmClear(true)}>
          清空購物車
        </FoodButton>
      ) : null}
      {selected.length > 0 && confirmClear ? (
        <StatePanel
          kind="pending"
          title="清空購物車"
          testID="food-clear-cart-confirm"
          rows={[{ label: '已選餐點', value: `${cartCount} 份` }]}
          primaryAction={{
            label: '確認清空',
            onPress: () => {
              if (locked) return;
              setCart({});
              setLineErrors({});
              setConfirmClear(false);
              setError('');
            },
          }}
          secondaryAction={{ label: '保留餐點', onPress: () => setConfirmClear(false) }}
        />
      ) : null}
    </>
  );
  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={page}>
      {onBack ? <FoodButton onPress={onBack}>返回門市列表</FoodButton> : null}
      <PageTitle title={quote ? '確認訂單' : stage === 'basket' ? '購物車' : '餐點選擇'} />
      {resource.data ? <FoodText>{resource.data.location.name}</FoodText> : null}
      <FoodReadState resource={resource} disabled={mutation.busy} />
      {!quote && stage === 'menu' && currentMenu && !acceptingOrders ? (
        <StatePanel
          kind="unavailable"
          title={currentMenu.location.state === 'closed' ? '門市休息中' : '門市暫停接單'}
          primaryAction={chooseOther ? { label: '選擇其他餐廳', onPress: chooseOther } : undefined}
        />
      ) : null}
      {mutation.error ? <FoodText alert>{mutation.error}</FoodText> : null}
      <FoodStorageRecovery mutation={mutation} />
      {mutation.pending ? (
        <>
          {mutation.pending.kind === 'quote' && stage !== 'basket' ? (
            <FoodText
              status
            >{`這次取餐時間 ${formatPickupTime(mutation.pending.input.requestedPickupAt)}（台灣時間）`}</FoodText>
          ) : null}
          <FoodButton
            variant="primary"
            disabled={
              mutation.busy ||
              mutation.storageBlocked ||
              !mutation.hydrated ||
              resource.loading ||
              !!resource.error
            }
            onPress={() => void mutation.send()}
          >
            重試確認這次送出
          </FoodButton>
        </>
      ) : null}
      {error ? <FoodText alert>{error}</FoodText> : null}
      {quote ? (
        <FoodCard>
          {currentMenu ? (
            <>
              <FoodText title>{currentMenu.location.name}</FoodText>
              <OrderLines lines={quote.lines} />
              <SummaryRow label="小計" value={money(quote.subtotal)} />
              {quote.fees.map((fee) => (
                <SummaryRow key={fee.code} label={fee.label} value={money(fee.amount)} />
              ))}
              <FoodText
                status
              >{`預計取餐 ${formatPickupTime(quote.requestedPickupAt)}（台灣時間）`}</FoodText>
              <SummaryRow label="付款方式" value="現場付款" />
              <SummaryRow
                label="報價有效至"
                value={foodTime(quote.expiresAt)}
                tone={quoteNotice ? 'danger' : 'default'}
              />
              <FoodTotal amount={money(quote.total)} />
            </>
          ) : null}
          {quoteNotice ? <FoodText alert>{quoteNotice}</FoodText> : null}
          <FoodButton
            variant="primary"
            disabled={mutation.locked || !!quoteNotice}
            onPress={() => {
              const pressedAt = Date.now();
              if (mutation.locked || orderProblem(quote, pressedAt)) {
                setNow(pressedAt);
                return;
              }
              void mutation.send({
                kind: 'order',
                input: { quoteId: quote.id, idempotencyKey: key() },
              });
            }}
          >
            確認下單
          </FoodButton>
          <FoodButton
            disabled={mutation.locked}
            onPress={() => {
              setQuote(null);
              setNow(Date.now());
              setStage('basket');
            }}
          >
            返回修改
          </FoodButton>
        </FoodCard>
      ) : resource.data ? (
        <>
          {stage !== 'customize' ? (
            <FoodButton
              variant={stage === 'basket' ? 'secondary' : 'primary'}
              disabled={locked || !selected.length}
              accessibilityLabel={
                selected.length ? `查看購物車，已選 ${cartCount} 份` : '購物車還是空的'
              }
              onPress={() => {
                setStage('basket');
                setError('');
              }}
            >
              {selected.length ? `查看購物車（${cartCount} 份）` : '購物車（尚無餐點）'}
            </FoodButton>
          ) : null}
          {stage === 'menu' && acceptingOrders && (
            <FoodQuickAdd
              items={catalog}
              selected={selected}
              disabled={locked}
              onAdd={(lines) => {
                if (locked || !acceptingOrders) return;
                setCart((previous) => ({
                  ...previous,
                  ...Object.fromEntries(
                    lines.map(({ itemId, quantity }) => [
                      itemId,
                      {
                        ...emptyLine(),
                        ...previous[itemId],
                        quantity: String(quantity),
                        inBasket: true,
                      },
                    ]),
                  ),
                }));
                setError('');
                setLineErrors({});
              }}
            />
          )}
          {locked && stage === 'menu'
            ? selected.map(([id, line]) => {
                const item = catalog.find((candidate) => candidate.id === id);
                if (!item) return null;
                return (
                  <FoodQuantityStepper
                    key={`locked-menu-${id}`}
                    label={`${item.name}數量`}
                    value={line.quantity}
                    disabled
                    onChange={() => undefined}
                  />
                );
              })
            : null}
          {stage === 'customize'
            ? renderCustomize()
            : stage === 'basket'
              ? renderBasket()
              : resource.data.sections.map((section) => (
                  <View key={section.id} style={{ gap: 14 }}>
                    <FoodText title>{section.name}</FoodText>
                    {section.items.map(renderBrowseItem)}
                  </View>
                ))}
        </>
      ) : null}
    </ScrollView>
  );
}

function FoodOrder({
  context,
  tenantId,
  orderId,
  onBack,
  onOpenTicket,
}: {
  context: string;
  tenantId: string;
  orderId: string;
  onBack?(): void;
  /** Stack mode: the token lives on its own 取餐憑證 page. */
  onOpenTicket?(): void;
}) {
  const client = useFoodClient(context);
  const loader = useCallback(() => client.getOrder(tenantId, orderId), [client, tenantId, orderId]);
  const resource = useFoodLoad(loader, {
    pollMs: FOOD_POLL_MS,
    shouldPoll: (data) => !data || isFoodOrderInProgress(data.state),
  });
  const [reason, setReason] = useNuniDraftState<NuniFoodCancelInput['reason']>(
    `food:${tenantId}:${orderId}:cancel-reason`,
    'changed-mind',
  );
  const [detail, setDetail] = useNuniDraftState(`food:${tenantId}:${orderId}:cancel-detail`, '');
  const [showOrderNumber, setShowOrderNumber] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [notice, setNotice] = useState('');
  const [now, setNow] = useState(Date.now());
  const mutation = useFoodMutation<NuniFoodCancelInput>(
    `food:${tenantId}:${orderId}:cancel`,
    (intent) => client.cancelOrder(tenantId, orderId, intent),
    () => {
      setConfirm(false);
      setNotice('已送出取消，正在更新訂單狀態。');
      void resource.load();
    },
  );
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const [lastOrder, setLastOrder] = useState<NuniFoodCustomerOrderDetail | null>(null);
  useEffect(() => {
    if (resource.errorKind === 'unavailable') {
      setLastOrder(null);
      setShowOrderNumber(false);
    } else if (resource.data) setLastOrder(resource.data);
  }, [resource.data, resource.errorKind]);
  const order = resource.errorKind === 'unavailable' ? null : (resource.data ?? lastOrder);
  const current = !!resource.data && !resource.error && !resource.loading;
  const token =
    current && order?.state === 'ready' && canShowPickupCredential(order, now)
      ? order.pickup.credential
      : null;
  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={page}>
      {onBack ? <FoodButton onPress={onBack}>返回訂單紀錄</FoodButton> : null}
      <PageTitle title="訂單進度" />
      {resource.loading ? <FoodText status>正在更新訂單…</FoodText> : null}
      {resource.error ? (
        <FoodText
          alert
        >{`${resource.error} 這次沒能更新狀態。${order ? '畫面保留上次讀到的資料。' : ''}請再試一次。`}</FoodText>
      ) : null}
      <FoodButton disabled={resource.loading} onPress={() => void resource.load()}>
        更新狀態
      </FoodButton>
      {notice ? <FoodText>{notice}</FoodText> : null}
      {mutation.error ? <FoodText alert>{mutation.error}</FoodText> : null}
      <FoodStorageRecovery mutation={mutation} />
      {mutation.pending ? (
        <FoodButton
          disabled={
            mutation.busy ||
            mutation.storageBlocked ||
            !mutation.hydrated ||
            resource.loading ||
            !!resource.error
          }
          onPress={() => void mutation.send()}
        >
          重試確認取消
        </FoodButton>
      ) : null}
      {order ? (
        <>
          <SummaryCard
            variant="soft"
            title={order.locationName}
            titleAccessory={
              <StatusPill
                label={orderState[order.state] ?? '待確認'}
                tone={customerOrderPill(order).tone}
              />
            }
          >
            <FoodText>{`預計 ${clock(order.requestedPickupAt)} 取餐`}</FoodText>
          </SummaryCard>
          <FoodText>{`現在該做什麼：${
            !current
              ? '請先更新訂單，再確認付款或取餐'
              : foodCustomerNextStep({
                  ...order,
                  payment: order.paymentSession,
                  now,
                })
          }`}</FoodText>
          <FoodText>{`最後更新時間 ${foodTime(order.updatedAt)}（訂單資料時間）`}</FoodText>
          <FoodButton
            expanded={showOrderNumber}
            onPress={() => setShowOrderNumber((visible) => !visible)}
          >
            {showOrderNumber ? '收起訂單編號' : '訂單編號'}
          </FoodButton>
          {showOrderNumber ? <FoodText>{`訂單 ${order.id}`}</FoodText> : null}
          <FoodText>{`取餐號碼 ${order.pickup.displayCode}`}</FoodText>
          <FoodText>{`預計取餐 ${foodTime(order.requestedPickupAt)}`}</FoodText>
          <OrderProgressSteps steps={customerOrderSteps(order)} />
          <OrderLines lines={order.lines} />
          <FoodTotal amount={money(order.total)} />
          {order.refund ? (
            <FoodText>
              {order.refund.state === 'completed' ? '退款已完成。' : '退款仍在處理，尚未完成。'}
            </FoodText>
          ) : null}
          {token && onOpenTicket ? (
            <ActionButton label="查看取餐憑證" onPress={onOpenTicket} />
          ) : token ? (
            <FoodCard>
              <FoodText title>出示給店家取餐</FoodText>
              <PickupQr token={token.token} />
              <SummaryRow label="有效期限" value={foodTime(token.expiresAt)} />
            </FoodCard>
          ) : order.state === 'ready' ? (
            <StatePanel
              kind="error"
              title="取餐憑證已到期"
              primaryAction={{ label: '更新憑證', onPress: () => void resource.load() }}
            />
          ) : null}
          {current && order.allowedActions.includes('cancel') ? (
            <FoodCard>
              <FoodText title>取消訂單</FoodText>
              {(
                [
                  ['changed-mind', '不需要了'],
                  ['ordered-by-mistake', '餐點點錯'],
                  ['pickup-time-no-longer-works', '無法準時取餐'],
                  ['other', '其他原因'],
                ] as const
              ).map(([value, label]) => (
                <FoodButton
                  key={value}
                  selected={reason === value}
                  disabled={mutation.locked || confirm}
                  onPress={() => setReason(value)}
                >
                  {label}
                </FoodButton>
              ))}
              {reason === 'other' ? (
                <FoodField
                  label="取消原因說明"
                  disabled={mutation.locked || confirm}
                  value={detail}
                  onChange={setDetail}
                  max={500}
                />
              ) : null}
              {!confirm ? (
                <FoodButton
                  disabled={mutation.locked || (reason === 'other' && detail.trim().length < 3)}
                  onPress={() => setConfirm(true)}
                >
                  檢查取消訂單
                </FoodButton>
              ) : (
                <>
                  <FoodButton
                    disabled={mutation.locked}
                    onPress={() =>
                      void mutation.send({
                        reason,
                        ...(reason === 'other' ? { reasonDetail: detail.trim() } : {}),
                        idempotencyKey: key(),
                      })
                    }
                  >
                    確認取消這張訂單
                  </FoodButton>
                  <FoodButton disabled={mutation.locked} onPress={() => setConfirm(false)}>
                    保留訂單
                  </FoodButton>
                </>
              )}
            </FoodCard>
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
}

/* ───────────────────────── g09 redesign helpers and stack screens ───────────────────────── */

const clock = (value: string) =>
  new Date(value).toLocaleTimeString('zh-TW', {
    timeZone: 'Asia/Taipei',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

/** 「合計」 row: label left, amount 22/30 bold. One text node so it reads 「合計 180 元」. */
function FoodTotal({ amount }: { amount: string }) {
  useThemeVersion();
  return (
    <Text accessibilityRole="text" style={[kitType.label, { color: theme.colors.text }]}>
      {'合計 '}
      <Text style={[kitType.heading, { color: theme.colors.text }]}>{amount}</Text>
    </Text>
  );
}

/** QR from the one-time token, with the text token as fallback (SV045). */
function PickupQr({ token }: { token: string }) {
  const [qrFailed, setQrFailed] = useState(false);
  return (
    <View style={{ alignItems: 'center', gap: 8, alignSelf: 'stretch' }}>
      {!qrFailed ? (
        <View
          accessibilityLabel="取餐 QR 碼"
          accessibilityHint="這組憑證只能使用一次；請勿轉傳給他人。"
          // The QR quiet zone must stay white in dark mode for scanners.
          style={{ padding: 16, backgroundColor: '#ffffff', borderRadius: 16 }}
        >
          <QRCode
            value={token}
            size={200}
            color="#111111"
            backgroundColor="#ffffff"
            onError={() => setQrFailed(true)}
          />
        </View>
      ) : null}
      <Text
        selectable
        accessibilityLabel="一次性取餐憑證"
        accessibilityHint="這組憑證只能使用一次；請勿轉傳給他人。"
        style={[kitType.small, { color: theme.colors.text }]}
      >
        {token}
      </Text>
    </View>
  );
}

type OrderPill = { label: string; tone: StatusPillTone };
export function customerOrderPill(order: Pick<NuniFoodCustomerOrderDetail, 'state'>): OrderPill {
  switch (order.state) {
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

/** 已接單 → 餐點準備中 → 可取餐. Times only when the order data has them. */
export function customerOrderSteps(
  order: Pick<NuniFoodCustomerOrderDetail, 'state' | 'pickup'>,
): OrderStep[] {
  const rank: Record<string, number> = { accepted: 1, preparing: 2, ready: 3, fulfilled: 4 };
  const at = rank[order.state] ?? 0;
  const state = (step: number): OrderStep['state'] =>
    at > step ? 'done' : at === step ? 'current' : 'pending';
  return [
    { label: '已接單', icon: 'checkmark-circle-outline', state: at >= 1 ? 'done' : 'pending' },
    { label: '餐點準備中', icon: 'time-outline', state: at >= 3 ? 'done' : state(2) },
    {
      label: '可取餐',
      icon: 'bag-handle-outline',
      state: at >= 4 ? 'done' : state(3),
      time: order.pickup.readyAt ? clock(order.pickup.readyAt) : undefined,
    },
  ];
}

type StackNavigation = {
  navigate?: (route: string, params?: Record<string, unknown>) => void;
  goBack?: () => void;
  canGoBack?: () => boolean;
};

function useFoodSessionContext(): string | null {
  const auth = useNuniSession();
  if (auth.loading || auth.pendingLogout || auth.error || !auth.session) return null;
  return auth.session.context;
}

function SignedOutFood({ navigation }: { navigation?: StackNavigation }) {
  return (
    <ScrollView contentContainerStyle={page}>
      <StatePanel
        kind="unavailable"
        title="登入後查看訂餐"
        primaryAction={{
          label: '登入',
          onPress: () => {
            safeNavigate(navigation as never, 'NuniWorkspace', { tab: 'food' });
          },
        }}
      />
    </ScrollView>
  );
}

const locationWindow = (location: {
  earliestPickupAt?: string;
  latestPickupAt?: string;
}) =>
  location.earliestPickupAt && location.latestPickupAt
    ? `${clock(location.earliestPickupAt)}–${clock(location.latestPickupAt)}`
    : undefined;

function locationStatus(location: {
  state: 'open' | 'paused' | 'closed';
  merchantMode: string;
}): OrderPill {
  if (location.merchantMode !== 'full') return { label: '僅供瀏覽', tone: 'neutral' };
  if (location.state === 'paused') return { label: '暫停接單', tone: 'warning' };
  if (location.state === 'closed') return { label: '休息中', tone: 'neutral' };
  return { label: '可取餐', tone: 'success' };
}

/**
 * nuni food platform locations inside 附近餐廳 (M29). Rendered only when online
 * ordering is on; a signed-out or unavailable session renders nothing here.
 */
export function NuniFoodLocationCards({
  navigation,
  keyword,
  segment,
}: {
  navigation?: StackNavigation;
  keyword: string;
  segment: 'all' | 'open';
}) {
  const context = useFoodSessionContext();
  if (!context) return null;
  return (
    <NuniLocationCardsLoaded
      key={context}
      context={context}
      navigation={navigation}
      keyword={keyword}
      segment={segment}
    />
  );
}

function NuniLocationCardsLoaded({
  context,
  navigation,
  keyword,
  segment,
}: {
  context: string;
  navigation?: StackNavigation;
  keyword: string;
  segment: 'all' | 'open';
}) {
  const client = useFoodClient(context);
  const loader = useCallback(async () => {
    const realms = (await client.listRealms()).filter((realm) => realm.services.includes('food'));
    const pages = await Promise.all(
      realms.map(async (realm) => ({
        realm,
        page: await client.listLocations(realm.tenantId, { limit: 20 }),
      })),
    );
    return pages.flatMap(({ realm, page }) =>
      page.locations.map((location) => ({ tenantId: realm.tenantId, location })),
    );
  }, [client]);
  const resource = useFoodLoad(loader);
  if (resource.loading && !resource.data) return null;
  if (resource.error && !resource.data)
    return (
      <StatePanel
        kind="error"
        title="餐廳資料暫時無法讀取"
        message={resource.error}
        primaryAction={{ label: '重新整理', onPress: () => void resource.load() }}
      />
    );
  const rows = (resource.data ?? []).filter(({ location }) => {
    if (segment === 'open' && !(location.state === 'open' && location.merchantMode === 'full'))
      return false;
    if (!keyword) return true;
    return `${location.name} ${location.zoneLabel}`
      .normalize('NFKC')
      .toLocaleLowerCase('zh-TW')
      .includes(keyword);
  });
  return (
    <>
      {rows.map(({ tenantId, location }) => {
        const window = location.state === 'open' && location.merchantMode === 'full'
          ? locationWindow(location)
          : undefined;
        return (
          <RestaurantCard
            key={`${tenantId}:${location.id}`}
            testID={`nuni-location-${location.id}`}
            name={location.name}
            place={location.zoneLabel || undefined}
            window={window}
            status={window ? undefined : locationStatus(location)}
            onPress={() =>
              safeNavigate(navigation as never, 'FoodMenu', { tenantId, locationId: location.id })
            }
          />
        );
      })}
    </>
  );
}

type RouteProps<P> = { navigation?: StackNavigation; route?: { params?: P } };

/** M30 餐點選擇 → M31 確認訂單 as a pushed page (back chevron from the top bar). */
export function NuniFoodMenuScreen({
  navigation,
  route,
}: RouteProps<{ tenantId?: string; locationId?: string }>) {
  const context = useFoodSessionContext();
  const tenantId = route?.params?.tenantId;
  const locationId = route?.params?.locationId;
  if (!context) return <SignedOutFood navigation={navigation} />;
  if (!tenantId || !locationId)
    return (
      <ScrollView contentContainerStyle={page}>
        <StatePanel kind="error" title="找不到這間餐廳" />
      </ScrollView>
    );
  return (
    <FoodMenu
      key={`${context}:${tenantId}:${locationId}`}
      context={context}
      tenantId={tenantId}
      locationId={locationId}
      onChooseOther={navigation?.goBack ? () => navigation.goBack?.() : undefined}
      onOrder={(orderId) => safeNavigate(navigation as never, 'FoodOrder', { tenantId, orderId })}
    />
  );
}

/** M32 訂單進度 as a pushed page. */
export function NuniFoodOrderScreen({
  navigation,
  route,
}: RouteProps<{ tenantId?: string; orderId?: string }>) {
  const context = useFoodSessionContext();
  const tenantId = route?.params?.tenantId;
  const orderId = route?.params?.orderId;
  if (!context) return <SignedOutFood navigation={navigation} />;
  if (!tenantId || !orderId)
    return (
      <ScrollView contentContainerStyle={page}>
        <StatePanel kind="error" title="找不到指定訂單" />
      </ScrollView>
    );
  return (
    <FoodOrder
      key={`${context}:${tenantId}:${orderId}`}
      context={context}
      tenantId={tenantId}
      orderId={orderId}
      onOpenTicket={() =>
        safeNavigate(navigation as never, 'FoodPickupTicket', { tenantId, orderId })
      }
    />
  );
}

/** M33 取餐憑證: the one-time token is hidden until the student shows it. */
export function NuniFoodPickupTicketScreen({
  navigation,
  route,
}: RouteProps<{ tenantId?: string; orderId?: string }>) {
  const context = useFoodSessionContext();
  const tenantId = route?.params?.tenantId;
  const orderId = route?.params?.orderId;
  if (!context) return <SignedOutFood navigation={navigation} />;
  if (!tenantId || !orderId)
    return (
      <ScrollView contentContainerStyle={page}>
        <StatePanel kind="error" title="找不到指定訂單" />
      </ScrollView>
    );
  return (
    <PickupTicket
      key={`${context}:${tenantId}:${orderId}`}
      context={context}
      tenantId={tenantId}
      orderId={orderId}
      navigation={navigation}
    />
  );
}

function PickupTicket({
  context,
  tenantId,
  orderId,
  navigation,
}: {
  context: string;
  tenantId: string;
  orderId: string;
  navigation?: StackNavigation;
}) {
  const client = useFoodClient(context);
  const loader = useCallback(() => client.getOrder(tenantId, orderId), [client, tenantId, orderId]);
  const resource = useFoodLoad(loader, {
    pollMs: FOOD_POLL_MS,
    shouldPoll: (data) => !data || isFoodOrderInProgress(data.state),
  });
  const [shown, setShown] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const order = resource.data;
  const current = !!order && !resource.error && !resource.loading;
  const back = () => (navigation?.goBack ? navigation.goBack() : undefined);
  const footer = (
    <View style={{ gap: 12 }}>
      <ActionButton label="返回訂單" onPress={back} />
      <ActionButton
        variant="secondary"
        label="回到今天"
        onPress={() => {
            safeNavigate(navigation as never, 'Today');
          }}
      />
    </View>
  );
  if (!order)
    return (
      <ScrollView contentContainerStyle={page}>
        <PageTitle title="取餐憑證" />
        {resource.error ? (
          <StatePanel
            kind="error"
            title="訂單讀取失敗"
            message={resource.error}
            primaryAction={{ label: '重新讀取訂單', onPress: () => void resource.load() }}
          />
        ) : (
          <StatePanel kind="loading" title="正在讀取取餐憑證…" />
        )}
        {footer}
      </ScrollView>
    );
  const pill = customerOrderPill(order);
  const lineRows = order.lines.map((line, index) => ({
    label: `${line.nameSnapshot} · ${line.quantity} 份`,
    value: money(line.lineTotal),
    testID: `ticket-line-${index}`,
  }));
  const token =
    current && order.state === 'ready' && canShowPickupCredential(order, now)
      ? order.pickup.credential
      : null;
  if (order.state === 'fulfilled')
    return (
      <ScrollView contentContainerStyle={page}>
        <PageTitle title="取餐憑證" />
        <StatePanel
          kind="done"
          title="已取餐"
          rows={[
            ...(order.pickup.fulfilledAt
              ? [{ label: '核銷時間', value: foodTime(order.pickup.fulfilledAt) }]
              : []),
            { label: '訂單狀態', value: '已交付' },
          ]}
          primaryAction={{ label: '返回訂單紀錄', onPress: back }}
        />
      </ScrollView>
    );
  const ready = order.state === 'ready';
  const ticketPill: OrderPill = ready
    ? { label: '待取餐', tone: 'success' }
    : isFoodOrderInProgress(order.state)
      ? { label: '製作中', tone: 'brand' }
      : pill;
  return (
    <ScrollView contentContainerStyle={page}>
      <PageTitle title="取餐憑證" />
      {resource.error ? (
        <Text accessibilityRole="alert" style={[kitType.small, { color: theme.colors.danger }]}>
          {resource.error}
        </Text>
      ) : null}
      <PickupTicketCard
        testID="pickup-ticket"
        status={ticketPill}
        store={order.locationName}
        code={order.pickup.displayCode}
        time={
          ready && order.pickup.readyAt
            ? `${clock(order.pickup.readyAt)} 可取餐`
            : `預計 ${clock(order.requestedPickupAt)} 取餐`
        }
        rows={[...lineRows, { label: '現場付款', value: money(order.total) }]}
        orderLine={`訂單 ${order.id}`}
      >
        {ready && shown && token ? (
          <>
            <PickupQr token={token.token} />
            <SummaryRow label="有效期限" value={foodTime(token.expiresAt)} />
          </>
        ) : null}
      </PickupTicketCard>
      {ready && token ? (
        shown ? (
          <>
            <ActionButton variant="secondary" label="收起憑證" onPress={() => setShown(false)} />
            <ActionButton
              variant="ghost"
              label="重新取得憑證"
              disabled={resource.loading}
              onPress={() => void resource.load()}
            />
          </>
        ) : (
          <ActionButton label="出示取餐憑證" onPress={() => setShown(true)} />
        )
      ) : ready ? (
        <StatePanel
          kind="error"
          title="取餐憑證已到期"
          primaryAction={{ label: '更新憑證', onPress: () => void resource.load() }}
        />
      ) : isFoodOrderInProgress(order.state) ? (
        <StatePanel
          kind="pending"
          title="餐點製作中"
          rows={[
            { label: '門市', value: order.locationName },
            { label: '預計取餐', value: clock(order.requestedPickupAt) },
            { label: '訂單狀態', value: pill.label },
          ]}
          primaryAction={{ label: '更新訂單', onPress: () => void resource.load() }}
        />
      ) : null}
      {footer}
    </ScrollView>
  );
}
