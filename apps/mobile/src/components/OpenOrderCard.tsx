import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { safeNavigate } from '../utils/safeNavigate';
import { watchMyOrders, type MyOrder } from '../features/dining';
import { describePickupNumber } from '@campus/shared/src/ordering/pickupNumber';
import { ActionButton } from '../ui/kit/ActionButton';
import { kitSize, kitType } from '../ui/kit/tokens';

const OPEN_STATUSES = ['pending', 'confirmed', 'preparing', 'ready'];

/** 最新一張還沒取餐的單；沒有就回 null */
export function latestOpenOrder(orders: MyOrder[]): MyOrder | null {
  return orders.find((order) => OPEN_STATUSES.includes(order.status)) ?? null;
}

/**
 * 有還沒取餐的單時的提醒卡（NX328／NX329）：有號碼寫「有一筆餐點等你領取」與取餐號碼，
 * 還沒號碼寫「訂單尚待店家給號」。按「查看訂單」開我的訂單。
 * 沒有這種單、沒登入、讀不到就整張不出現。
 */
export function OpenOrderCard({ navigation }: { navigation?: unknown }) {
  useThemeVersion();
  const { user } = useAuth();
  const { school } = useSchool();
  const uid = user?.uid ?? '';
  const [order, setOrder] = useState<MyOrder | null>(null);

  useEffect(() => {
    setOrder(null);
    if (!uid || !school.id || typeof watchMyOrders !== 'function') return undefined;
    let active = true;
    const stop = watchMyOrders(
      { userId: uid, schoolId: school.id },
      (orders, fromCache) => {
        if (active) setOrder(fromCache ? null : latestOpenOrder(orders));
      },
      () => {
        if (active) setOrder(null);
      },
    );
    return () => {
      active = false;
      stop?.();
    };
  }, [uid, school.id]);

  if (!order) return null;
  const pickup = describePickupNumber(order);
  const assigned = pickup.state === 'assigned';
  const title = assigned ? '有一筆餐點等你領取' : '訂單尚待店家給號';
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
          accessibilityLabel={`查看訂單，${order.shop}，${pickup.text}`}
          onPress={() => {
            safeNavigate(navigation as never, 'StudentOrders');
          }}
        />
      </View>
    </View>
  );
}
