/**
 * 我的訂單（學生）
 *
 * 讀學生自己的訂單副本（伺服器上的 users/{uid}/schools/{schoolId}/orders），由新到舊、即時更新。
 * M32 我的訂單（SV021–SV024）：狀態分頁、每筆一張卡（店名＋狀態膠囊），最上面是取餐號碼；沒號碼寫「號碼還沒拿到，請到櫃台確認。」和「下單時間・品項」，
 * 店家取消的單寫「這張單店家取消了」，不再顯示號碼。App 關掉重開一樣從伺服器讀，不靠手機本機存的訂單。
 */
import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { getThemeVersion, subscribeToTheme, theme } from '../ui/theme';
import { Screen } from '../ui/components';
import {
  PageTitle,
  SegmentedTabs,
  StatePanel,
  StatusPill,
  SummaryCard,
  kitType,
  type StatusPillTone,
} from '../ui/kit';
import { toPublicSchoolId } from '../data/schoolIds';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { watchMyOrder, watchMyOrders, type MyOrder } from '../features/dining';
import {
  describePickupNumber,
  formatShortOrderCode,
  formatTaipeiOrderTime,
} from '@campus/shared/src/ordering/pickupNumber';
import { safeNavigate } from '../utils/safeNavigate';
import { ORDER_FOCUS_MISSING, parseOrderFocusId } from './orderDeepLink';

export const MY_ORDER_STATUS_LABELS: Record<string, string> = {
  pending: '等店家接單',
  confirmed: '店家已接單',
  preparing: '準備中',
  ready: '餐點好了',
  completed: '已取餐',
  cancelled: '訂單已取消',
};

const STATUS_TONES: Record<string, StatusPillTone> = {
  pending: 'warning',
  confirmed: 'brand',
  preparing: 'brand',
  ready: 'success',
  completed: 'neutral',
  cancelled: 'neutral',
};
const ENDED = new Set(['completed', 'cancelled']);
type Filter = 'all' | 'open' | 'ended';

type Navigation = {
  goBack?: () => void;
  navigate?: (route: string, params?: Record<string, unknown>) => void;
};
type Props = {
  navigation?: Navigation;
  route?: { params?: { orderId?: string; schoolId?: string } };
};

export function MyOrderCard({
  order,
  focused = false,
  fromCache = false,
}: {
  order: MyOrder;
  focused?: boolean;
  fromCache?: boolean;
}) {
  const pickup = describePickupNumber(order);
  const c = theme.colors;
  const meta = [
    order.createdAt && pickup.state !== 'pending' ? formatTaipeiOrderTime(order.createdAt) : '',
    order.total != null ? `到店付款 NT$${order.total}` : '',
  ]
    .filter(Boolean)
    .join('・');
  return (
    <SummaryCard
      title={order.shop}
      titleAccessory={
        <StatusPill
          label={MY_ORDER_STATUS_LABELS[order.status] ?? '待確認'}
          tone={STATUS_TONES[order.status] ?? 'warning'}
          icon={null}
        />
      }
      style={focused ? { borderWidth: 2, borderColor: c.accent } : undefined}
    >
      <View
        style={styles.gap}
        accessibilityLabel={focused ? `目前通知訂單 ${formatShortOrderCode(order.id)}` : undefined}
      >
        {focused ? (
          <StatusPill label={fromCache ? '通知訂單・上次同步' : '通知訂單'} tone="brand" icon={null} />
        ) : null}
        {pickup.state === 'assigned' ? (
          <Text
            accessibilityLabel={pickup.text}
            style={[kitType.heading, { color: c.text, fontVariant: ['tabular-nums'] }]}
          >
            {pickup.text}
          </Text>
        ) : pickup.state === 'cancelled' ? (
          <Text style={[kitType.label, { color: c.danger }]}>{pickup.text}</Text>
        ) : (
          <>
            <Text style={[kitType.label, { color: c.text }]}>{pickup.text}</Text>
            {pickup.detail ? (
              <Text selectable style={[kitType.small, { color: c.text }]}>
                {pickup.detail}
              </Text>
            ) : null}
            <Text style={[kitType.small, { color: c.textSecondary }]}>狀態：{pickup.label}</Text>
          </>
        )}
        {meta ? (
          <Text style={[kitType.small, { color: c.textSecondary, fontVariant: ['tabular-nums'] }]}>
            {meta}
          </Text>
        ) : null}
        <Text selectable style={[kitType.small, { color: c.textSecondary }]}>
          {formatShortOrderCode(order.id)}
        </Text>
      </View>
    </SummaryCard>
  );
}

export default function MyOrdersScreen({ navigation, route }: Props) {
  useSyncExternalStore(subscribeToTheme, getThemeVersion, getThemeVersion);
  const auth = useAuth();
  const { school, selectionReady } = useSchool();
  const sourceSchool = route?.params?.schoolId;
  // 本人訂單依登入身分授權，不依個人檔案校別或學號登入開關。
  // 帳號停權、刪除等限制仍由 Firestore 的 isSelf / isSignedIn 驗證。
  let content;
  if (auth.loading || auth.profileLoading || selectionReady === false) {
    content = <StatePanel kind="loading" title="確認帳號與學校" />;
  } else if (
    !auth.user ||
    auth.tokenExpired ||
    !auth.profile ||
    auth.profile.uid !== auth.user.uid
  ) {
    content = <StatePanel kind="unavailable" title="登入後查看訂單" />;
  } else if (sourceSchool && toPublicSchoolId(sourceSchool) !== toPublicSchoolId(school.id)) {
    content = <StatePanel kind="unavailable" title="這筆訂單屬於其他學校" />;
  } else {
    content = (
      <OrderList
        key={JSON.stringify([auth.user.uid, school.id])}
        userId={auth.user.uid}
        schoolId={school.id}
        focusOrderId={parseOrderFocusId(route?.params?.orderId)}
        navigation={navigation}
      />
    );
  }
  return (
    <Screen noPadding>
      <ScrollView contentContainerStyle={styles.content}>
        <PageTitle title="我的訂單" />
        {content}
      </ScrollView>
    </Screen>
  );
}

function OrderList({
  userId,
  schoolId,
  focusOrderId,
  navigation,
}: {
  userId: string;
  schoolId: string;
  focusOrderId: string | null;
  navigation?: Navigation;
}) {
  const [result, setResult] = useState<
    { orders: MyOrder[]; fromCache: boolean } | 'loading' | 'failed'
  >('loading');
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState<Filter>('all');
  useEffect(() => {
    let active = true;
    const stop = watchMyOrders(
      { userId, schoolId },
      (orders, fromCache) => {
        if (active) setResult({ orders, fromCache });
      },
      () => {
        if (active) setResult('failed');
      },
    );
    return () => {
      active = false;
      stop();
    };
  }, [userId, schoolId, attempt]);

  if (result === 'failed') {
    return (
      <StatePanel
        kind="error"
        title="訂單讀取失敗"
        message="請確認網路連線後再試一次。"
        primaryAction={{
          label: '重新讀取訂單',
          onPress: () => {
            setResult('loading');
            setAttempt((value) => value + 1);
          },
        }}
      />
    );
  }
  if (result === 'loading') {
    return <StatePanel kind="loading" title="讀取訂單" />;
  }
  const { orders, fromCache } = result;
  const selected = orders.find((order) => order.id === focusOrderId);
  const visible = orders.filter(
    (order) =>
      order !== selected &&
      (filter === 'all' || (filter === 'ended') === ENDED.has(order.status)),
  );
  return (
    <>
      {orders.length ? (
        <SegmentedTabs<Filter>
          testID="order-status-filter"
          accessibilityLabel="狀態"
          tabs={[
            { id: 'all', label: '全部' },
            { id: 'open', label: '進行中' },
            { id: 'ended', label: '已結束' },
          ]}
          selected={filter}
          onSelect={setFilter}
        />
      ) : null}
      {focusOrderId && !selected ? (
        <NotificationOrder
          key={focusOrderId}
          userId={userId}
          schoolId={schoolId}
          orderId={focusOrderId}
        />
      ) : null}
      {fromCache ? (
        <StatePanel kind="pending" title={orders.length ? '上次同步的訂單' : '等待訂單同步'} />
      ) : null}
      {selected ? <MyOrderCard order={selected} focused /> : null}
      {visible.map((order) => (
        <MyOrderCard key={order.id} order={order} />
      ))}
      {orders.length && !visible.length && !selected ? (
        <StatePanel
          kind="empty"
          title="沒有符合的訂單"
          primaryAction={{ label: '清除篩選', onPress: () => setFilter('all') }}
        />
      ) : null}
      {!orders.length && !fromCache && !focusOrderId ? (
        <StatePanel
          kind="empty"
          title="還沒有訂單"
          primaryAction={
            navigation?.navigate
              ? {
                  label: '查看餐廳菜單',
                  onPress: () => {
                    safeNavigate(navigation, 'Cafeteria');
                  },
                }
              : undefined
          }
        />
      ) : null}
    </>
  );
}

// 通知可能指向近期 30 筆以外的訂單，單獨讀取，不中斷清單的即時更新。
function NotificationOrder({
  userId,
  schoolId,
  orderId,
}: {
  userId: string;
  schoolId: string;
  orderId: string;
}) {
  const [result, setResult] = useState<
    { order: MyOrder | null; fromCache: boolean } | 'loading' | 'failed'
  >('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    const stop = watchMyOrder(
      { userId, schoolId },
      orderId,
      (order, fromCache) => {
        if (active) setResult({ order, fromCache });
      },
      () => {
        if (active) setResult('failed');
      },
    );
    return () => {
      active = false;
      stop();
    };
  }, [userId, schoolId, orderId, attempt]);
  if (result === 'failed') {
    return (
      <StatePanel
        kind="error"
        title="通知訂單讀不到"
        primaryAction={{
          label: '重試這筆訂單',
          onPress: () => {
            setResult('loading');
            setAttempt((value) => value + 1);
          },
        }}
      />
    );
  }
  if (result === 'loading' || (!result.order && result.fromCache)) {
    return <StatePanel kind="loading" title="正在確認通知訂單" />;
  }
  if (!result.order) {
    return <StatePanel kind="empty" title="找不到指定訂單" message={ORDER_FOCUS_MISSING} />;
  }
  return <MyOrderCard order={result.order} focused fromCache={result.fromCache} />;
}

const styles = StyleSheet.create({
  content: {
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 40,
    gap: 16,
  },
  gap: { gap: 6 },
});
