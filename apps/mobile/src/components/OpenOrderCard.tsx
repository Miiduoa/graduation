import React, { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { useTheme } from '../state/theme';
import { safeNavigate } from '../utils/safeNavigate';
import { watchMyOrders, type MyOrder } from '../features/dining';
import { describePickupNumber, formatShortOrderCode, latestOpenOrder } from '@campus/shared/src/ordering/pickupNumber';
import { parseOrderFocusId } from '../screens/orderDeepLink';
export { latestOpenOrder };

/**
 * 首頁的取餐卡：有還沒取餐的單時顯示號碼（沒號碼就寫待給號碼兩行），點了開「我的訂單」。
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
  const theme = useTheme();
  const [order, setOrder] = useState<MyOrder | null>(null);

  useEffect(() => {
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
      stop();
    };
  }, [uid, schoolId]);

  if (!order) return null;
  const pickup = describePickupNumber(order);
  const status = order.status === 'ready' ? '餐點可取餐' : '還沒取餐';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${status}，${pickup.text}，打開我的訂單`}
      onPress={() => safeNavigate(navigation as never, 'StudentOrders', { orderId: order.id, schoolId })}
      style={{
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: theme.radius.md,
        backgroundColor: theme.colors.surface,
        padding: 16,
        gap: 4,
        marginVertical: 12,
      }}
    >
      <Text style={{ color: theme.colors.muted, fontSize: 13 }}>{status} · {order.shop}</Text>
      <Text style={{ color: theme.colors.text, fontSize: pickup.state === 'assigned' ? 22 : 16, fontWeight: '700' }}>
        {pickup.text}
      </Text>
      {pickup.state === 'pending' ? (
        <View style={{ gap: 2 }}>
          {pickup.detail ? <Text style={{ color: theme.colors.text }}>{pickup.detail}</Text> : null}
          <Text style={{ color: theme.colors.muted }}>狀態：{pickup.label}</Text>
        </View>
      ) : null}
      <Text style={{ color: theme.colors.muted, fontSize: 12 }}>{formatShortOrderCode(order.id)} · 看我的訂單</Text>
    </Pressable>
  );
}
