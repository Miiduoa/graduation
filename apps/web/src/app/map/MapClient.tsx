'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import { useAuth } from '@/components/AuthGuard';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { useLocationHash } from '@/lib/useLocationHash';
import MapCanvas from './MapCanvas';
import { CampusTripPlanner } from './CampusTripPlanner';
import CampusSpatialExplorer from './CampusSpatialExplorer';
import OfficialEntranceReference from './OfficialEntranceReference';
import {
  clearDeviceMapFavorites,
  deviceMapFavoritesKey,
  readDeviceMapFavorites,
  setDeviceMapFavorite,
} from './deviceMapFavorites';
import {
  loadMapFavorites,
  loadMapLocations,
  setMapFavorite,
  walkingDirectionsUrl,
  appleWalkingDirectionsUrl,
  confirmedRoutePlace,
  distanceMeters,
  formatDistance,
  isUsableMapCoordinate,
  isSameWalkingPoint,
  type MapCoordinate,
  type MapLocation,
} from './mapService';
import { ACCOUNT_TERMS } from '@campus/shared/src/accountWork';
import styles from './map.module.css';
import { PublicNavigationTask, type PublicTaskPort } from './PublicNavigationTask';
import {
  hasBundledCampusPlaces,
  isBusStopLocation,
  isProvidencePendingVerification,
  locationMatchesSearch,
  PROVIDENCE_CAMPUS_SOURCE,
  PROVIDENCE_WALK_ORIGIN,
  providencePlaceSourceUrl,
  walkingEstimateLabel,
  withProvidenceCampusPlaces,
} from './providenceCampus';
import {
  buildCampusMapSearchUrl,
  getOfficialCampusMapUrl,
  hasOfficialProvidenceLibraryGuide,
  PROVIDENCE_LIBRARY_FLOOR_GUIDE_URL,
} from '@campus/shared/src/campusMapLookup';
import {
  MAX_CAMPUS_CLASSROOM_QUERY_LENGTH,
  campusPlaceNameMatchesQuery,
  normalizeCampusClassroomQuery,
  resolveCampusClassroom,
} from '@campus/shared/src/campusClassroomLookup';
import { ExternalMark } from '@/components/ExternalMark';

type MapProps = {
  publicTask?: PublicTaskPort;
  school: string;
  schoolName?: string;
  route?: string;
  planner?: boolean;
  focus?: string;
  query?: string;
};
type FavoritesState = { status: 'loading' | 'error' | 'ready'; ids: Set<string> };
type RouteDraft = { from: MapLocation | null; to: MapLocation | null };

// Distinct catalogue IDs can refer to the same outdoor marker (e.g. different floors).
// Do not offer a zero-distance walking route or infer an indoor connection.
function distinctWalkingPlaces(from: MapLocation, to: MapLocation): boolean {
  return from.id !== to.id && !isSameWalkingPoint(from, to);
}

export default function MapClient(props: MapProps) {
  const { user, loading, error } = useAuth();
  const platform = useOptionalNuniSession();
  const uid = !loading && !error ? user?.uid : undefined;
  const platformAccountId =
    !uid && platform?.session && !platform.loading && !platform.error && !platform.pendingLogout
      ? platform.session.platformAccountId
      : undefined;
  const authLoading = !uid && !platformAccountId && (loading || Boolean(platform?.loading));
  return (
    <MapContent
      key={JSON.stringify([
        props.school,
        props.route,
        props.planner,
        props.focus,
        normalizeCampusClassroomQuery(props.query),
        uid,
        platformAccountId,
        platformAccountId ? platform?.session?.context : undefined,
        authLoading,
        Boolean(error),
      ])}
      {...props}
      uid={uid}
      platformAccountId={platformAccountId}
      authLoading={authLoading}
    />
  );
}

function MapContent({
  publicTask,
  school,
  schoolName,
  route,
  planner,
  focus,
  query,
  uid,
  platformAccountId,
  authLoading,
}: MapProps & {
  uid?: string;
  platformAccountId?: string;
  authLoading: boolean;
}) {
  const canFavorite = Boolean(uid || platformAccountId);
  const hash = useLocationHash();
  // Only static public metadata uses the canonical ID. Remote locations,
  // favorites, and links retain the actual selected campus.
  const publicSchool = toPublicSchoolId(school) ?? school;
  const fallbackMapUrl = buildCampusMapSearchUrl(schoolName);
  const officialMapUrl = getOfficialCampusMapUrl(publicSchool);
  // 有內建地點的學校先直接顯示，外部來源只是補充；外部卡住或失敗都不擋住清單。
  const bundled = hasBundledCampusPlaces(publicSchool);
  const initialPlaces = () => ({
    status: bundled ? ('ready' as const) : ('loading' as const),
    source: 'loading' as const,
    locations: bundled ? withProvidenceCampusPlaces(publicSchool, []) : [],
  });
  const [placeState, setPlaceState] = useState<{
    status: 'loading' | 'error' | 'ready';
    source: 'loading' | 'error' | 'ready';
    locations: MapLocation[];
  }>(initialPlaces);
  const [placeAttempt, setPlaceAttempt] = useState(0);
  const { locations } = placeState;
  const loading = placeState.status === 'loading';
  const error = placeState.status === 'error';
  const sourcePending = placeState.source === 'loading';
  function retry() {
    setPlaceState((previous) =>
      previous.status === 'ready'
        ? { ...previous, source: 'loading' }
        : { status: 'loading', source: 'loading', locations: [] },
    );
    setPlaceAttempt((value) => value + 1);
  }
  useEffect(() => {
    let active = true;
    void loadMapLocations(school).then(
      (loaded) => {
        if (active)
          setPlaceState({
            status: 'ready',
            source: 'ready',
            locations: withProvidenceCampusPlaces(publicSchool, loaded),
          });
      },
      () => {
        if (!active) return;
        setPlaceState((previous) =>
          bundled
            ? { status: 'ready', source: 'error', locations: previous.locations.length ? previous.locations : withProvidenceCampusPlaces(publicSchool, []) }
            : { status: 'error', source: 'error', locations: [] },
        );
      },
    );
    return () => {
      active = false;
    };
  }, [school, publicSchool, placeAttempt, bundled]);
  const [category, setCategory] = useState('全部');
  const initialQuery = normalizeCampusClassroomQuery(query);
  const [search, setSearch] = useState(initialQuery);
  const [classroomRequest, setClassroomRequest] = useState(initialQuery);
  const [editingClassroom, setEditingClassroom] = useState(false);
  const [activeFocus, setActiveFocus] = useState(focus);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const routeHeadingRef = useRef<HTMLHeadingElement>(null);
  const routeHeadingFocusPending = useRef(false);
  const routeNoteId = useId();
  const detailNoteId = useId();
  const classroomNoteId = useId();
  const loginRouteNoteId = useId();
  const [selection, setSelection] = useState<MapLocation | '' | 'revoked' | null>(null);
  const [focusRevision, setFocusRevision] = useState(0);
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [nearbyOnly, setNearbyOnly] = useState(false);
  const [myLocation, setMyLocation] = useState<MapCoordinate | null>(null);
  const [positionStatus, setPositionStatus] = useState<'idle' | 'loading' | 'error' | 'cancelled'>('idle');
  const [positionError, setPositionError] = useState('');
  const [routeDraft, setRouteDraft] = useState<RouteDraft | null>(null);
  function clearRoute() {
    setRouteDraft({ from: null, to: null });
    // The dismiss button disappears; return keyboard focus to the next planning action.
    searchInputRef.current?.focus();
  }
  const [favorites, setFavorites] = useState<FavoritesState>({ status: 'loading', ids: new Set() });
  const [favoriteAttempt, setFavoriteAttempt] = useState(0);
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const mounted = useRef(false);
  const positionGeneration = useRef(0);
  const writing = useRef(false);
  const favoriteGeneration = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      favoriteGeneration.current += 1;
      positionGeneration.current += 1;
    };
  }, []);

  useEffect(() => {
    if (!uid && !platformAccountId) return;
    function reload() {
      const generation = ++favoriteGeneration.current;
      setFavorites({ status: 'loading', ids: new Set() });
      void Promise.resolve()
        .then(() => uid
          ? loadMapFavorites(uid, school)
          : readDeviceMapFavorites(platformAccountId!, school))
        .then(
          (ids) => {
            if (mounted.current && generation === favoriteGeneration.current)
              setFavorites({ status: 'ready', ids: new Set(ids) });
          },
          () => {
            if (mounted.current && generation === favoriteGeneration.current)
              setFavorites({ status: 'error', ids: new Set() });
          },
        );
    }
    reload();
    if (!platformAccountId) return;
    let key: string;
    try {
      key = deviceMapFavoritesKey(platformAccountId, school);
    } catch {
      // The read above presents an invalid scope as a recoverable favorites error.
      return;
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(key)) reload();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [uid, platformAccountId, school, favoriteAttempt]);

  // Resolve duplicate IDs against the full source before applying any filter.
  // Filtering or Map's last-write-wins would otherwise hide the ambiguity
  // and expose an arbitrary destination to the flat map or spatial explorer.
  const ambiguousPlaceIds = useMemo(() => {
    const seen = new Set<string>();
    const ambiguous = new Set<string>();
    for (const location of locations) {
      if (seen.has(location.id)) ambiguous.add(location.id);
      seen.add(location.id);
    }
    return ambiguous;
  }, [locations]);
  const categories = useMemo(
    () => ['全部', ...new Set(locations.filter((location) => !ambiguousPlaceIds.has(location.id))
      .map((location) => location.category))],
    [locations, ambiguousPlaceIds],
  );
  const classroom = useMemo(
    () => resolveCampusClassroom({ schoolId: school, query: search, locations }),
    [school, search, locations],
  );
  const classroomIds = useMemo(() => new Set(classroom.matches.map((place) => place.id)), [classroom]);
  const classroomLinkActive = !editingClassroom && Boolean(classroomRequest && search === classroomRequest);
  const correctedClassroomQuery = normalizeCampusClassroomQuery(search);
  function finishClassroomCorrection() {
    if (!correctedClassroomQuery) return;
    // A changed classroom request supersedes the old marker, including a URL focus.
    // An existing confirmed route is independent and must not be silently replaced.
    if (correctedClassroomQuery !== classroomRequest) {
      setActiveFocus(undefined);
      setSelection(null);
    }
    setClassroomRequest(correctedClassroomQuery);
    setSearch(correctedClassroomQuery);
    setEditingClassroom(false);
    searchInputRef.current?.focus();
  }
  function cancelClassroomCorrection() {
    setSearch(classroomRequest);
    setEditingClassroom(false);
    searchInputRef.current?.focus();
  }
  const favoriteFilter = onlyFavorites ? favorites : null;
  const filtered = useMemo(() => {
    const matched = locations.filter(
      (location) =>
        !ambiguousPlaceIds.has(location.id) &&
        (category === '全部' || location.category === category) &&
        (locationMatchesSearch(location, search) ||
          campusPlaceNameMatchesQuery(location.name, search) ||
          classroomIds.has(location.id)) &&
        (!favoriteFilter || (favoriteFilter.status === 'ready' && favoriteFilter.ids.has(location.id))) &&
        (!nearbyOnly || !myLocation || distanceMeters(myLocation, location) <= 1000),
    );
    if (myLocation)
      matched.sort((a, b) => distanceMeters(myLocation, a) - distanceMeters(myLocation, b));
    return matched;
  }, [locations, ambiguousPlaceIds, category, search, classroomIds, favoriteFilter, nearbyOnly, myLocation]);
  const focusedPlace = locations.find((location) => location.id === activeFocus);
  // Explicit selections (including closing a detail) and focus links take priority.
  // A missing explicit destination must not silently turn into another building.
  // A later source update can make a room ambiguous; derive this instead of retaining a guess.
  const classroomPlace = classroomLinkActive && classroom.status === 'matched'
    ? confirmedRoutePlace(locations, classroom.matches[0] ?? null) : null;
  const automaticClassroomId = placeState.source === 'ready' ? classroomPlace?.id : undefined;
  const automaticPlace = activeFocus ? focusedPlace : locations.find((location) => location.id === automaticClassroomId);
  const selected = useMemo(() => {
    if (selection === null) return confirmedRoutePlace(locations, automaticPlace ?? null);
    if (typeof selection !== 'object') return null;
    const current = confirmedRoutePlace(locations, selection);
    // The explicit focus revision is separate from refreshed source objects.
    return current && { ...current };
  }, [selection, locations, automaticPlace]);
  // Explicitly chosen markers must not silently move or reactivate after a source refresh.
  if (typeof selection === 'object' && selection !== null && !selected) setSelection('revoked');
  const selectedId = selected?.id;
  const deepLinkRoute = useMemo<[MapLocation, MapLocation] | null>(() => {
    // A shared route is not an explicit confirmation of provisional bundled markers.
    if (placeState.source !== 'ready') return null;
    // Link identities must match the published IDs exactly; never trim into another place.
    const ids = route?.split(',');
    if (!ids || ids.length !== 2 || ids[0] === ids[1] ||
        ids.some((id) => !id || id.trim() !== id || id === '.' || id === '..' || id.includes('/'))) return null;
    const from = confirmedRoutePlace(locations, locations.find((location) => location.id === ids[0]) ?? null);
    const to = confirmedRoutePlace(locations, locations.find((location) => location.id === ids[1]) ?? null);
    return from && to && distinctWalkingPlaces(from, to) ? [from, to] : null;
  }, [route, locations, placeState.source]);
  // A resolved shared route is editable just like a manually planned route.
  // Pending or invalid shared links must never supply an origin.
  const routeStart = routeDraft === null ? deepLinkRoute?.[0] ?? null : confirmedRoutePlace(locations, routeDraft.from);
  const routeEnd = confirmedRoutePlace(locations, routeDraft?.to ?? null);
  const routeNeedsConfirmation = Boolean(
    (routeDraft?.from && !routeStart) || (routeDraft?.to && !routeEnd),
  );
  const awaitingOrigin = !routeNeedsConfirmation && !routeStart && Boolean(routeEnd);
  const routeLocations = useMemo<[MapLocation, MapLocation] | null>(() => {
    if (routeDraft === null) return deepLinkRoute;
    return routeStart && routeEnd && distinctWalkingPlaces(routeStart, routeEnd) ? [routeStart, routeEnd] : null;
  }, [deepLinkRoute, routeDraft, routeStart, routeEnd]);
  // Keep the entrance reference with the confirmed destination while choosing
  // an origin as well as after completing the route. Selecting another marker
  // must not hide the destination's reference. The classroom card takes precedence.
  const routeDestination = routeLocations?.[1] ?? (awaitingOrigin ? routeEnd : null);
  const routeReferencePlace = placeState.source === 'ready' && routeDestination &&
    classroomPlace?.id !== routeDestination.id ? routeDestination : null;
  // Only an explicit action completing a route moves focus. Loading a shared
  // route or refreshing the catalogue must not interrupt keyboard navigation.
  useEffect(() => {
    if (!routeHeadingFocusPending.current) return;
    routeHeadingFocusPending.current = false;
    if (routeLocations) routeHeadingRef.current?.focus();
  }, [routeLocations]);
  const returnParams = new URLSearchParams({ schoolId: school });
  // Preserve the currently confirmed route, not the original link after a manual change.
  // Manual provisional markers must not become ID-only links across a login remount:
  // the published source may move or replace the same IDs before the user returns.
  // A pending source can still resolve an untouched deep link. Never serialize GPS.
  if (routeLocations && placeState.source === 'ready') {
    const ids = routeLocations.map((place) => place.id);
    if (ids.every((id) => id && id.trim() === id && !id.includes(',')))
      returnParams.set('route', ids.join(','));
  } else if (routeDraft === null && route && placeState.source !== 'ready') {
    // Official source failure is temporary. Keep an untouched deep-link route
    // in login return URLs so it can be restored if the source later recovers.
    returnParams.set('route', route);
  }
  // An untouched URL focus is a request, not a manual confirmation. A provisional
  // manual selection must not become an ID-only focus across a login remount.
  const returnFocus = selection === null
    ? activeFocus ?? (placeState.source === 'ready' ? selectedId : undefined)
    : placeState.source === 'ready' ? selectedId : undefined;
  if (returnFocus) returnParams.set('focus', returnFocus);
  const returnQuery = normalizeCampusClassroomQuery(search);
  if (returnQuery) returnParams.set('query', returnQuery);
  // Partial or revoked drafts cannot be represented by the two-ID route contract.
  const loginDiscardsRoute = Boolean((routeDraft?.from || routeDraft?.to) && !returnParams.has('route'));
  const returnUrl = encodeURIComponent(`/map?${returnParams}${hash}`);
  const platformLoginHref = `/login?returnUrl=${returnUrl}`;
  const schoolLoginHref = `/login?reconnect=school&returnUrl=${returnUrl}`;

  const pendingRoutePlaces = routeLocations?.filter((place) => isProvidencePendingVerification(publicSchool, place)) ?? [];
  const selectLocation = useCallback((location: MapLocation) => {
    setSelection({ ...location });
    setFocusRevision((revision) => revision + 1);
  }, [setSelection, setFocusRevision]);
  const walkFrom = myLocation ?? (bundled ? PROVIDENCE_WALK_ORIGIN : null);

  const walkFromGate = Boolean(walkFrom && !myLocation);
  // `selected` is the unique current-source marker; an ID lookup on the
  // full list would pick the first duplicate instead of the confirmed place.
  const mapLocations = useMemo(() => [
    ...new Map(
      [
        ...filtered,
        ...(routeLocations ?? []),
        ...(routeStart ? [routeStart] : []),
        ...(routeEnd ? [routeEnd] : []),
        ...(selected ? [selected] : []),
      ].map((location) => [location.id, location] as const),
    ).values(),
  ], [filtered, routeLocations, routeStart, routeEnd, selected]);

  const canChooseClassroomOrigin = placeState.source === 'ready' &&
    !routeStart && !routeEnd && !routeNeedsConfirmation && (!route || routeDraft !== null);

  function classroomDestinationWithOrigin(candidate: MapLocation) {
    if (!classroomLinkActive || placeState.source !== 'ready' || !routeStart ||
        routeNeedsConfirmation || !classroomIds.has(candidate.id) || routeStart.id === candidate.id) return null;
    const destination = confirmedRoutePlace(locations, candidate);
    if (!destination || !distinctWalkingPlaces(routeStart, destination)) return null;
    if (classroom.status === 'ambiguous' &&
        (typeof selection !== 'object' || selection === null || selected?.id !== destination.id)) return null;
    return { from: routeStart, to: destination };
  }

  function chooseClassroomDestination(candidate: MapLocation) {
    const endpoints = classroomDestinationWithOrigin(candidate);
    if (!endpoints) return;
    routeHeadingFocusPending.current = true;
    setRouteDraft({ from: { ...endpoints.from }, to: { ...endpoints.to } });
    setNotice('');
  }

  function chooseClassroomOrigin(candidate: MapLocation) {
    if (!classroomLinkActive || !canChooseClassroomOrigin || !classroomIds.has(candidate.id)) return;
    const destination = confirmedRoutePlace(locations, candidate);
    if (!destination) return;
    // Ambiguous results require an explicit selection, not a focused deep link.
    if (classroom.status === 'ambiguous' &&
        (typeof selection !== 'object' || selection === null || selected?.id !== destination.id)) return;
    setRouteDraft({ from: null, to: { ...destination } });
    selectLocation(destination);
    setSearch('');
    setCategory('全部');
    setNearbyOnly(false);
    setOnlyFavorites(false);
    setNotice('');
    searchInputRef.current?.focus();
  }

  function cancelLocate() {
    // getCurrentPosition has no cancellation handle. Revoke its callbacks instead;
    // a late fix must not change the map or become a navigation origin.
    positionGeneration.current += 1;
    setPositionStatus('cancelled');
    setPositionError('');
  }

  function locate() {
    const request = ++positionGeneration.current;
    setMyLocation(null);
    // A distance filter cannot stay active without a current position.
    setNearbyOnly(false);
    setPositionError('');
    // A request may settle only once, even if the browser throws after registering callbacks.
    function finishRequest() {
      if (!mounted.current || request !== positionGeneration.current) return false;
      positionGeneration.current += 1;
      return true;
    }
    try {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        setPositionStatus('error');
        setPositionError('此瀏覽器無法取得位置。你仍可從地點列表指定步行起點。');
        return;
      }
      setPositionStatus('loading');
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          if (!finishRequest()) return;

          if (!isUsableMapCoordinate({ lat: coords.latitude, lng: coords.longitude })) {

            setPositionStatus('error');
            setPositionError('定位結果無效，請重新取得位置。');
            return;
          }

          // Building-level navigation needs a reasonably precise fix. This is a
          // product cutoff, not a guarantee that a reported fix is correct.
          if (!Number.isFinite(coords.accuracy) || coords.accuracy < 0 || coords.accuracy > 100) {
            setPositionStatus('error');
            setPositionError('定位精度不足（需在 100 公尺內），請到空曠處重新定位，或手動選擇起點。');
            return;
          }

          setMyLocation({ lat: coords.latitude, lng: coords.longitude });
          setPositionStatus('idle');
        },
        (positionError) => {
          if (!finishRequest()) return;
          setPositionStatus('error');
          setPositionError(
            positionError.code === 1
              ? '未取得位置權限。你仍可從地點列表指定步行起點。'
              : '目前無法取得位置，請確認定位與網路後再試一次。',
          );
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
      );
    } catch {
      if (!finishRequest()) return;
      setPositionStatus('error');
      setPositionError('目前無法取得位置，請確認定位與網路後再試一次。');
    }
  }

  async function toggleFavorite(location: MapLocation) {
    if (!canFavorite || favorites.status !== 'ready' || writing.current) return;
    writing.current = true;
    setPending(location.id);
    setNotice('');
    const saved = !favorites.ids.has(location.id);
    try {
      const deviceIds = platformAccountId
        ? await setDeviceMapFavorite(platformAccountId, school, location.id, saved, () => mounted.current)
        : undefined;
      if (uid) await setMapFavorite(uid, school, location, saved, () => mounted.current);
      if (!mounted.current) return;
      setFavorites((previous) => {
        const ids = new Set(deviceIds ?? previous.ids);
        if (!deviceIds) {
          if (saved) ids.add(location.id);
          else ids.delete(location.id);
        }
        return { status: 'ready', ids };
      });
      setNotice(saved ? `已收藏「${location.name}」` : `已取消收藏「${location.name}」`);
    } catch {
      if (!mounted.current) return;
      // A lost response is not proof that the write failed. Reload before another change.
      setFavorites({ status: 'error', ids: new Set() });
      setNotice('無法確認收藏結果，請重新讀取收藏後再試。');
    } finally {
      writing.current = false;
      if (mounted.current) setPending(null);
    }
  }

  async function clearDeviceFavorites() {
    if (!platformAccountId || writing.current) return;
    if (!window.confirm(`清除此 ${ACCOUNT_TERMS.platformAccount}在這個瀏覽器的${schoolName ?? '本校'}地點收藏？`)) return;
    writing.current = true;
    setPending('clear');
    setNotice('');
    try {
      await clearDeviceMapFavorites(platformAccountId, school, () => mounted.current);
      if (!mounted.current) return;
      setFavorites({ status: 'ready', ids: new Set() });
      setOnlyFavorites(false);
      setNotice('已清除此裝置的本校地點收藏。');
    } catch {
      if (!mounted.current) return;
      setFavorites({ status: 'error', ids: new Set() });
      setNotice('無法清除收藏，請確認瀏覽器允許儲存資料後再試。');
    } finally {
      writing.current = false;
      if (mounted.current) setPending(null);
    }
  }

  const mapUrl = `/map?schoolId=${encodeURIComponent(school)}`;
  const plannerUrl = `${mapUrl}&planner=1`;
  const mapServices = (
    <>
      <Link className="btn" href={plannerUrl}>規劃行程</Link>
      <Link className="btn" href={`/map/accessibility?schoolId=${encodeURIComponent(school)}`}>無障礙設施</Link>
    </>
  );
  if (planner) {
    return (
      <CampusTripPlanner
        locations={locations}
        ambiguousIds={ambiguousPlaceIds}
        initialDestination={focus}
        schoolName={schoolName}
        mapUrl={mapUrl}
        status={placeState.source}
        onRetry={retry}
      />
    );
  }

  if (loading)
    return (
      <div className="card" role="status">
        正在載入校園地點…（最多約 8 秒，讀不到會提示並可重試）
        {initialQuery && <p>待確認的教室：{initialQuery}</p>}
      </div>
    );
  if (error)
    return (
      <div className={`card ${styles.state}`} role="alert">
        <h2>暫時無法取得校園地點</h2>
        {initialQuery && <p>待確認的教室：{initialQuery}</p>}
        <p>地點資料連線逾時或失敗，請檢查網路後重新載入。確認地點資料後，就能搜尋設施與開啟導航。</p>
        <div className={styles.actions}>
          <button className="btn" onClick={retry}>
            重新載入地點
          </button>
          {mapServices}
          {officialMapUrl && (
            <a className="btn" href={officialMapUrl} target="_blank" rel="noopener noreferrer">
              查看校方校區平面圖<ExternalMark glyph={false} />
            </a>
          )}
        </div>
      </div>
    );
  if (!locations.length)
    return (
      <div className={`card ${styles.state}`}>
        <h2>尚無這所學校的地點資料</h2>
        {initialQuery && <p>待確認的教室：{initialQuery}</p>}
        <div className={styles.actions}>
          {mapServices}
          {officialMapUrl && (
            <a className="btn" href={officialMapUrl} target="_blank" rel="noopener noreferrer">
              查看校方校區平面圖<ExternalMark glyph={false} />
            </a>
          )}
          {fallbackMapUrl && (
            <a className="btn" href={fallbackMapUrl} target="_blank" rel="noopener noreferrer">
              在 Google 地圖搜尋{schoolName}<ExternalMark />
            </a>
          )}
        </div>
        {officialMapUrl && (
          <p>校方發布的平面圖可用來核對校舍位置，不代表已有可用於程式導航的建築座標。</p>
        )}
        {fallbackMapUrl && (
          <p>第三方地圖搜尋的地點及路線仍需核對，不能視為校方已發布的資料。</p>
        )}
      </div>
    );

  return (
    <div className={`pageStack ${styles.page}`} data-map-first-screen="true">
      {publicTask && publicTask.schoolId === school && <PublicNavigationTask port={publicTask} />}
      {routeNeedsConfirmation && (
        <div className={styles.notice}>
          <p role="status">原先選擇的地點已變更或無法確認，請重新選擇起點及終點。</p>
          <button className="btn" onClick={clearRoute}>
            清除待確認路線
          </button>
        </div>
      )}
      {routeStart && !routeLocations && !routeNeedsConfirmation && (
        <div className={styles.notice}>
          <p role="status">已設定「{routeStart.name}」為起點。請選擇其他地點，再按「設為終點」。</p>
          <button className="btn" onClick={clearRoute}>
            取消起點
          </button>
        </div>
      )}
      {awaitingOrigin && routeEnd && (
        <section className={styles.notice} aria-label="已選擇步行終點">
          <p role="status">已設定「{routeEnd.name}」為終點。請選擇其他地點，再按「設為起點」。</p>
          {placeState.source === 'ready' && (
            <>
              <p id={routeNoteId}>
                也可以直接在地圖服務選擇起點；不會使用 nuni 先前取得的定位。
                終點為地點標記，並非已核實的入口或室內教室；實際路線由第三方地圖規劃。
                {isProvidencePendingVerification(publicSchool, routeEnd) && (
                  <strong>這個地點只有單一資料來源，位置待再次確認。</strong>
                )}
              </p>
              <div className={styles.actions}>
                <a className="btn primary" href={walkingDirectionsUrl(routeEnd)}
                  aria-describedby={routeNoteId} target="_blank" rel="noopener noreferrer">
                  在 Google 地圖選擇起點<ExternalMark glyph={false} />
                </a>
                <a className="btn" href={appleWalkingDirectionsUrl(routeEnd)}
                  aria-describedby={routeNoteId} target="_blank" rel="noopener noreferrer">
                  在 Apple 地圖選擇起點<ExternalMark glyph={false} />
                </a>
              </div>
              {routeReferencePlace && (
                <OfficialEntranceReference schoolId={publicSchool} location={routeReferencePlace} locations={locations} />
              )}
            </>
          )}
          <button className="btn" type="button" onClick={clearRoute}>
            取消終點
          </button>
        </section>
      )}
      {placeState.source !== 'ready' && route && routeDraft === null && (
        <div className={styles.notice}>
          <p role="status">{sourcePending
            ? '正在確認連結的起點與終點，確認後才會提供步行導航。'
            : '暫時無法確認連結的起點與終點，請重新讀取地點資料，或清除路線後手動選擇。'}</p>
          <button className="btn" type="button" onClick={clearRoute}>
            清除路線
          </button>
        </div>
      )}
      {routeLocations && (
        <section className={`card ${styles.route}`} aria-label="步行導航">
          <div>
            <p className={styles.eyebrow}>前往目的地</p>
            <h2 ref={routeHeadingRef} tabIndex={-1} aria-live="polite" aria-atomic="true">
              {routeLocations[0].name} → {routeLocations[1].name}
            </h2>
            <p>
              兩地直線距離約 {formatDistance(distanceMeters(routeLocations[0], routeLocations[1]))}；
              nuni 目前僅提供起終點預覽；實際步行路線與時間由外部地圖服務規劃。
            </p>
            <p id={routeNoteId}>
              起點與終點均為地點標記，不代表已核實的建築入口、可通行道路或無障礙動線。
              {placeState.source !== 'ready' && (
                <strong>校方地點資料尚未同步完成；若登入或重新連結帳號，需重新選擇路線。</strong>
              )}
              {pendingRoutePlaces.length > 0 && (
                <strong>「{pendingRoutePlaces.map((place) => place.name).join('」、「')}」只有單一資料來源，位置待再次確認。</strong>
              )}
            </p>
            {routeReferencePlace && (
              <OfficialEntranceReference schoolId={publicSchool} location={routeReferencePlace} locations={locations} />
            )}
          </div>
          <div className={styles.actions}>
            <a
              className="btn primary"
              href={walkingDirectionsUrl(routeLocations[1], routeLocations[0])}
              aria-describedby={routeNoteId}
              target="_blank"
              rel="noopener noreferrer"
            >
              開啟步行導航<ExternalMark glyph={false} />
            </a>
            <a
              className="btn"
              href={appleWalkingDirectionsUrl(routeLocations[1], routeLocations[0])}
              aria-describedby={routeNoteId}
              target="_blank"
              rel="noopener noreferrer"
            >
              使用 Apple 地圖規劃路線<ExternalMark glyph={false} />
            </a>
            <button
              className="btn"
              type="button"
              onClick={() => setRouteDraft({ from: { ...routeLocations[1] }, to: { ...routeLocations[0] } })}
            >
              交換起點與終點
            </button>
            <button className="btn" onClick={clearRoute}>
              清除路線
            </button>
          </div>
        </section>
      )}
      <div className={styles.toolbar}>
        <div className={styles.actions}>{mapServices}</div>
        <div className={styles.searchRow}>
          <label className={styles.search}>
            <span className={styles.searchLabel}>搜尋地點</span>
            <input
              className="input"
              type="search"
              ref={searchInputRef}
              aria-label="搜尋地點"
              placeholder="宿舍、影印或公車"
              value={search}
              maxLength={MAX_CAMPUS_CLASSROOM_QUERY_LENGTH}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (editingClassroom && event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  finishClassroomCorrection();
                }
              }}
            />
          </label>
          <button
            className="btn"
            type="button"
            onClick={positionStatus === 'loading' ? cancelLocate : locate}
            aria-label={positionStatus === 'loading' ? '取消定位' : myLocation ? '更新我的位置' : '查看我的位置'}
          >
            {positionStatus === 'loading' ? '取消定位' : myLocation ? '更新定位' : '定位'}
          </button>
        </div>
        {editingClassroom && (
          <div className={styles.notice}>
            <p role="status">輸入正確的教室名稱，再確認以重新查詢教室位置。</p>
            <div className={styles.actions}>
              <button className="btn primary" type="button" disabled={!correctedClassroomQuery} onClick={finishClassroomCorrection}>
                確認教室名稱
              </button>
              <button className="btn" type="button" onClick={cancelClassroomCorrection}>取消修改教室</button>
            </div>
          </div>
        )}
        {positionStatus === 'loading' && <p className={styles.note} role="status">正在取得位置，你也可以取消等待並手動選擇起點。</p>}
        {positionStatus === 'cancelled' && <p className={styles.note} role="status">已停止等待定位。你仍可從地點列表指定步行起點。</p>}
        {positionError && <p className={styles.notice} role="alert">{positionError}</p>}
        {myLocation && (
          <p className={styles.note} role="status">
            已定位，地點依直線距離由近到遠排序；校園步道與路口請以實際路線為準。
          </p>
        )}
      </div>
      {classroomLinkActive && (
        <section className={`card ${styles.classroom}`} aria-label="教室定位結果">
          <p className={styles.eyebrow}>課表教室</p>
          <h2>{classroomRequest}</h2>
          {sourcePending ? (
            <p role="status">正在確認地點資料，尚未確認這間教室的位置。</p>
          ) : placeState.source === 'error' ? (
            <p role="status">暫時無法確認這間教室的位置，請重新讀取地點資料或核對校方地圖。</p>
          ) : classroom.status === 'matched' && classroomPlace ? <>
            <p>可對應「{classroomPlace.name}」的位置。抵達後請依課表與現場標示確認教室。</p>
            <p id={classroomNoteId}>
              導航終點是建築地點標記，並非已核實的入口或室內教室；路線由第三方地圖規劃，起點由地圖服務確認。
              {isProvidencePendingVerification(publicSchool, classroomPlace) && (
                <strong>這個地點只有單一資料來源，位置待再次確認。</strong>
              )}
            </p>
            <div className={styles.actions}>
              <a className="btn primary" href={walkingDirectionsUrl(classroomPlace)}
                aria-describedby={classroomNoteId} target="_blank" rel="noopener noreferrer">
                使用 Google 地圖前往{classroomPlace.name}<ExternalMark glyph={false} />
              </a>
              <a className="btn" href={appleWalkingDirectionsUrl(classroomPlace)}
                aria-describedby={classroomNoteId} target="_blank" rel="noopener noreferrer">
                使用 Apple 地圖前往{classroomPlace.name}<ExternalMark glyph={false} />
              </a>
              {canChooseClassroomOrigin && (
                <button className="btn" type="button" aria-describedby={classroomNoteId}
                  onClick={() => chooseClassroomOrigin(classroomPlace)}>
                  選擇步行起點
                </button>
              )}
              {classroomDestinationWithOrigin(classroomPlace) && (
                <button className="btn" type="button" aria-describedby={classroomNoteId}
                  onClick={() => chooseClassroomDestination(classroomPlace)}>
                  將{classroomPlace.name}設為終點
                </button>
              )}
              {selected?.id !== classroomPlace.id && (
                <button className="btn" type="button" onClick={() => selectLocation(classroomPlace)}>
                  定位{classroomPlace.name}
                </button>
              )}
            </div>
            <OfficialEntranceReference schoolId={publicSchool} location={classroomPlace} locations={locations} />
          </> : classroom.status === 'ambiguous' ? <>
            <p>有多個相符地點，請核對位置後選擇。</p>
            <p id={classroomNoteId}>候選地點是建築標記，並非已核實的入口或室內教室；路線由第三方地圖規劃。</p>
            <ul className={styles.classroomCandidates}>
              {classroom.matches.map((place, index) => (
                <li key={place.id}>
                  <button className="btn" type="button" onClick={() => selectLocation(place)}>
                    選擇候選 {index + 1}：{place.name}
                  </button>
                  <p>{[place.description, place.building, place.floor && `樓層：${place.floor}`].filter(Boolean).join(' · ')}</p>
                  <small>座標 {place.lat.toFixed(5)}, {place.lng.toFixed(5)}</small>
                  {canChooseClassroomOrigin && typeof selection === 'object' && selection !== null &&
                    selected?.id === place.id && (
                    <button className="btn" type="button" aria-describedby={classroomNoteId}
                      onClick={() => chooseClassroomOrigin(place)}>
                      選擇步行起點
                    </button>
                  )}
                  {classroomDestinationWithOrigin(place) && (
                    <button className="btn" type="button" aria-describedby={classroomNoteId}
                      onClick={() => chooseClassroomDestination(place)}>
                      將{place.name}設為終點
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </> : (
            <p>目前地點資料無法確認這間教室的位置。請改用建築全名搜尋，或核對校方地圖。</p>
          )}

          {/* A building match is not proof of the intended room. Keep correction
              and the school's own map available even after a successful match. */}
          {!sourcePending && (
            <div className={styles.actions}>
              <button className="btn" type="button" onClick={() => {
                setEditingClassroom(true);
                searchInputRef.current?.focus();
                searchInputRef.current?.select();
              }}>
                修改教室名稱
              </button>
              {officialMapUrl && (
                <a className="btn" href={officialMapUrl} target="_blank" rel="noopener noreferrer">核對校方地圖<ExternalMark glyph={false} /></a>
              )}
            </div>
          )}
        </section>
      )}
      {ambiguousPlaceIds.size > 0 && (
        <p className={styles.notice} role="status">
          有 {ambiguousPlaceIds.size} 個地點識別碼重複，暫不顯示這些地點於地圖及列表，請核對校方資料。
        </p>
      )}
      <MapCanvas
        schoolName={schoolName}
        locations={mapLocations}
        selected={selected}
        route={routeLocations}
        myLocation={myLocation}
        focusRevision={focusRevision}
        onSelect={selectLocation}
      />
      {placeState.source === 'error' && (
        <div className={styles.notice} role="alert">
          <p>校方地點暫時無法同步，先顯示目前可用的靜宜地點，收藏與部分地點可能缺少。</p>
          <button className="btn" onClick={retry}>
            重新讀取地點資料
          </button>
        </div>
      )}
      {sourcePending && bundled && (
        <p className={styles.note} role="status">
          正在同步校方地點資料，已先顯示靜宜的預載地點。
        </p>
      )}
      {placeState.source === 'ready' && route && !deepLinkRoute && routeDraft === null && (
        <div className={styles.notice}>
          <p role="status">
            這個連結的起點或終點已不在目前地點資料中，或無法確認兩個不同的有效位置。請從下方列表重新選擇。
          </p>
          <button className="btn" type="button" onClick={clearRoute}>
            清除路線
          </button>
        </div>
      )}
      {selection === 'revoked' && (
        <p className={styles.notice} role="status">
          先前選擇的地點已變更或無法唯一確認，已停用地點導航。請重新選擇地點。
        </p>
      )}
      {!sourcePending && activeFocus && selection === null && !selected && (
        <div className={styles.notice}>
          <p role="status">
            {ambiguousPlaceIds.has(activeFocus)
              ? '連結指定的地點識別碼重複，無法確認位置。'
              : '找不到連結指定的地點，請搜尋地點名稱。'}
          </p>
          <button className="btn" type="button" onClick={() => {
            setSelection('');
            searchInputRef.current?.focus();
          }}>
            清除連結地點
          </button>
        </div>
      )}
      {bundled && (
        <section className={`card ${styles.source}`} aria-label="地圖資料來源">
          <details>
            <summary>靜宜地圖資料來源與步行分鐘算法</summary>
            <p>
              預載目錄中的建築與設施位置取自{' '}
              <a href={PROVIDENCE_CAMPUS_SOURCE.mapDataUrl} target="_blank" rel="noopener noreferrer">
                OpenStreetMap 貢獻者資料<ExternalMark glyph={false} />
              </a>
              （查詢日期 {PROVIDENCE_CAMPUS_SOURCE.retrievedAt}），並與{' '}
              <a href={PROVIDENCE_CAMPUS_SOURCE.officialCampusTourUrl} target="_blank" rel="noopener noreferrer">
                校方校園地圖實境導覽<ExternalMark glyph={false} />
              </a>
              交叉核對名稱；底圖上也保留 OpenStreetMap 署名。宿舍與影印只掛在已核對建築；宿舍衛浴／盥洗僅供住宿生、訪客可否使用尚未核實，未另放已核對的公共廁所座標。
              預載公車站牌取自{' '}
              <a href={PROVIDENCE_CAMPUS_SOURCE.transitDatasetUrl} target="_blank" rel="noopener noreferrer">
                臺中市公車站牌資料<ExternalMark glyph={false} />
              </a>
              （快照 {PROVIDENCE_CAMPUS_SOURCE.transitCatalogDate}）。點公車站可到公車頁看即時到站；
              出入口目前只有一筆標記、名稱待補，其他學校的地點待補，不會先用靜宜資料代替。
              步行分鐘是直線公尺 ÷ 每分鐘 80 公尺後四捨五入，不是導航路線時間。
            </p>
          </details>
        </section>
      )}
      <div className={styles.tools}>
        <CampusSpatialExplorer
          school={school}
          locations={mapLocations}
          sourceLocations={locations}
          selected={selected}
          mapRoute={routeLocations}
          onSelect={selectLocation}
        />
        {officialMapUrl && (
          <a className="btn" href={officialMapUrl} target="_blank" rel="noopener noreferrer">
            校方校區平面圖<ExternalMark glyph={false} />
          </a>
        )}
        <button
          className="btn"
          onClick={() => {
            setSelection('');
            setEditingClassroom(false);
            setSearch('');
            setCategory('全部');
            setNearbyOnly(false);
            setOnlyFavorites(false);
          }}
        >
          看整個校園
        </button>
        <button
          className="btn"
          aria-pressed={nearbyOnly}
          disabled={!myLocation}
          onClick={() => setNearbyOnly((value) => !value)}
        >
          附近 1 公里
        </button>
        {canFavorite && (
          <button
            className="btn"
            aria-pressed={onlyFavorites}
            disabled={favorites.status !== 'ready'}
            onClick={() => setOnlyFavorites((value) => !value)}
          >
            只看收藏
          </button>
        )}
      </div>
      <div className={styles.categories} aria-label="地點分類">
        {categories.map((value) => (
          <button
            key={value}
            className={category === value ? styles.active : ''}
            aria-pressed={category === value}
            onClick={() => setCategory(value)}
          >
            {value}
          </button>
        ))}
      </div>
      {selected && (
        <section key={selected.id} className={`card ${styles.detail}`} aria-label="地點詳情">
          <div>
            <p className={styles.eyebrow}>{selected.category}</p>
            <h2>{selected.name}</h2>
            <p id={detailNoteId} className={styles.navigationNote}>
              導航目的地為地點標記，並非已核實的校舍入口或室內教室；請依現場指標確認。從目前位置導航時，起點由地圖服務確認。
              {isProvidencePendingVerification(publicSchool, selected) && (
                <strong>這個地點目前只有單一資料來源，位置待再次確認，先不要把它當成已核對的導航點。</strong>
              )}
            </p>
            <div className={styles.actions}>
              <a
                className="btn"
                aria-describedby={detailNoteId}
                href={walkingDirectionsUrl(selected)}
                target="_blank"
                rel="noopener noreferrer"
              >
                從目前位置導航<ExternalMark glyph={false} />
              </a>
              <a
                className="btn"
                aria-describedby={detailNoteId}
                href={appleWalkingDirectionsUrl(selected)}
                target="_blank"
                rel="noopener noreferrer"
              >
                使用 Apple 地圖從目前位置導航<ExternalMark glyph={false} />
              </a>
            </div>
            {selected.description && <p>{selected.description}</p>}
            {(selected.building || selected.floor) && (
              <p>{[selected.building, selected.floor && `樓層：${selected.floor}`].filter(Boolean).join(' · ')}</p>
            )}
            {Boolean(selected.facilities?.length) && (
              <p>提供設施：{selected.facilities!.join('、')}</p>
            )}
            {/* Keep one reference per building when a classroom or route card already presents it. */}
            {!(placeState.source === 'ready' &&
              (classroomPlace?.id === selected.id || routeReferencePlace?.id === selected.id)) && (
              <OfficialEntranceReference schoolId={publicSchool} location={selected} locations={locations} />
            )}
            {walkFrom && (
              <p>
                {walkFromGate
                  ? `從校園出入口（OpenStreetMap 閘門標記）直線約 ${formatDistance(distanceMeters(walkFrom, selected))}；`
                  : `距離我的位置約 ${formatDistance(distanceMeters(walkFrom, selected))}（直線距離）；`}
                {walkingEstimateLabel(distanceMeters(walkFrom, selected))}
              </p>
            )}
            {((awaitingOrigin && routeEnd && !distinctWalkingPlaces(routeEnd, selected)) ||
              (routeStart && !routeNeedsConfirmation && !distinctWalkingPlaces(routeStart, selected))) && (
              <p className={styles.note}>起點與終點必須為不同位置；同一座標不代表已核實的室內動線。</p>
            )}
            <div className={styles.actions}>
              {placeState.source === 'ready' && <Link className="btn" href={`${plannerUrl}&focus=${encodeURIComponent(selected.id)}`}>
                規劃前往{selected.name}的行程
              </Link>}
              {isBusStopLocation(selected) && (
                <Link className="btn primary" href={`/bus?schoolId=${encodeURIComponent(school)}`}>
                  查看即時到站
                </Link>
              )}
              {providencePlaceSourceUrl(publicSchool, selected) && (
                <a
                  className="btn"
                  href={providencePlaceSourceUrl(publicSchool, selected)!}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  查看地點來源<ExternalMark />
                </a>
              )}
              {hasOfficialProvidenceLibraryGuide(publicSchool, selected) && (
                <a
                  className="btn"
                  href={PROVIDENCE_LIBRARY_FLOOR_GUIDE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  查看校方樓層導覽<ExternalMark glyph={false} />
                </a>
              )}
              <button
                className="btn"
                disabled={awaitingOrigin && routeEnd !== null && !distinctWalkingPlaces(routeEnd, selected)}
                onClick={() => {
                  if (awaitingOrigin && routeEnd) {
                    if (!distinctWalkingPlaces(routeEnd, selected)) return;
                    routeHeadingFocusPending.current = true;
                    setRouteDraft({ from: { ...selected }, to: { ...routeEnd } });
                  } else {
                    setRouteDraft({ from: selected, to: null });
                  }
                  setNotice('');
                }}
              >
                設為起點
              </button>
              {routeStart && !routeNeedsConfirmation && distinctWalkingPlaces(routeStart, selected) && (
                <button
                  className="btn"
                  onClick={() => {
                    if (!distinctWalkingPlaces(routeStart, selected)) return;
                    routeHeadingFocusPending.current = true;
                    setRouteDraft({ from: routeStart, to: selected });
                    setNotice('');
                  }}
                >
                  設為終點
                </button>
              )}
            </div>
          </div>
          <button
            className={styles.close}
            aria-label="關閉地點詳情"
            onClick={() => {
              setSelection('');
              // The detail's close button unmounts, even if its marker is filtered out.
              searchInputRef.current?.focus();
            }}
          >
            ×
          </button>
        </section>
      )}
      <section className={styles.directory} aria-label="地點列表">
        <div className={styles.listHeader}>
          <h2>
            地點列表 <span>{filtered.length} 個</span>
          </h2>
          {!canFavorite && !authLoading && (
            <Link href={platformLoginHref} aria-describedby={loginDiscardsRoute ? loginRouteNoteId : undefined}>
              用 {ACCOUNT_TERMS.platformAccount}收藏
            </Link>
          )}
        </div>
        {!canFavorite && !authLoading && (
          <p className={styles.note}>
            地圖與導航不需登入；登入 {ACCOUNT_TERMS.platformAccount}後可在此裝置收藏地點。
            {' '}<Link href={schoolLoginHref} aria-describedby={loginDiscardsRoute ? loginRouteNoteId : undefined}>
              查看 TronClass 帳號的既有收藏
            </Link>
          </p>
        )}
        {!canFavorite && !authLoading && loginDiscardsRoute && (
          <p id={loginRouteNoteId} className={styles.note} role="status">
            目前的步行規劃無法保留至登入後；建議先完成起點與終點的確認，或登入後重新規劃。
          </p>
        )}
        {platformAccountId && (
          <div className={styles.note}>
            <p>{ACCOUNT_TERMS.platformAccount}的地點收藏保存在此裝置的瀏覽器，依帳號與學校分開。</p>
            {(favorites.ids.size > 0 || favorites.status === 'error') && (
              <button className="btn" disabled={Boolean(pending)} onClick={() => void clearDeviceFavorites()}>
                清除此裝置的本校收藏
              </button>
            )}
          </div>
        )}
        {uid && <p className={styles.note}>目前使用 TronClass 的雲端收藏。</p>}
        {(authLoading || (canFavorite && favorites.status === 'loading')) && (
          <p role="status" className={styles.note}>
            正在讀取收藏…
          </p>
        )}
        {canFavorite && favorites.status === 'error' && (
          <div className={styles.notice} role="alert">
            <p>收藏狀態目前無法確認。</p>
            <button
              className="btn"
              disabled={Boolean(pending)}
              onClick={() => {
                setNotice('');
                setFavorites({ status: 'loading', ids: new Set() });
                setFavoriteAttempt((value) => value + 1);
              }}
            >
              重新讀取收藏
            </button>
          </div>
        )}
        {notice && (
          <p className={styles.note} role="status">
            {notice}
          </p>
        )}
        {!filtered.length ? (
          <div className={styles.empty}>
            <p>沒有符合條件的地點。</p>
            <button
              className="btn"
              onClick={() => {
                setEditingClassroom(false);
                setSearch('');
                setCategory('全部');
                setNearbyOnly(false);
                setOnlyFavorites(false);
                // Reset removes this empty-state button; keep keyboard navigation in the search.
                searchInputRef.current?.focus();
              }}
            >
              清除搜尋條件
            </button>
          </div>
        ) : (
          <ul className={styles.list}>
            {filtered.map((location) => (
              <li
                key={location.id}
                className={selected?.id === location.id ? styles.selected : undefined}
              >
                <button
                  className={styles.location}
                  aria-label={`查看${location.name}`}
                  aria-pressed={selected?.id === location.id}
                  onClick={() => selectLocation(location)}
                >
                  <span className={styles.locationName}>
                    {location.name}
                    {isProvidencePendingVerification(publicSchool, location) && (
                      <span className={styles.pending}>待確認</span>
                    )}
                  </span>
                  <span className={styles.note}>
                    {[location.category, location.building, location.floor && `樓層：${location.floor}`].filter(Boolean).join(' · ')}
                    {walkFrom &&
                      ` · ${walkFromGate ? '從校園出入口直線' : '直線距離'} ${formatDistance(distanceMeters(walkFrom, location))} · ${walkingEstimateLabel(distanceMeters(walkFrom, location))}`}
                  </span>
                  {location.description && (
                    <span className={styles.description}>{location.description}</span>
                  )}
                </button>
                {canFavorite && (
                  <button
                    className={styles.favorite}
                    aria-label={`${favorites.ids.has(location.id) ? '取消收藏' : '收藏'}${location.name}`}
                    aria-pressed={favorites.ids.has(location.id)}
                    disabled={favorites.status !== 'ready' || Boolean(pending)}
                    onClick={() => void toggleFavorite(location)}
                  >
                    {pending === location.id
                      ? '儲存中…'
                      : favorites.ids.has(location.id)
                        ? '已收藏'
                        : '收藏'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
