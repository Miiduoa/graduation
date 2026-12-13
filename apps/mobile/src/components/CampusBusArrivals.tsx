import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../state/theme';
import { ActionButton, StatePanel, SummaryCard, kitSize, kitType } from '../ui/kit';
import {
  BUS_FRESHNESS_MS,
  loadBusArrivals,
  type BusArrival,
  type CampusBusRoute,
  type BusArrivals,
} from '../features/campusBus';

export function CampusBusArrivals({
  schoolId,
  route,
  stop,
}: {
  schoolId: string;
  route: CampusBusRoute;
  stop: CampusBusRoute['stops'][number];
}) {
  const theme = useTheme();
  const [data, setData] = useState<BusArrivals | null>(null);
  const [loading, setLoading] = useState(true);
  /** The last reading passed BUS_FRESHNESS_MS: its times are no longer shown as current. */
  const [stale, setStale] = useState(false);
  const generation = useRef(0);
  const inFlight = useRef(false);
  const pollingBlocked = useRef(false);
  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    const request = ++generation.current;
    setLoading(true);
    setData(null);
    setStale(false);
    const result = await loadBusArrivals({ schoolId, stopId: stop.id, city: route.city });
    if (generation.current !== request) return;
    inFlight.current = false;
    pollingBlocked.current = result.status === 'login-required';
    setData(result);
    setLoading(false);
  }, [schoolId, stop.id, route.city]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (!pollingBlocked.current && AppState.currentState === 'active') void refresh();
    }, 30_000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (!pollingBlocked.current && state === 'active') void refresh();
    });
    return () => {
      generation.current += 1;
      inFlight.current = false;
      clearInterval(timer);
      subscription.remove();
    };
  }, [refresh]);
  useEffect(() => {
    if (data?.status !== 'ready') return;
    const timer = setTimeout(
      () => setStale(true),
      Math.max(0, Date.parse(data.fetchedAt) + BUS_FRESHNESS_MS - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [data]);
  const fetchedTime =
    data?.status === 'ready'
      ? new Date(data.fetchedAt).toLocaleTimeString('zh-TW', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        })
      : null;
  return (
    <View style={{ gap: 12 }} testID="bus-arrivals">
      <SummaryCard variant="soft">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Ionicons name="bus-outline" size={24} color={theme.colors.accent} accessible={false} />
          <Text accessibilityRole="header" style={{ ...kitType.heading, color: theme.colors.text, flex: 1 }}>
            {stop.name}
          </Text>
        </View>
        <Text style={{ ...kitType.body, color: theme.colors.text }}>{route.name}</Text>
      </SummaryCard>
      {loading && !data ? (
        <StatePanel kind="loading" title="正在讀取到站資訊" />
      ) : null}
      {data?.status === 'error' ? (
        <StatePanel
          kind="error"
          title="無法讀取到站資訊"
          primaryAction={{ label: '重新讀取', onPress: () => void refresh() }}
        />
      ) : null}
      {data?.status === 'login-required' ? (
        <StatePanel kind="unavailable" title="登入以查看學校站點" />
      ) : null}
      {data?.status === 'unavailable' ? (
        <StatePanel
          kind="empty"
          title="目前沒有到站資訊"
          rows={[{ label: '到站時間', value: '未提供' }]}
          primaryAction={{ label: '重新整理', onPress: () => void refresh() }}
        />
      ) : null}
      {data?.status === 'ready' && stale ? (
        <StatePanel
          kind="pending"
          title="到站資訊需要更新"
          rows={[{ label: '更新時間', value: fetchedTime ?? '—' }]}
          primaryAction={{ label: '重新更新', onPress: () => void refresh() }}
          testID="bus-arrivals-stale"
        />
      ) : null}
      {data?.status === 'ready' && !stale ? (
        <>
          {data.arrivals.length ? (
            data.arrivals.map((arrival, index) => (
              <ArrivalRow
                key={`${arrival.routeName}:${arrival.direction}:${index}`}
                arrival={arrival}
                stopName={stop.name}
              />
            ))
          ) : (
            <StatePanel
              kind="empty"
              title="目前沒有到站資訊"
              rows={[{ label: '到站時間', value: '未提供' }]}
            />
          )}
          <Text style={{ ...kitType.small, color: theme.colors.textSecondary }}>
            {/* Open-data attribution stays with the fetch time. */}
            交通部 TDX 資料 · {fetchedTime} 更新
          </Text>
          <ActionButton
            label={loading ? '正在更新…' : '重新整理'}
            variant="secondary"
            loading={loading}
            disabled={loading}
            onPress={() => void refresh()}
          />
        </>
      ) : null}
    </View>
  );
}

/** M28 到站列：路線號碼方塊、方向與站名、到站時間。 */
export function ArrivalRow({ arrival, stopName }: { arrival: BusArrival; stopName: string }) {
  const theme = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${arrival.routeName} ${arrival.direction}，${stopName}，${arrival.label}`}
      style={{
        minHeight: 82,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 16,
        padding: 16,
        borderRadius: kitSize.cardRadius,
        backgroundColor: theme.colors.surface,
      }}
    >
      <View
        style={{
          minWidth: 64,
          height: 48,
          paddingHorizontal: 8,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: 12,
          backgroundColor: theme.colors.accentSoft,
        }}
      >
        <Text style={{ fontSize: 18, lineHeight: 24, fontWeight: '700', color: theme.colors.accent }}>
          {arrival.routeName}
        </Text>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ ...kitType.body, color: theme.colors.text }}>{arrival.direction}</Text>
        <Text style={{ ...kitType.small, color: theme.colors.textSecondary }}>{stopName}</Text>
      </View>
      <Text style={{ ...kitType.label, color: theme.colors.text }}>{arrival.label}</Text>
    </View>
  );
}
