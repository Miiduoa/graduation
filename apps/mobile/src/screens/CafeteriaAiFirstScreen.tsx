import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Keyboard, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getThemeVersion, subscribeToTheme, theme } from '../ui/theme';
import { Screen } from '../ui/components';
import {
  ActionButton,
  EntryRow,
  FieldInput,
  PageTitle,
  SectionHeading,
  SegmentedTabs,
  StatePanel,
  SummaryCard,
  SummaryRow,
  kitType,
} from '../ui/kit';
import { RestaurantCard } from '../ui/food/FoodKit';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import {
  loadDiningCatalog,
  loadPublicDiningCatalog,
  watchDiningReceipt,
  loadDiningIntent,
  prepareDiningIntent,
  submitDiningIntent,
  diningTotal,
  DiningError,
  ORDER_NOT_SENT_TEXT,
  ORDER_CHECKING_TEXT,
  type DiningScope,
  type DiningCatalog,
  type DiningIntent,
  type DiningMenu,
  type DiningReceipt,
  type DiningVenue,
} from '../features/dining';
import { NETWORK_RETRY_TEXT, loadServiceFailureCopy } from '../utils/loadFailureCopy';
import {
  describePickupNumber,
  formatShortOrderCode,
} from '@campus/shared/src/ordering/pickupNumber';
import { cafeteriaReviewBadge } from '@campus/shared/src/cafeteriaCatalog';
import { diningOpenState, sortDiningForLunch } from '@campus/shared/src/diningSort';
import { MY_ORDER_STATUS_LABELS as statuses } from './MyOrdersScreen';
import { safeNavigate } from '../utils/safeNavigate';
import { isMobileOnlineOrderingEnabled } from '../utils/onlineOrdering';
import { OpenOrderCard } from '../components/OpenOrderCard';
import { NuniFoodLocationCards } from './nuni/NuniFood';

type Navigation = {
  goBack?: () => void;
  navigate?: (route: string, params?: Record<string, unknown>) => void;
  addListener?: (
    event: 'beforeRemove',
    handler: (e: { preventDefault: () => void }) => void,
  ) => (() => void) | undefined;
};
type Props = {
  navigation?: Navigation;
  route?: { params?: { cafeteriaId?: string } };
};
type Segment = 'all' | 'open' | 'budget';
/** 100 元內: only dishes with a known price of NT$100 or less (unknown prices are excluded). */
const withinBudget = (menu: DiningMenu) => menu.price !== null && menu.price <= 100;

/**
 * M29 附近餐廳 → M30 餐點選擇 → SV999 確認餐點 for the school cafeteria catalog
 * (one item, pay at the store, queue number from the store). The nuni food
 * platform locations join the same list when online ordering is on.
 */
export default function CafeteriaAiFirstScreen({ navigation, route }: Props) {
  useSyncExternalStore(subscribeToTheme, getThemeVersion, getThemeVersion);
  const { user } = useAuth();
  const { school } = useSchool();
  const scope = { userId: user?.uid ?? '', schoolId: school.id };
  const scopeKey = JSON.stringify(scope);
  const activeScope = useRef(scopeKey);
  activeScope.current = scopeKey;
  return (
    <DiningContent
      key={scopeKey}
      scope={scope}
      scopeKey={scopeKey}
      activeScope={activeScope}
      navigation={navigation}
      initialVenueId={route?.params?.cafeteriaId ?? null}
    />
  );
}

const normalize = (value: string) => value.normalize('NFKC').toLocaleLowerCase('zh-TW');
const price = (value: number) => `NT$${value.toLocaleString('zh-TW')}`;

function DiningContent({
  scope,
  scopeKey,
  activeScope,
  navigation,
  initialVenueId,
}: {
  scope: DiningScope;
  scopeKey: string;
  activeScope: React.MutableRefObject<string>;
  navigation?: Navigation;
  initialVenueId: string | null;
}) {
  const styles = createStyles();
  const [catalog, setCatalog] = useState<DiningCatalog | null>(null);
  const [keyword, setKeyword] = useState('');
  const [segment, setSegment] = useState<Segment>('all');
  const [venueId, setVenueId] = useState<string | null>(initialVenueId);
  const [focusMenuId, setFocusMenuId] = useState<string | null>(null);
  const [selected, setSelected] = useState<DiningMenu | null>(null);
  const [pending, setPending] = useState<DiningIntent | null>(null);
  const [receipt, setReceipt] = useState<DiningReceipt | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(true);
  const lock = useRef(false);
  const generation = useRef(0);
  const scroll = useRef<ScrollView>(null);
  const isCurrent = () => mounted.current && activeScope.current === scopeKey;
  const load = async () => {
    if (!isCurrent() || lock.current) return;
    const request = ++generation.current;
    setLoading(true);
    setError('');
    setCatalog(null);
    try {
      const [next, saved] = await Promise.all([
        scope.userId
          ? loadDiningCatalog(scope, isCurrent)
          : loadPublicDiningCatalog(scope.schoolId),
        scope.userId ? loadDiningIntent(scope, isCurrent) : Promise.resolve(null),
      ]);
      if (isCurrent() && request === generation.current) {
        setCatalog(next);
        setPending(saved);
      }
    } catch (reason) {
      if (isCurrent() && request === generation.current)
        setError(reason instanceof DiningError ? reason.message : loadServiceFailureCopy(reason));
    } finally {
      if (isCurrent() && request === generation.current) setLoading(false);
    }
  };
  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
      generation.current += 1;
    };
    // This content remounts for every account and school change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The top-bar back chevron steps back inside this flow (確認餐點 → 餐點選擇 → 附近餐廳).
  const step = useRef({ venueId, selected: Boolean(selected), busy, initialVenueId });
  step.current = { venueId, selected: Boolean(selected), busy, initialVenueId };
  useEffect(() => {
    const unsubscribe = navigation?.addListener?.('beforeRemove', (event) => {
      const current = step.current;
      if (current.selected) {
        event.preventDefault();
        if (!current.busy) setSelected(null);
        return;
      }
      if (current.venueId && current.venueId !== current.initialVenueId) {
        event.preventDefault();
        setVenueId(null);
        setFocusMenuId(null);
      }
    });
    return () => unsubscribe?.();
  }, [navigation]);
  useEffect(() => {
    scroll.current?.scrollTo?.({ y: 0, animated: false });
  }, [venueId, selected]);

  const submit = async () => {
    if (!isCurrent() || lock.current || (!pending && !selected)) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const intent = pending ?? (await prepareDiningIntent(scope, selected!, isCurrent));
      if (!isCurrent()) return;
      setPending(intent);
      setSelected(null);
      const next = await submitDiningIntent(intent, isCurrent);
      if (isCurrent()) {
        setReceipt(next);
        setPending(null);
      }
    } catch (reason) {
      if (isCurrent()) {
        setError(reason instanceof DiningError ? reason.message : ORDER_NOT_SENT_TEXT);
        if (reason instanceof DiningError && reason.kind === 'not-sent') {
          setPending(null);
          setSelected(null);
          setCatalog(null);
        }
      }
    } finally {
      if (isCurrent()) {
        lock.current = false;
        setBusy(false);
      }
    }
  };

  const menusByVenue = useMemo(() => {
    const map = new Map<string, DiningMenu[]>();
    for (const menu of catalog?.menus ?? []) {
      const items = map.get(menu.cafeteriaId) ?? [];
      items.push(menu);
      map.set(menu.cafeteriaId, items);
    }
    return map;
  }, [catalog]);
  const needle = normalize(keyword.trim());
  const restaurants = useMemo(
    () =>
      sortDiningForLunch(catalog?.venues ?? []).filter((venue) => {
        const menus = menusByVenue.get(venue.id) ?? [];
        if (segment === 'open' && !menus.length) return false;
        if (segment === 'budget' && !menus.some(withinBudget)) return false;
        if (!needle) return true;
        return (
          normalize(`${venue.name} ${venue.location}`).includes(needle) ||
          menus.some((menu) => normalize(`${menu.name} ${menu.description}`).includes(needle))
        );
      }),
    [catalog, menusByVenue, needle, segment],
  );
  const clearFilters = () => {
    Keyboard.dismiss();
    setKeyword('');
    setSegment('all');
  };

  // 訂單還沒結束前一直盯著：店家給號碼就換成真的號碼，店家取消就拿掉號碼
  const receiptId = receipt?.id ?? null;
  const receiptOpen = Boolean(
    receipt && receipt.status !== 'completed' && receipt.status !== 'cancelled',
  );
  useEffect(() => {
    if (!receiptId || !receiptOpen || !scope.userId) return;
    const stop = watchDiningReceipt({ ...scope, orderId: receiptId }, (patch) => {
      if (!isCurrent()) return;
      setReceipt((current) =>
        current && current.id === receiptId
          ? {
              ...current,
              queueNumber: patch.queueNumber,
              status: patch.status ?? current.status,
              cancelledBy: patch.cancelledBy ?? current.cancelledBy ?? null,
              cancelReason: patch.cancelReason ?? current.cancelReason ?? null,
            }
          : current,
      );
    });
    return () => stop?.();
    // scope is fixed for this mounted content (remounts on account/school change)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [receiptId, receiptOpen]);

  const venue = venueId ? (catalog?.venues.find((item) => item.id === venueId) ?? null) : null;
  const venueMenus = venueId
    ? (menusByVenue.get(venueId) ?? []).filter((menu) => segment !== 'budget' || withinBudget(menu))
    : [];
  const canOrder = (menu: DiningMenu) =>
    Boolean(scope.userId) && menu.orderable && menu.price !== null;
  const focusMenu =
    venueMenus.find((menu) => menu.id === focusMenuId) ??
    venueMenus.find(canOrder) ??
    venueMenus[0] ??
    null;
  const venueName = (menu: DiningMenu) =>
    catalog?.venues.find((item) => item.id === menu.cafeteriaId)?.name ?? '未提供餐廳資料';
  const pickup = receipt ? describePickupNumber(receipt) : null;
  const quote = selected?.price != null ? diningTotal(selected.price) : null;
  const ordersEntry =
    scope.userId && navigation?.navigate ? (
      <EntryRow
        icon="receipt-outline"
        name="我的訂單"
        onPress={() => navigation.navigate?.('StudentOrders')}
      />
    ) : null;

  const receiptCard = receipt ? (
    <SummaryCard
      testID="dining-receipt"
      variant="soft"
      title={statuses[receipt.status] ?? '訂單紀錄'}
      rows={[
        { label: '餐點', value: receipt.label },
        { label: '到店應付', value: price(receipt.total) },
      ]}
    >
      {pickup?.state === 'assigned' ? (
        <Text accessibilityLabel={pickup.text} style={[kitType.heading, styles.text]}>
          {pickup.text}
        </Text>
      ) : pickup?.state === 'cancelled' ? (
        <Text accessibilityRole="alert" style={[kitType.label, styles.danger]}>
          {pickup.text}
        </Text>
      ) : pickup ? (
        <View style={styles.gap4}>
          <Text style={[kitType.label, styles.text]}>{pickup.text}</Text>
          {pickup.detail ? (
            <Text selectable style={[kitType.small, styles.text]}>
              {pickup.detail}
            </Text>
          ) : null}
          <Text style={[kitType.small, styles.secondary]}>狀態：{pickup.label}</Text>
        </View>
      ) : null}
      <Text selectable style={[kitType.small, styles.secondary]}>
        {formatShortOrderCode(receipt.id)}
      </Text>
      {navigation?.navigate ? (
        <ActionButton
          variant="secondary"
          label="查看我的訂單"
          onPress={() => {
            safeNavigate(navigation, 'StudentOrders');
          }}
        />
      ) : null}
    </SummaryCard>
  ) : null;

  const pendingCard = pending ? (
    <SummaryCard
      testID="dining-pending"
      title={busy ? '訂單送出中' : error === ORDER_CHECKING_TEXT ? '還在確認訂單' : '訂單沒送出去'}
      rows={[
        { label: '餐點', value: pending.label },
        { label: '到店應付', value: price(pending.expectedTotal) },
      ]}
    >
      {busy ? null : (
        <Text accessibilityRole="alert" style={[kitType.label, styles.danger]}>
          {error || ORDER_NOT_SENT_TEXT}
        </Text>
      )}
      {!busy && error === ORDER_CHECKING_TEXT ? (
        navigation?.navigate ? (
          <ActionButton label="我的訂單" onPress={() => navigation.navigate?.('StudentOrders')} />
        ) : null
      ) : (
        <ActionButton
          label={busy ? '送出中' : '再試一次'}
          loading={busy}
          disabled={busy}
          accessibilityHint="沿用同一個訂單編號，不會重複下單"
          onPress={() => void submit()}
        />
      )}
    </SummaryCard>
  ) : null;

  const errorPanel =
    error && !pending ? (
      <StatePanel
        kind="error"
        title="餐廳資料暫時無法讀取"
        message={error}
        primaryAction={
          error === NETWORK_RETRY_TEXT ? { label: '重新整理', onPress: () => void load() } : undefined
        }
      />
    ) : null;

  const renderList = () => (
    <>
      <PageTitle title="附近餐廳" />
      {receipt ? null : <OpenOrderCard navigation={navigation} />}
      {receiptCard}
      {pendingCard}
      <FieldInput
        testID="cafeteria-search"
        label="搜尋"
        value={keyword}
        maxLength={100}
        onChangeText={setKeyword}
        placeholder="搜尋餐廳或餐點"
        returnKeyType="search"
        autoCorrect={false}
        blurOnSubmit
        onSubmitEditing={Keyboard.dismiss}
      />
      <SegmentedTabs<Segment>
        testID="restaurant-segments"
        accessibilityLabel="餐廳篩選"
        tabs={[
          { id: 'all', label: '全部' },
          { id: 'open', label: '可取餐' },
          { id: 'budget', label: '100 元內' },
        ]}
        selected={segment}
        onSelect={setSegment}
      />
      {catalog && needle ? (
        <Text accessibilityLiveRegion="polite" style={[kitType.small, styles.secondary]}>
          {`${restaurants.length} 間餐廳`}
        </Text>
      ) : null}
      {loading ? <StatePanel kind="loading" title="正在讀取餐廳…" /> : null}
      {errorPanel}
      {catalog ? (
        restaurants.length === 0 ? (
          !needle && segment === 'all' && catalog.venues.length === 0 ? (
            <StatePanel kind="empty" title="尚無餐廳" />
          ) : (
            <StatePanel
              kind="empty"
              title="沒有符合的餐廳"
              primaryAction={{ label: '清除篩選', onPress: clearFilters }}
            />
          )
        ) : (
          restaurants.map((item) => (
            <RestaurantCard
              key={item.id}
              testID={`restaurant-${item.id}`}
              name={item.name}
              place={[item.location, typeof item.distanceMeters === 'number' ? `距離約 ${Math.round(item.distanceMeters)} 公尺` : ''].filter(Boolean).join(' · ') || undefined}
              badge={cafeteriaReviewBadge(item.reviewStatus) || undefined}
              status={venueStatus(item, menusByVenue.get(item.id) ?? [])}
              onPress={() => {
                Keyboard.dismiss();
                setFocusMenuId(null);
                setVenueId(item.id);
              }}
            />
          ))
        )
      ) : null}
      {isMobileOnlineOrderingEnabled() && scope.userId && segment !== 'budget' ? (
        <NuniFoodLocationCards navigation={navigation} keyword={needle} segment={segment} />
      ) : null}
      {ordersEntry}
    </>
  );

  const renderMenu = () => (
    <>
      <PageTitle title="餐點選擇" />
      {venue ? <Text style={[kitType.label, styles.text]}>{venue.name}</Text> : null}
      {receiptCard}
      {pendingCard}
      {loading ? <StatePanel kind="loading" title="正在讀取菜單…" /> : null}
      {errorPanel}
      {catalog && !venue ? (
        <StatePanel
          kind="empty"
          title="找不到這間餐廳"
          primaryAction={{ label: '查看附近餐廳', onPress: () => setVenueId(null) }}
        />
      ) : null}
      {venue && !venueMenus.length ? <StatePanel kind="empty" title="尚未提供菜單" /> : null}
      {venue && focusMenu ? (
        <SummaryCard testID="selected-meal" variant="soft">
          <View style={styles.identity}>
            <View style={styles.mealIcon} importantForAccessibility="no">
              <Ionicons name="restaurant-outline" size={22} color={theme.colors.accent} />
            </View>
            <Text accessibilityRole="header" style={[kitType.heading, styles.text, styles.flex]}>
              {focusMenu.name}
            </Text>
            <Text style={[kitType.label, styles.text]}>
              {focusMenu.price === null ? '未標價' : price(focusMenu.price)}
            </Text>
          </View>
          {canOrder(focusMenu) ? (
            <>
              <SummaryRow label="份數" value="1" />
              <ActionButton
                label="確認餐點"
                accessibilityLabel={`確認餐點：${focusMenu.name}`}
                disabled={busy || Boolean(pending)}
                onPress={() => {
                  if (isCurrent()) setSelected(focusMenu);
                }}
              />
            </>
          ) : null}
        </SummaryCard>
      ) : null}
      {venue && venueMenus.length > 1 ? <SectionHeading title="其他餐點" /> : null}
      {venue
        ? venueMenus
            .filter((menu) => menu.id !== focusMenu?.id)
            .map((menu) => (
              <Pressable
                key={menu.id}
                accessibilityRole="button"
                accessibilityLabel={`${menu.name}，${menu.price === null ? '未標價' : price(menu.price)}`}
                onPress={() => setFocusMenuId(menu.id)}
                style={({ pressed }) => [styles.mealRow, pressed && styles.pressed]}
              >
                <Ionicons name="restaurant-outline" size={22} color={theme.colors.accent} />
                <View style={styles.flex}>
                  <Text style={[kitType.label, styles.text]}>{menu.name}</Text>
                  <Text style={[kitType.small, styles.secondary, styles.tabular]}>
                    {menu.price === null ? '未標價' : price(menu.price)}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={20} color={theme.colors.muted} />
              </Pressable>
            ))
        : null}
      {venue && navigation?.navigate ? (
        <EntryRow
          icon="storefront-outline"
          name="店家資訊"
          accessibilityLabel={`${venue.name}的店家資訊`}
          onPress={() => {
            safeNavigate(navigation, 'Storefront', { cafeteriaId: venue.id });
          }}
        />
      ) : null}
    </>
  );

  const renderConfirm = (menu: DiningMenu) => (
    <>
      <PageTitle title="確認餐點" />
      <SummaryCard
        testID="dining-confirm"
        rows={[
          { label: '餐廳', value: venueName(menu) },
          { label: '餐點', value: `${menu.name} · 1 份` },
          { label: '餐點金額', value: quote ? price(quote.subtotal) : '—' },
          { label: '稅額', value: quote ? price(quote.tax) : '—' },
          { label: '到店付款合計', value: quote ? price(quote.total) : '—', tone: 'brand' },
        ]}
      />
      {error ? (
        <Text accessibilityRole="alert" style={[kitType.small, styles.danger]}>
          {error}
        </Text>
      ) : null}
      <ActionButton
        label={busy ? '送出中' : '送出訂單，到店付款'}
        loading={busy}
        disabled={busy}
        onPress={() => void submit()}
      />
      <ActionButton
        variant="secondary"
        label="返回菜單"
        disabled={busy}
        onPress={() => setSelected(null)}
      />
    </>
  );

  return (
    <Screen noPadding>
      <ScrollView
        ref={scroll}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
      >
        {selected ? renderConfirm(selected) : venueId ? renderMenu() : renderList()}
      </ScrollView>
    </Screen>
  );
}

function venueStatus(
  venue: DiningVenue,
  menus: DiningMenu[],
): { label: string; tone: 'brand' | 'neutral' } {
  if (diningOpenState(venue.openingHours) === 'open')
    return { label: '營業中', tone: 'brand' };
  return venue.orderingEnabled && menus.some((menu) => menu.orderable)
    ? { label: '可點餐', tone: 'brand' }
    : { label: '僅供瀏覽', tone: 'neutral' };
}

function createStyles() {
  const c = theme.colors;
  return StyleSheet.create({
    content: {
      width: '100%',
      maxWidth: 560,
      alignSelf: 'center',
      paddingHorizontal: theme.layout.screenHorizontalPadding,
      paddingTop: 20,
      paddingBottom: 40,
      gap: 16,
    },
    text: { color: c.text },
    secondary: { color: c.textSecondary },
    danger: { color: c.danger },
    gap4: { gap: 4 },
    flex: { flex: 1, minWidth: 0 },
    tabular: { fontVariant: ['tabular-nums'] },
    identity: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    mealIcon: {
      width: 42,
      height: 42,
      borderRadius: 21,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.surface,
    },
    mealRow: {
      minHeight: 82,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 20,
      borderRadius: 20,
      backgroundColor: c.surface,
    },
    pressed: { opacity: 0.9 },
  });
}
