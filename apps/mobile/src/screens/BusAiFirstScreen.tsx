import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { useTheme } from '../state/theme';
import { AIDetailScreen } from '../ui/aiFirst';
import {
  ActionButton,
  EntryGroup,
  EntryRow,
  SectionHeading,
  SegmentedTabs,
  StatePanel,
  SummaryCard,
} from '../ui/kit';
import { useAppTopBarPresent } from '../components/AppTopBar';
import { isRouteRegistered, safeNavigate } from '../utils/safeNavigate';
import { CampusBusArrivals } from '../components/CampusBusArrivals';
import { PublicTransitExplorer } from '../components/PublicTransitExplorer';
import { TAICHUNG_BUS_URL, loadBusRoutes, type CampusBusRoute } from '../features/campusBus';

type Props = { navigation?: Parameters<typeof safeNavigate>[0] & { goBack?: () => void } };
export default function BusAiFirstScreen({ navigation }: Props) {
  const { school } = useSchool();
  const { user } = useAuth();
  return (
    <BusDirectory
      key={`${school.id}:${user?.uid ?? 'guest'}`}
      schoolId={school.id}
      schoolName={school.name}
      navigation={navigation}
    />
  );
}

function BusDirectory({ schoolId, schoolName, navigation }: Props & { schoolId: string; schoolName?: string }) {
  const theme = useTheme();
  const [routes, setRoutes] = useState<CampusBusRoute[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [selected, setSelected] = useState<{
    route: CampusBusRoute;
    stop: CampusBusRoute['stops'][number];
  } | null>(null);
  const [linkError, setLinkError] = useState(false);
  const [tab, setTab] = useState<'arrivals' | 'routes'>('arrivals');
  const topBarPresent = useAppTopBarPresent();
  const [opening, setOpening] = useState(false);
  const pending = useRef(false);
  const active = useRef(true);
  const generation = useRef(0);
  const load = useCallback(async () => {
    const request = ++generation.current;
    setStatus('loading');
    setRoutes([]);
    setSelected(null);
    try {
      const result = await loadBusRoutes(schoolId);
      if (active.current && generation.current === request) {
        setRoutes(result);
        setStatus('ready');
      }
    } catch {
      if (active.current && generation.current === request) setStatus('error');
    }
  }, [schoolId]);
  useEffect(() => {
    active.current = true;
    void load();
    return () => {
      active.current = false;
      generation.current += 1;
    };
  }, [load]);
  const openOfficial = async () => {
    if (!active.current || pending.current || schoolId !== 'pu') return;
    pending.current = true;
    setOpening(true);
    setLinkError(false);
    try {
      await Linking.openURL(TAICHUNG_BUS_URL);
    } catch {
      if (active.current) setLinkError(true);
    } finally {
      pending.current = false;
      if (active.current) setOpening(false);
    }
  };
  const canOpenTransportHub = !!navigation && isRouteRegistered(navigation, 'TransportHub');
  return (
    <AIDetailScreen title="公車" onBack={topBarPresent ? undefined : () => navigation?.goBack?.()}>
      <View style={{ paddingHorizontal: theme.layout.screenHorizontalPadding, gap: 16 }}>
        <SegmentedTabs
          tabs={[
            { id: 'arrivals', label: '到站資訊' },
            { id: 'routes', label: '路線' },
          ]}
          selected={tab}
          onSelect={(id) => setTab(id === 'routes' ? 'routes' : 'arrivals')}
          accessibilityLabel="公車資訊"
          testID="bus-tabs"
        />
        {status === 'loading' ? <StatePanel kind="loading" title="正在讀取公車路線" /> : null}
        {status === 'error' ? (
          <StatePanel
            kind="error"
            title="無法讀取公車路線"
            primaryAction={{ label: '重新讀取路線', onPress: () => void load() }}
          />
        ) : null}
        {status === 'ready' && routes.length === 0 ? (
          <StatePanel
            kind="empty"
            title="尚無已登錄站點"
            secondaryAction={
              canOpenTransportHub
                ? {
                    label: '查看公開交通',
                    onPress: () => safeNavigate(navigation, 'TransportHub'),
                  }
                : undefined
            }
          />
        ) : null}
        {tab === 'arrivals' ? (
          <>
            {selected ? (
              <CampusBusArrivals
                key={`${selected.route.id}:${selected.stop.id}`}
                schoolId={schoolId}
                route={selected.route}
                stop={selected.stop}
              />
            ) : null}
            {routes.map((route) => (
              <View key={route.id} style={{ gap: 8 }}>
                <SectionHeading title={route.name} />
                <EntryGroup>
                  {route.stops.map((stop) => (
                    <EntryRow
                      key={stop.id}
                      icon="location-outline"
                      name={stop.name}
                      accessibilityLabel={`${stop.name} · 查到站`}
                      selected={selected?.route.id === route.id && selected.stop.id === stop.id}
                      onPress={() => setSelected({ route, stop })}
                    />
                  ))}
                </EntryGroup>
              </View>
            ))}
          </>
        ) : (
          <>
            {routes.map((route) => (
              <SummaryCard
                key={route.id}
                title={route.name}
                rows={route.stops.map((stop, index) => ({ label: `第 ${index + 1} 站`, value: stop.name }))}
              />
            ))}
            {schoolId === 'pu' ? (
              <View style={{ gap: 8 }}>
                <ActionButton
                  label={opening ? '正在開啟…' : '開啟官方公車查詢'}
                  variant="ghost"
                  icon="open-outline"
                  disabled={opening}
                  onPress={() => void openOfficial()}
                />
                {linkError ? (
                  <Text accessibilityRole="alert" style={{ ...theme.typography.bodySmall, color: theme.colors.danger }}>
                    無法開啟公車網站，請確認網路連線後重試。
                  </Text>
                ) : null}
              </View>
            ) : null}
          </>
        )}
      </View>
      {tab === 'arrivals' ? (
        <PublicTransitExplorer key={schoolId} schoolId={schoolId} schoolName={schoolName} />
      ) : null}
    </AIDetailScreen>
  );
}
