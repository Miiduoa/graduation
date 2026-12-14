import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import * as Location from 'expo-location';
import type { WebView } from 'react-native-webview';
import { centerOfCoordinates, distanceMeters, formatDistance } from '@campus/shared/src/campusGeo';
import { PuWebView } from '../ui/PuWebView';
import { AIDetailScreen, AIButton } from '../ui/aiFirst';
import { useTheme } from '../state/theme';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import { normalizeCampusClassroomQuery, resolveCampusClassroom } from '@campus/shared/src/campusClassroomLookup';
import { usePersonalImportScope } from '../state/personalImportScope';
import { useSchool } from '../state/school';
import { useAuth } from '../state/auth';
import { safeNavigate } from '../utils/safeNavigate';
import { useAppTopBarPresent } from '../components/AppTopBar';
import {
  buildCampusMapSearchUrl,
  getOfficialCampusMapUrl,
  hasOfficialProvidenceLibraryGuide,
} from '@campus/shared/src/campusMapLookup';
import {
  hasBundledCampusPlaces,
  isProvidencePendingVerification,
  locationMatchesSearch,
  PROVIDENCE_CAMPUS_SOURCE,
  providencePlaceSourceUrl,
  walkingEstimateLabel,
  withProvidenceCampusPlaces,
} from '@campus/shared/src/providenceCampusMap';
import {
  buildCampusMapHtml,
  buildWalkingDirectionsUrl,
  mapPlacesPayload,
  loadCampusMapPlaces,
  mergeCampusMapPlaces,
  toCampusMapPlaces,
  type CampusMapPlace,
  type MapCoordinate,
} from '../features/campusMap';

type PlaceSource = 'loading' | 'error' | 'ready';
type PlaceState = {
  status: 'loading' | 'error' | 'ready';
  source: PlaceSource;
  locations: CampusMapPlace[];
};

type MapNavigation = {
  goBack?: () => void;
  navigate?: (...args: unknown[]) => void;
  getState?: () => unknown;
  getParent?: () => unknown;
};
type MapParams = {
  query?: string;
  schoolId?: string;
  poiId?: string;
  focusPoiId?: string;
  toPoiId?: string;
  fromPoiId?: string;
  autoStart?: boolean;
  classroomOwner?: string;
  classroomVisit?: number;
};

export function GoogleMapsLikeScreen() {
  const navigation = useNavigation<MapNavigation>();
  const route = useRoute();
  const { school } = useSchool();
  const { user } = useAuth();
  const scope = usePersonalImportScope();
  const params = (route.params ?? {}) as MapParams;
  const signature = JSON.stringify([params.poiId, params.focusPoiId, params.toPoiId, params.fromPoiId, params.query, params.schoolId, params.classroomOwner, params.classroomVisit]);
  const linkedSchool = useRef({ id: school.id, signature, invalidated: false });
  if (linkedSchool.current.signature !== signature) {
    linkedSchool.current = { id: school.id, signature, invalidated: false };
  } else if (linkedSchool.current.id !== school.id) {
    linkedSchool.current.invalidated = true;
  }
  const wrongClassroomOwner = params.classroomOwner !== undefined &&
    (scope?.owner !== params.classroomOwner || scope?.schoolId !== params.schoolId);
  const schoolScopedParams: MapParams = linkedSchool.current.invalidated || wrongClassroomOwner ||
    (params.schoolId && params.schoolId !== school.id) ? {} : params;
  return (
    <CampusMapContent
      key={JSON.stringify([user?.uid, school.id, school.name, schoolScopedParams.classroomOwner, schoolScopedParams.classroomVisit])}
      schoolId={school.id}
      schoolName={school.name}
      navigation={navigation}
      params={schoolScopedParams}
    />
  );
}

function CampusMapContent({
  schoolId,
  schoolName,
  navigation,
  params,
}: {
  schoolId: string;
  schoolName?: string;
  navigation: MapNavigation;
  params: MapParams;
}) {
  const theme = useTheme();
  const publicSchoolId = toPublicSchoolId(schoolId) ?? schoolId;
  const mapSearchUrl = buildCampusMapSearchUrl(schoolName);
  const officialMapUrl = getOfficialCampusMapUrl(publicSchoolId);
  const bundled = hasBundledCampusPlaces(publicSchoolId);
  const webRef = useRef<WebView>(null);
  const scrollRef = useRef<ScrollView>(null);
  const mounted = useRef(true);
  const locationLock = useRef(false);
  const schoolIdRef = useRef(schoolId);
  schoolIdRef.current = schoolId;
  const linkedQuery = normalizeCampusClassroomQuery(params.query);
  const [query, setQuery] = useState(linkedQuery);
  useEffect(() => { setQuery(linkedQuery); }, [linkedQuery]);
  const [placeState, setPlaceState] = useState<PlaceState>(() => ({
    status: bundled ? 'ready' : 'loading',
    source: 'loading',
    locations: bundled ? toCampusMapPlaces(withProvidenceCampusPlaces(publicSchoolId, [])) : [],
  }));
  const [placeAttempt, setPlaceAttempt] = useState(0);
  const generation = useRef(0);
  const [category, setCategory] = useState<string>('all');
  const [nearbyOnly, setNearbyOnly] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const [originId, setOriginId] = useState<string | null | undefined>(undefined);
  const [ready, setReady] = useState(false);
  const [mapFailed, setMapFailed] = useState(false);
  const [mapAttempt, setMapAttempt] = useState(0);
  const [location, setLocation] = useState<MapCoordinate | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState('');
  const [locationDenied, setLocationDenied] = useState(false);
  // The shared top bar already offers 返回; only stand-alone stacks (guest) need their own.
  const topBarPresent = useAppTopBarPresent();
  const [directionsError, setDirectionsError] = useState('');
  const [officialMapError, setOfficialMapError] = useState('');
  const [sourceLinkError, setSourceLinkError] = useState('');
  const [sourceOpen, setSourceOpen] = useState(false);
  const [listFocusRequest, setListFocusRequest] = useState(0);
  const listY = useRef<number | null>(null);
  useEffect(() => {
    if (listFocusRequest && listY.current !== null)
      scrollRef.current?.scrollTo({ y: listY.current, animated: true });
  }, [listFocusRequest]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current += 1;
    };
  }, []);

  const retryPlaces = useCallback(() => {
    setPlaceState((previous) =>
      previous.status === 'ready'
        ? { ...previous, source: 'loading' }
        : { status: 'loading', source: 'loading', locations: [] },
    );
    setPlaceAttempt((value) => value + 1);
  }, []);

  useEffect(() => {
    const request = ++generation.current;
    void loadCampusMapPlaces(schoolId).then(
      (loaded) => {
        if (!mounted.current || request !== generation.current) return;
        setPlaceState({
          status: 'ready',
          source: 'ready',
          locations: mergeCampusMapPlaces(publicSchoolId, loaded),
        });
      },
      () => {
        if (!mounted.current || request !== generation.current) return;
        setPlaceState((previous) =>
          bundled
            ? {
                status: 'ready',
                source: 'error',
                locations: previous.locations.length
                  ? previous.locations
                  : toCampusMapPlaces(withProvidenceCampusPlaces(publicSchoolId, [])),
              }
            : { status: 'error', source: 'error', locations: [] },
        );
      },
    );
  }, [schoolId, publicSchoolId, placeAttempt, bundled]);

  const catalog = placeState.locations;
  const loading = placeState.status === 'loading';
  const loadError = placeState.status === 'error';
  const sourcePending = placeState.source === 'loading';
  const sourceFailed = placeState.source === 'error';
  const classroom = useMemo(() => params.classroomOwner && linkedQuery && query === linkedQuery
    ? resolveCampusClassroom({ schoolId, query, locations: catalog })
    : null, [params.classroomOwner, linkedQuery, query, schoolId, catalog]);
  const candidates = classroom?.matches ?? catalog;
  const selected = candidates.find((place) => place.id === selectedId);
  const selectedSourceUrl = selected ? providencePlaceSourceUrl(publicSchoolId, selected) : null;
  const origin = catalog.find((place) => place.id === (originId === undefined ? params.fromPoiId : originId));
  const missingDeepLink =
    !sourcePending &&
    selectedId !== null &&
    selectedId === (params.focusPoiId ?? params.toPoiId ?? params.poiId) &&
    !selected;
  const categories = useMemo(
    () => Array.from(new Set(catalog.map((place) => place.category))),
    [catalog],
  );
  const places = useMemo(() => {
    const matches = classroom ? [...classroom.matches] : catalog.filter(
      (place) =>
        (category === 'all' || place.category === category) &&
        locationMatchesSearch(place, query) &&
        (!nearbyOnly || !location || distanceMeters(location, place) <= 1000),
    );
    if (location) matches.sort((a, b) => distanceMeters(location, a) - distanceMeters(location, b));
    return matches;
  }, [query, category, catalog, location, nearbyOnly, classroom]);
  const visiblePlaces = useMemo(() => {
    const visible = new Map(places.map((place) => [place.id, place]));
    if (origin) visible.set(origin.id, origin);
    if (selected) visible.set(selected.id, selected);
    return [...visible.values()];
  }, [places, origin, selected]);
  const campusCenter = useMemo(() => centerOfCoordinates(catalog), [catalog]);
  const html = useMemo(
    () =>
      campusCenter
        ? buildCampusMapHtml(
            {
              background: theme.colors.bg,
              accent: theme.colors.accent,
              surface: theme.colors.surface,
              text: theme.colors.text,
            },
            theme.mode === 'dark',
            campusCenter,
          )
        : '',
    [theme, campusCenter],
  );
  const mapSource = useMemo(() => ({ html }), [html]);

  const post = useCallback((payload: object) => {
    const serialized = JSON.stringify(JSON.stringify(payload)).replace(/</g, '\\u003c');
    webRef.current?.injectJavaScript(
      `document.dispatchEvent(new MessageEvent('message',{data:${serialized}}));true;`,
    );
  }, []);

  useEffect(() => {
    const targetId = params.focusPoiId ?? params.toPoiId ?? params.poiId;
    setSelectedId(typeof targetId === 'string' ? targetId : null);
    setDirectionsError('');
    setSourceLinkError('');
  }, [params.focusPoiId, params.toPoiId, params.poiId]);

  useEffect(() => {
    setReady(false);
    setMapFailed(false);
  }, [html, mapAttempt]);

  useEffect(() => {
    if (!html || ready || mapFailed) return;
    const timeout = setTimeout(() => setMapFailed(true), 15000);
    return () => clearTimeout(timeout);
  }, [schoolId, ready, mapFailed, html, mapAttempt]);

  useEffect(() => {
    if (ready) post(mapPlacesPayload(visiblePlaces, selectedId));
  }, [ready, visiblePlaces, selectedId, post]);
  useEffect(() => {
    if (ready && selected) post({ type: 'focus', lat: selected.lat, lng: selected.lng });
  }, [ready, selected, post]);
  useEffect(() => {
    if (!ready) return;
    post(selected && origin && selected.id !== origin.id
      ? { type: 'route', start: { lat: origin.lat, lng: origin.lng }, end: { lat: selected.lat, lng: selected.lng } }
      : { type: 'clearRoute' });
  }, [ready, selected, origin, post]);
  useEffect(() => {
    if (ready) post(location ? { type: 'location', ...location } : { type: 'clearLocation' });
  }, [ready, location, post]);

  const locate = async () => {
    if (locationLock.current || !mounted.current) return;
    locationLock.current = true;
    setLocating(true);
    setLocationError('');
    setLocationDenied(false);
    setLocation(null);
    setNearbyOnly(false);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!mounted.current) return;
      if (permission.status !== 'granted') {
        setLocationDenied(true);
        return;
      }
      const result = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      if (mounted.current)
        setLocation({ lat: result.coords.latitude, lng: result.coords.longitude });
    } catch {
      if (mounted.current) setLocationError('請確認定位與網路已開啟，再試一次。');
    } finally {
      locationLock.current = false;
      if (mounted.current) setLocating(false);
    }
  };

  const openDirections = async () => {
    if (!selected || !mounted.current) return;
    setDirectionsError('');
    if (origin?.id === selected.id) {
      setDirectionsError('起點與終點不能相同，請從下方清單選擇另一個地點。');
      return;
    }
    try {
      await Linking.openURL(buildWalkingDirectionsUrl(selected, origin ?? location ?? undefined));
    } catch {
      if (mounted.current) setDirectionsError('無法開啟地圖服務，請確認網路連線後重試。');
    }
  };

  const openOfficialMap = async () => {
    if (!officialMapUrl) return;
    const actionSchoolId = schoolId;
    const actionUrl = officialMapUrl;
    setOfficialMapError('');
    try {
      await Linking.openURL(actionUrl);
    } catch {
      if (!mounted.current || schoolIdRef.current !== actionSchoolId) return;
      setOfficialMapError('無法開啟校方校區平面圖，請確認網路連線後重試。');
    }
  };

  const openSelectedSource = async () => {
    if (!selectedSourceUrl || !selected) return;
    const actionSchoolId = schoolId;
    const actionPlaceId = selected.id;
    const actionUrl = selectedSourceUrl;
    if (!mounted.current || selectedIdRef.current !== actionPlaceId) return;
    setSourceLinkError('');
    try {
      await Linking.openURL(actionUrl);
    } catch {
      if (
        !mounted.current ||
        schoolIdRef.current !== actionSchoolId ||
        selectedIdRef.current !== actionPlaceId
      ) {
        return;
      }
      setSourceLinkError('無法開啟地點來源，請確認網路連線後重試。');
    }
  };

  const officialPlanAction = officialMapUrl ? (
    <View>
      <QuietAction label="查看校方校區平面圖" onPress={() => void openOfficialMap()} />
      {officialMapError ? (
        <Text accessibilityRole="alert" style={{ ...theme.typography.bodySmall, color: theme.colors.danger }}>
          {officialMapError}
        </Text>
      ) : null}
    </View>
  ) : null;

  const textStyle = { ...theme.typography.bodySmall, color: theme.colors.muted };
  const clearSelection = () => {
    setSelectedId(null);
    setDirectionsError('');
    setSourceLinkError('');
  };

  const placeList = (
    <MapBlock
      title={classroom ? '課表教室對應的校園地點' : '地點清單'}
      // A count only while searching (DEVELOPMENT.md).
      subtitle={query.trim() ? `找到 ${places.length} 個地點` : undefined}
      list
    >
      {places.map((place) => (
        <PlaceRow
          key={place.id}
          title={place.name}
          selected={place.id === selectedId}
          subtitle={[
            place.category,
            place.building,
            isProvidencePendingVerification(publicSchoolId, place) ? '待確認' : null,
            location ? `直線距離 ${formatDistance(distanceMeters(location, place))}` : null,
          ].filter(Boolean).join(' · ')}
          onPress={() => {
            setSelectedId(place.id);
            setDirectionsError('');
            setSourceLinkError('');
          }}
        />
      ))}
    </MapBlock>
  );

  return (
    <AIDetailScreen
      scrollRef={scrollRef}
      testID="campus-map-screen"
      title="地圖"
      onBack={topBarPresent ? undefined : () => navigation.goBack?.()}
    >
      {loading ? (
        <MapBlock>
          <ActivityIndicator accessibilityLabel="讀取校園地點" color={theme.colors.accent} />
          {officialPlanAction}
        </MapBlock>
      ) : loadError ? (
        <MapBlock title="地點讀取失敗">
          <Text accessibilityRole="alert" style={textStyle}>
            請確認登入狀態與網路連線後重試。
          </Text>
          <AIButton label="重新讀取地點" onPress={retryPlaces} />
          {officialPlanAction}
        </MapBlock>
      ) : catalog.length === 0 ? (
        <MapBlock title="尚無這所學校的地點資料">
          {officialPlanAction}
          {mapSearchUrl ? (
            <>
              <QuietAction
                label={`在 Google 地圖搜尋${schoolName}`}
                onPress={() => {
                  if (!mounted.current) return;
                  setDirectionsError('');
                  void Linking.openURL(mapSearchUrl).catch(() => {
                    if (mounted.current)
                      setDirectionsError('無法開啟地圖服務，請確認網路連線後重試。');
                  });
                }}
              />
            </>
          ) : null}
          {directionsError ? (
            <Text accessibilityRole="alert" style={{ ...textStyle, color: theme.colors.danger }}>
              {directionsError}
            </Text>
          ) : null}
          <QuietAction label="重新讀取地點" onPress={retryPlaces} />
        </MapBlock>
      ) : (
        <>
          {sourceFailed && bundled ? (
            <MapBlock title="校方地點暫時無法同步">
              <Text accessibilityRole="alert" style={textStyle}>
                先顯示目前可用的靜宜地點，收藏與部分地點可能缺少。
              </Text>
              <QuietAction label="重新讀取地點資料" onPress={retryPlaces} />
              {officialPlanAction}
            </MapBlock>
          ) : null}
          {sourcePending && bundled ? (
            <MapBlock>
              <Text style={textStyle}>
                正在同步校方地點資料，已先顯示靜宜的預載地點。
              </Text>
              {officialPlanAction}
            </MapBlock>
          ) : null}
          {missingDeepLink ? (
            <MapBlock title="找不到連結指定的地點">
              <Text style={textStyle}>這個地點不在目前學校的資料中，請從下方清單重新選擇。</Text>
            </MapBlock>
          ) : null}
          <MapBlock>
            <TextInput
              accessibilityLabel="搜尋校園地點"
              placeholder="大樓、系所或設施名稱"
              placeholderTextColor={theme.colors.muted}
              value={query}
              onChangeText={(text) => {
                if (params.classroomOwner) clearSelection();
                setQuery(text);
              }}
              maxLength={120}
              returnKeyType="search"
              style={{
                ...theme.typography.body,
                minHeight: 48,
                color: theme.colors.text,
                padding: theme.space.sm,
                borderWidth: 1,
                borderColor: theme.colors.border,
                borderRadius: theme.radius.md,
              }}
            />
            {!classroom && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.xs }}>
              <MapChip label="全部" active={category === 'all'} onPress={() => setCategory('all')} />
              {categories.map((value) => (
                <MapChip
                  key={value}
                  label={value}
                  active={category === value}
                  onPress={() => setCategory(value)}
                />
              ))}
              {location ? (
                <MapChip
                  label="附近 1 公里"
                  active={nearbyOnly}
                  onPress={() => setNearbyOnly((value) => !value)}
                />
              ) : null}
            </View>}
          </MapBlock>
          {classroom && (
            places.length ? placeList : (
              <MapBlock>
                <Text accessibilityLiveRegion="polite" style={textStyle}>
                  {sourcePending ? '正在核對校園建築…' : '目前的校園地點找不到這間教室。可在上方改用大樓名稱搜尋。'}
                </Text>
              </MapBlock>
            )
          )}
          <MapBlock title="校區位置">
            <View
              style={{
                height: 280,
                overflow: 'hidden',
                borderRadius: theme.radius.md,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surfaceMuted,
              }}
            >
              {!mapFailed ? (
                <PuWebView
                  key={`${theme.mode}-${mapAttempt}`}
                  ref={webRef}
                  source={mapSource}
                  applicationNameForUserAgent="CampusOne/1.0 (+https://nuni.tw)"
                  testID="campus-map-webview"
                  accessibilityLabel="校區地圖；下方也提供地點清單"
                  style={{ flex: 1, backgroundColor: theme.colors.surfaceMuted }}
                  originWhitelist={['*']}
                  javaScriptEnabled
                  scrollEnabled={false}
                  onError={() => setMapFailed(true)}
                  onMessage={(event) => {
                    try {
                      const message = JSON.parse(event.nativeEvent.data) as {
                        type?: string;
                        id?: string;
                      };
                      if (message.type === 'ready') setReady(true);
                      if (message.type === 'error') setMapFailed(true);
                      if (
                        message.type === 'select' &&
                        message.id &&
                        places.some((place) => place.id === message.id)
                      ) {
                        setSelectedId(message.id);
                        setDirectionsError('');
                        setSourceLinkError('');
                      }
                    } catch {
                      /* Ignore unrelated WebView messages. */
                    }
                  }}
                />
              ) : (
                <View
                  style={{
                    flex: 1,
                    justifyContent: 'center',
                    padding: theme.space.lg,
                    gap: theme.space.sm,
                  }}
                >
                  <Text
                    accessibilityRole="alert"
                    style={{ ...theme.typography.h3, color: theme.colors.text }}
                  >
                    地圖無法載入，仍可選地點
                  </Text>
                  <QuietAction
                    label="從清單選擇"
                    onPress={() => setListFocusRequest((value) => value + 1)}
                  />
                  <QuietAction
                    label="重新載入地圖"
                    onPress={() => {
                      setReady(false);
                      setMapFailed(false);
                      setMapAttempt((attempt) => attempt + 1);
                    }}
                  />
                </View>
              )}
              {!ready && !mapFailed ? (
                <View
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    inset: 0,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <ActivityIndicator
                    accessibilityLabel="載入校區地圖"
                    color={theme.colors.accent}
                  />
                </View>
              ) : null}
            </View>
            {locationDenied ? (
              <View>
                <Text
                  accessibilityRole="alert"
                  style={{ ...theme.typography.h3, color: theme.colors.text }}
                >
                  尚未允許定位
                </Text>
                <QuietAction label="再次嘗試定位" onPress={() => void locate()} />
                <QuietAction
                  label="繼續搜尋地點"
                  onPress={() => {
                    setLocationDenied(false);
                    setListFocusRequest((value) => value + 1);
                  }}
                />
              </View>
            ) : (
              <QuietAction
                label={locating ? '正在取得位置' : '查看目前位置'}
                disabled={locating}
                onPress={() => void locate()}
              />
            )}
            {locationError ? (
              <View accessibilityRole="alert" style={{ gap: 4 }}>
                <Text style={{ ...theme.typography.h3, color: theme.colors.text }}>無法取得位置</Text>
                <Text style={textStyle}>{locationError}</Text>
              </View>
            ) : null}
            {!sourcePending && !sourceFailed ? officialPlanAction : null}
          </MapBlock>
          {selected ? (
            <View
              onLayout={(event) =>
                scrollRef.current?.scrollTo({ y: event.nativeEvent.layout.y, animated: false })
              }
            >
              <MapBlock title={selected.name} heading>
                <Text style={textStyle}>
                  {[
                    selected.category,
                    selected.building,
                    selected.floor ? `樓層：${selected.floor}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
                {selected.description ? (
                  <Text style={{ ...theme.typography.body, color: theme.colors.text }}>
                    {selected.description}
                  </Text>
                ) : null}
                {selected.facilities.length > 0 ? (
                  <Text style={textStyle}>設施：{selected.facilities.join('、')}</Text>
                ) : null}
                {location ? (
                  <Text style={textStyle}>
                    與目前位置直線相距約 {formatDistance(distanceMeters(location, selected))}。
                    {walkingEstimateLabel(distanceMeters(location, selected))}
                  </Text>
                ) : null}
                {origin && origin.id !== selected.id ? (
                  <Text style={textStyle}>
                    從{origin.name}出發；兩地直線距離約 {formatDistance(distanceMeters(origin, selected))}。
                    {walkingEstimateLabel(distanceMeters(origin, selected))}
                  </Text>
                ) : null}
                {isProvidencePendingVerification(publicSchoolId, selected) ? (
                  <Text style={{ ...textStyle, color: theme.colors.warning }}>位置待確認</Text>
                ) : null}
                <AIButton
                  label="規劃路線"
                  accessibilityHint="開啟 Google 地圖查看步行路線與所需時間"
                  onPress={() => void openDirections()}
                />
                {directionsError ? (
                  <Text
                    accessibilityRole="alert"
                    style={{ ...textStyle, color: theme.colors.danger }}
                  >
                    {directionsError}
                  </Text>
                ) : null}
                {sourceLinkError ? (
                  <Text
                    accessibilityRole="alert"
                    style={{ ...textStyle, color: theme.colors.danger }}
                  >
                    {sourceLinkError}
                  </Text>
                ) : null}
                <View>
                  {selectedSourceUrl ? (
                    <MapLinkRow label="查看地點來源" onPress={() => void openSelectedSource()} />
                  ) : null}
                  {hasOfficialProvidenceLibraryGuide(schoolId, selected) ? (
                    <MapLinkRow
                      label="查看校方樓層導覽"
                      onPress={() => safeNavigate(navigation, 'IndoorFloorMap', { poiId: 'pu-library' })}
                    />
                  ) : null}
                  <MapLinkRow
                    label={originId === selected.id ? '已設為起點' : '設為步行起點'}
                    onPress={() => {
                      setOriginId(selected.id);
                      setDirectionsError('');
                    }}
                  />
                  {origin ? (
                    <MapLinkRow
                      label="清除步行起點"
                      onPress={() => {
                        setOriginId(null);
                        setDirectionsError('');
                      }}
                    />
                  ) : null}
                  <MapLinkRow label="關閉地點資訊" neutral onPress={clearSelection} />
                </View>
              </MapBlock>
            </View>
          ) : null}
          {!classroom && (
            <View onLayout={(event) => { listY.current = event.nativeEvent.layout.y; }}>
              {placeList}
            </View>
          )}
          {!classroom && places.length === 0 ? (
            <MapBlock>
              <Text accessibilityRole="header" style={{ ...theme.typography.h3, color: theme.colors.text }}>
                找不到校園地點
              </Text>
              <QuietAction
                label="清除搜尋"
                onPress={() => {
                  setQuery('');
                  setCategory('all');
                  setNearbyOnly(false);
                }}
              />
            </MapBlock>
          ) : null}
          {bundled ? (
            <MapBlock>
              <QuietAction
                label={sourceOpen ? '收合地點來源' : '地點來源'}
                onPress={() => setSourceOpen((open) => !open)}
              />
              {sourceOpen ? (
              <>
              <Text style={textStyle}>
                預載目錄中的建築與設施位置取自 OpenStreetMap 貢獻者資料（查詢日期{' '}
                {PROVIDENCE_CAMPUS_SOURCE.retrievedAt}），並與校方校園地圖實境導覽交叉核對名稱。預載公車站牌取自臺中市公車站牌資料（快照{' '}
                {PROVIDENCE_CAMPUS_SOURCE.transitCatalogDate}）。步行分鐘是直線公尺 ÷ 每分鐘 80 公尺後四捨五入，不是導航路線時間。
              </Text>
              <QuietAction
                label="OpenStreetMap 著作權與授權"
                onPress={() => {
                  const actionSchoolId = schoolId;
                  void Linking.openURL(PROVIDENCE_CAMPUS_SOURCE.mapDataUrl).catch(() => {
                    if (!mounted.current || schoolIdRef.current !== actionSchoolId) return;
                    setDirectionsError('無法開啟地圖服務，請確認網路連線後重試。');
                  });
                }}
              />
              </>
              ) : null}
            </MapBlock>
          ) : null}
        </>
      )}
    </AIDetailScreen>
  );
}

// ── Flat campus-guide primitives (local to this screen) ─────────────────────

/** Hairline-separated section: label over content, no nested panel or tint. */
function MapBlock({
  title,
  subtitle,
  heading = false,
  list = false,
  children,
}: {
  title?: string;
  subtitle?: string;
  heading?: boolean;
  list?: boolean;
  children?: React.ReactNode;
}) {
  const theme = useTheme();
  return (
    <View
      style={{
        paddingHorizontal: theme.layout.screenHorizontalPadding,
        paddingTop: theme.space.lg,
        paddingBottom: theme.space.xs,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.separator,
      }}
    >
      {title ? (
        <Text
          accessibilityRole="header"
          style={
            heading
              ? { ...theme.typography.h2, color: theme.colors.text }
              : {
                  fontSize: 13,
                  fontWeight: '600',
                  letterSpacing: 0.4,
                  color: theme.colors.textSecondary,
                }
          }
        >
          {title}
        </Text>
      ) : null}
      {subtitle ? (
        <Text style={{ ...theme.typography.bodySmall, color: theme.colors.muted, marginTop: 2 }}>
          {subtitle}
        </Text>
      ) : null}
      <View style={{ gap: list ? 0 : theme.space.md, marginTop: title ? theme.space.sm : 0, alignItems: 'stretch' }}>
        {children}
      </View>
    </View>
  );
}

/** Filter chip: forest fill only when selected. */
function MapChip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={{
        minHeight: 44,
        justifyContent: 'center',
        paddingHorizontal: 14,
        borderRadius: theme.radius.md,
        borderWidth: 1,
        borderColor: active ? theme.colors.accent : theme.colors.border,
        backgroundColor: active ? theme.colors.accent : 'transparent',
      }}
    >
      <Text
        style={{
          fontSize: 14,
          fontWeight: active ? '700' : '400',
          color: active ? theme.colors.onAccent : theme.colors.text,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** Secondary action: a forest text action instead of another bordered button. */
function QuietAction({
  label,
  onPress,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={disabled ? { disabled: true } : undefined}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44,
        justifyContent: 'center',
        alignSelf: 'flex-start',
        opacity: disabled ? 0.5 : pressed ? 0.6 : 1,
      })}
    >
      <Text style={{ fontSize: 15, fontWeight: '600', color: theme.colors.accent }}>{label}</Text>
    </Pressable>
  );
}

/** Hairline-divided action row for place-level secondary actions. */
function MapLinkRow({
  label,
  onPress,
  neutral = false,
}: {
  label: string;
  onPress: () => void;
  neutral?: boolean;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 48,
        flexDirection: 'row',
        alignItems: 'center',
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.separator,
        backgroundColor: pressed ? theme.colors.surfaceMuted : 'transparent',
      })}
    >
      <Text
        style={{
          flex: 1,
          fontSize: 16,
          fontWeight: '600',
          color: neutral ? theme.colors.textSecondary : theme.colors.accent,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** Flat place result: title first, category/building/distance subordinate. */
function PlaceRow({
  title,
  subtitle,
  selected,
  onPress,
}: {
  title: string;
  subtitle: string;
  selected: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 56,
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 12,
        paddingLeft: selected ? 10 : 0,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.colors.separator,
        borderLeftWidth: selected ? 3 : 0,
        borderLeftColor: theme.colors.accent,
        backgroundColor: pressed ? theme.colors.surfaceMuted : 'transparent',
      })}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          numberOfLines={1}
          style={{ fontSize: 16, fontWeight: '600', color: theme.colors.text }}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text numberOfLines={1} style={{ fontSize: 13, marginTop: 2, color: theme.colors.muted }}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      <Text accessible={false} importantForAccessibility="no" style={{ fontSize: 18, color: theme.colors.muted, marginLeft: 8 }}>
        ›
      </Text>
    </Pressable>
  );
}
