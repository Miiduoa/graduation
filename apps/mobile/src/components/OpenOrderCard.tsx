import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { safeNavigate } from '../utils/safeNavigate';
import { watchMyOrders, type MyOrder } from '../features/dining';
import { describePickupNumber, latestOpenOrder } from '@campus/shared/src/ordering/pickupNumber';
import { parseOrderFocusId } from '../screens/orderDeepLink';
import { ActionButton } from '../ui/kit/ActionButton';
import { kitSize, kitType } from '../ui/kit/tokens';
export { latestOpenOrder };

/**
 * 有還沒取餐的單時的提醒卡（NX328／NX329）：餐點已備妥寫「有一筆餐點等你領取」，
 * 已給號但還在準備寫「餐廳訂單進度」，還沒號碼寫「訂單尚待店家給號」（與網頁版一致）。
 * 按「查看訂單」開我的訂單。
 * 沒有這種單、沒登入、讀不到就整張不出現。
 */
export function OpenOrderCard({ navigation }: { navigation?: unknown }) {
  const auth = useAuth();
  const { school, selectionReady } = useSchool();
  if (!auth.user || auth.user.isAnonymous || auth.profile?.uid !== auth.user.uid ||
      auth.loading || auth.profileLoading || auth.tokenExpired || selectionReady === false || !school.id) return null;
  return <ConfirmedOrderCard key={JSON.stringify([auth.user.uid, school.id])}
    uid={auth.user.uid} schoolId={school.id} navigation={navigation} />;
}

function ConfirmedOrderCard({ uid, schoolId, navigation }: {
  uid: string; schoolId: string; navigation?: unknown;
}) {
  useThemeVersion();
  const [order, setOrder] = useState<MyOrder | null>(null);

  useEffect(() => {
    if (typeof watchMyOrders !== 'function') return undefined;
    let active = true;
    const stop = watchMyOrders(
      { userId: uid, schoolId },
      (orders, fromCache, pending) => {
        if (active) setOrder(fromCache || pending ? null :
          latestOpenOrder(orders.filter((item) => parseOrderFocusId(item.id) === item.id)));
      },
      () => {
        if (active) setOrder(null);
      },
    );
    return () => {
      active = false;
      stop?.();
    };
  }, [uid, schoolId]);

  if (!order) return null;
  const pickup = describePickupNumber(order);
  const assigned = pickup.state === 'assigned';
  const ready = order.status === 'ready';
  const title = ready ? '有一筆餐點等你領取' : assigned ? '餐廳訂單進度' : '訂單尚待店家給號';
  return (
    <View
      testID="open-order-card"
      accessible={false}
      style={{
        borderRadius: kitSize.cardRadius,
        backgroundColor: theme.colors.accentSoft,
        padding: kitSize.cardPadding,
        gap: 8,
      }}
    >
      <Text accessibilityRole="header" style={[kitType.subheading, { color: theme.colors.text }]}>
        {title}
      </Text>
      <Text style={[kitType.label, { color: theme.colors.text }]}>{order.shop}</Text>
      {assigned ? (
        <Text style={[kitType.heading, { color: theme.colors.text, fontVariant: ['tabular-nums'] }]}>
          {pickup.text}
        </Text>
      ) : null}
      <View style={{ marginTop: 4 }}>
        <ActionButton
          variant="secondary"
          label="查看訂單"
          accessibilityLabel={`查看訂單，${order.shop}，${ready ? '餐點可取餐' : '還沒取餐'}，${pickup.text}`}
          onPress={() => {
            safeNavigate(navigation as never, 'StudentOrders', { orderId: order.id, schoolId });
          }}
        />
      </View>
    </View>
  );
}
