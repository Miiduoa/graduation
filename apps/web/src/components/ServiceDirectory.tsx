'use client';

import Link from 'next/link';
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { useSearchParams } from 'next/navigation';
import { useDirectoryVisit } from './DirectoryVisit';
import { CampusIcon } from './CampusIcon';
import { ServiceIcon, type ServiceIconName } from './services/ServiceWorkspace';
import { NavigationLinkFeedback } from './NavigationLinkFeedback';
import { useCampusLmsMode } from './SchoolLmsReadonlyProvider';
import { useTronClassConnectEnabled } from './TronClassConnectProvider';
import { Skeleton } from './ui/Skeleton';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import {
  CAMPUS_SERVICES,
  SERVICE_ACCESS,
  directoryServiceStatus,
  flattenCampusServices,
  presentCampusService,
  secondaryCampusServices,
  type CampusLmsMode,
  type CampusService,
} from '@/lib/campusServices';
import {
  SERVICE_JOURNEY_GROUPS,
  journeyServices,
  isDirectlyAvailable,
  readJourneyFilters,
  serviceJourneyGroup,
  serviceJourneyIcon,
  writeJourneyFilters,
  type JourneyFilters,
  type ServiceJourney,
} from '@/lib/serviceJourneys';
import styles from './ServiceDirectory.module.css';

const DIRECTORY_RETURN_STATE = '__campusServiceDirectoryReturn';
type DirectoryReturn = {
  token: string;
  journey: ServiceJourney;
  url: string;
  scope: string;
  ownerToken?: string;
  serviceHref: string;
};

let observedWindow: Window | undefined;
let pendingReturn: DirectoryReturn | null = null;
let returnSequence = 0;
const returnListeners = new Set<() => void>();

function directoryReturnState(state: unknown): DirectoryReturn | null {
  if (!state || typeof state !== 'object') return null;
  const saved = (state as Record<string, unknown>)[DIRECTORY_RETURN_STATE];
  if (!saved || typeof saved !== 'object') return null;
  const value = saved as Partial<DirectoryReturn>;
  return typeof value.token === 'string' &&
    (value.journey === 'life' || value.journey === 'connect' || value.journey === 'all') &&
    typeof value.url === 'string' &&
    typeof value.scope === 'string' &&
    (value.ownerToken === undefined || typeof value.ownerToken === 'string') &&
    typeof value.serviceHref === 'string'
    ? (value as DirectoryReturn)
    : null;
}

function currentDirectoryUrl() {
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

function publishDirectoryReturn(value: DirectoryReturn | null) {
  pendingReturn = value;
  returnListeners.forEach((listener) => listener());
}

function captureDirectoryReturn(event: PopStateEvent) {
  const saved = directoryReturnState(event.state);
  publishDirectoryReturn(saved?.url === currentDirectoryUrl() ? saved : null);
}

function cancelDirectoryReturn() {
  if (pendingReturn) publishDirectoryReturn(null);
}

function subscribeDirectoryReturn(listener: () => void) {
  if (observedWindow !== window) {
    observedWindow?.removeEventListener('popstate', captureDirectoryReturn);
    for (const event of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
      observedWindow?.removeEventListener(event, cancelDirectoryReturn, true);
      window.addEventListener(event, cancelDirectoryReturn, { capture: true, passive: true });
    }
    observedWindow = window;
    pendingReturn = null;
    // The directory is unmounted while its service is open. Keep one observer
    // for the browser session; it records history returns but never moves focus.
    window.addEventListener('popstate', captureDirectoryReturn);
  }
  returnListeners.add(listener);
  return () => returnListeners.delete(listener);
}

const getPendingDirectoryReturn = () => pendingReturn;
const getServerDirectoryReturn = () => null;

function focusServiceRow(directory: HTMLElement | null, serviceHref: string) {
  const target = Array.from(
    directory?.querySelectorAll<HTMLAnchorElement>('a[data-service-href]') ?? [],
  ).find((link) => link.dataset.serviceHref === serviceHref);
  if (!target) return;
  const parent = target.closest('details');
  if (parent) parent.open = true;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  return target;
}

function serviceAccessDescription(service: CampusService) {
  const { access, notes } = directoryServiceStatus(service);
  const parts = [...notes, access].filter(Boolean);
  return parts.length ? parts.join('，') : undefined;
}

const DIRECTORY_ICONS: Record<string, ServiceIconName> = {
  '/food': 'food', '/cafeteria': 'food', '/orders': 'orders', '/library': 'library',
  '/map': 'map', '/bus': 'bus', '/dormitory': 'repair', '/events': 'calendar',
  '/leave': 'course', '/teacher': 'course', '/classroom': 'course', '/course': 'course',
  '/calendar': 'calendar', '/timetable': 'timetable', '/grades': 'course',
  '/profile': 'profile', '/student-card': 'profile', '/friends': 'people', '/clubs': 'people',
  '/dms': 'people', '/messages': 'people', '/career': 'course', '/lost-found': 'search',
};
function directoryIcon(href: string): ServiceIconName {
  return DIRECTORY_ICONS[href.split('?')[0]!] ?? 'services';
}

const campusOrder = [
  '/map', '/bus', '/food', '/library', '/dormitory',
  '/lost-found', '/events', '/clubs', '/career', '/school-info',
];

const tileNames: Readonly<Record<string, string>> = {
  '/map': '地圖',
  '/cafeteria': '附近餐廳',
  '/clubs': '社團',
  '/career': '職涯與實習',
};

function campusPosition(service: CampusService) {
  const index = campusOrder.indexOf(service.href);
  return index < 0 ? campusOrder.length : index;
}

function ServiceRow({
  service: parent,
  scope,
  lmsMode,
  tronClassConnectEnabled,
  showChildren,
  publicOnly,
  onVisit,
  grouped,
  tile,
  names,
}: {
  service: CampusService;
  scope: string;
  lmsMode: CampusLmsMode;
  tronClassConnectEnabled: boolean;
  showChildren: boolean;
  publicOnly: boolean;
  onVisit: (event: MouseEvent<HTMLAnchorElement>, serviceHref: string) => void;
  grouped: boolean;
  tile: boolean;
  names?: Readonly<Record<string, string>>;
}) {
  const id = useId();
  const Heading = grouped ? 'h4' : 'h3';
  const related = showChildren
    ? secondaryCampusServices(parent.href, lmsMode, tronClassConnectEnabled).filter(
        (child) => !publicOnly || isDirectlyAvailable(child),
      )
    : [];
  // The campus tile opens the public catalog. Ordering stays reachable under
  // the same tile and retains its original account and feature requirements.
  const catalog = tile && parent.href === '/food'
    ? related.find(child => child.href === '/cafeteria')
    : undefined;
  const service = catalog ?? parent;
  const label = (tile && tileNames[service.href]) || names?.[service.href] || service.name;
  const children = catalog ? [parent, ...related.filter(child => child !== catalog)] : related;
  const access = serviceAccessDescription(service);
  const accessId = `${id}-access`;
  return (
    <li className={styles.serviceRow}>
      <Link
        className={styles.service}
        href={campusServiceHref(service.href, scope)}
        data-service-href={service.href}
        onClick={(event) => onVisit(event, service.href)}
        aria-labelledby={`${id}-name`}
        aria-describedby={access ? accessId : undefined}
      >
        <span className={styles.icon} aria-hidden="true">
          {tile ? (
            <CampusIcon name={serviceJourneyIcon(service.href)} size={24} />
          ) : (
            <ServiceIcon name={directoryIcon(service.href)} />
          )}
        </span>
        <div className={styles.serviceBody}>
          <Heading id={`${id}-name`}>{label}</Heading>
          {access ? (
            <small id={accessId} className={styles.srOnly}>
              {access}
            </small>
          ) : null}
        </div>
        {tile ? (
          <CampusIcon name="chevron" size={18} className={styles.serviceArrow} />
        ) : (
          <ServiceIcon name="arrow" className={styles.serviceArrow} />
        )}
        <NavigationLinkFeedback label={label} />
      </Link>
      {children.length > 0 && (
        <details className={styles.related}>
          <summary aria-label={`${label}的其他入口`}>
            {children.map((child) => names?.[child.href] || child.name).join('、')}
          </summary>
          <ul>
            {children.map((child) => {
              const childKey = child.href.replace(/[^a-z0-9]+/gi, '-');
              const childAccess = serviceAccessDescription(child);
              const childName = names?.[child.href] || child.name;
              const childNameId = `${id}-child-${childKey}-name`;
              const childAccessId = `${id}-child-${childKey}-access`;
              return (
                <li key={child.href}>
                  <Link
                    href={campusServiceHref(child.href, scope)}
                    data-service-href={child.href}
                    onClick={(event) => onVisit(event, child.href)}
                    aria-labelledby={childNameId}
                    aria-describedby={childAccess ? childAccessId : undefined}
                  >
                    <span id={childNameId}>{childName}</span>
                    {childAccess ? (
                      <small id={childAccessId} className={styles.srOnly}>
                        {childAccess}
                      </small>
                    ) : null}
                    <ServiceIcon name="arrow" className={styles.serviceArrow} />
                    <NavigationLinkFeedback label={childName} />
                  </Link>
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </li>
  );
}

/** A destination outside the shared service catalog that the search still finds. */
export type SupplementalService = {
  name: string;
  href: string;
  /** Only for an address the shared service list doesn't know; otherwise its own access is used. */
  access?: CampusService['access'];
};

type SupplementalResult = SupplementalService & { description?: string; directlyAvailable: boolean };

function findByAddress(services: readonly CampusService[], href: string) {
  const path = href.split('?', 1)[0];
  return (
    services.find((item) => item.href === href) ??
    services.find((item) => item.href.split('?', 1)[0] === path)
  );
}

/**
 * An extra search row keeps the access and feature notes of the shared service
 * at the same address (exact address first, then the same path), so a signed-in
 * service never reads as public. A shared service that is switched off here (such
 * as ordering) is left out instead, and unknown addresses carry no access claim.
 */
function describeSupplemental(
  extra: SupplementalService,
  known: readonly CampusService[],
): SupplementalResult | null {
  const service = findByAddress(known, extra.href);
  if (!service && findByAddress(CAMPUS_SERVICES, extra.href)) return null;
  if (service) {
    return {
      ...extra,
      description: serviceAccessDescription(presentCampusService(service)),
      directlyAvailable: isDirectlyAvailable(service),
    };
  }
  return {
    ...extra,
    description: extra.access ? SERVICE_ACCESS[extra.access] : undefined,
    directlyAvailable: extra.access === 'public' || extra.access === 'device',
  };
}

/** A search result from outside the shared catalog: icon, name and arrow, like the catalog rows. */
function SupplementalServiceRow({
  service,
  scope,
  onVisit,
  names,
}: {
  service: SupplementalResult;
  scope: string;
  onVisit: (event: MouseEvent<HTMLAnchorElement>, serviceHref: string) => void;
  names?: Readonly<Record<string, string>>;
}) {
  const id = useId();
  const label = names?.[service.href] || service.name;
  const accessId = `${id}-access`;
  return (
    <li className={styles.serviceRow}>
      <Link
        className={styles.service}
        href={campusServiceHref(service.href, scope)}
        data-service-href={service.href}
        onClick={(event) => onVisit(event, service.href)}
        aria-labelledby={`${id}-name`}
        aria-describedby={service.description ? accessId : undefined}
      >
        <span className={styles.icon} aria-hidden="true">
          <ServiceIcon name={directoryIcon(service.href)} />
        </span>
        <div className={styles.serviceBody}>
          <h3 id={`${id}-name`}>{label}</h3>
          {service.description ? (
            <small id={accessId} className={styles.srOnly}>
              {service.description}
            </small>
          ) : null}
        </div>
        <ServiceIcon name="arrow" className={styles.serviceArrow} />
        <NavigationLinkFeedback label={label} />
      </Link>
    </li>
  );
}

type ServiceVisit = (event: MouseEvent<HTMLAnchorElement>, serviceHref: string) => void;

/** Renders a page's idle lists with the directory's visit handler, so its rows keep the Back return. */
function IdleContent({ render, onVisit }: { render: (onVisit: ServiceVisit) => ReactNode; onVisit: ServiceVisit }) {
  return render(onVisit);
}

export function ServiceDirectory({
  journey,
  idleContent,
  idleCount,
  supplementalResults,
  serviceNames,
  children,
}: {
  journey: ServiceJourney;
  /**
   * Shown instead of the grouped directory while no search or filter is active
   * (the 校園 tab shows its service lists here). Omit to keep the grouped list.
   * A function receives the visit handler, so its links keep the Back-to-row return.
   */
  idleContent?: ReactNode | ((onVisit: ServiceVisit) => ReactNode);
  /** How many entries `idleContent` shows, for the screen-reader total. */
  idleCount?: number;
  /**
   * More destinations for a keyword search (the 校園 tab also searches its full
   * catalog), listed after the catalog matches. Duplicates are dropped.
   */
  supplementalResults?: (query: string) => readonly SupplementalService[];
  /** The page's own names by address; result rows for the same address use them. */
  serviceNames?: Readonly<Record<string, string>>;
  /** Rendered above the search while no search or filter is active. */
  children?: ReactNode;
}) {
  const params = useSearchParams();
  const queryString = params?.toString() || '';
  const tronClassConnectEnabled = useTronClassConnectEnabled();
  const scope = useCampusNavigationSearch(params);
  const lmsMode = useCampusLmsMode(scope);
  const visit = useDirectoryVisit();
  const id = useId();
  const composing = useRef(false);
  const search = useRef<HTMLInputElement>(null);
  const allCategories = useRef<HTMLButtonElement>(null);
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  const directory = useRef<HTMLDivElement>(null);
  const historyReturn = useSyncExternalStore(
    subscribeDirectoryReturn,
    getPendingDirectoryReturn,
    getServerDirectoryReturn,
  );
  const [selection, setSelection] = useState(() => ({
    queryString,
    journey,
    filters: readJourneyFilters(new URLSearchParams(queryString), journey),
    pendingUrls: [] as string[],
  }));
  const acknowledgedIndex = selection.pendingUrls.indexOf(queryString);
  const filters =
    selection.journey === journey &&
    (selection.queryString === queryString || acknowledgedIndex >= 0)
      ? selection.filters
      : readJourneyFilters(new URLSearchParams(queryString), journey);
  if (selection.queryString !== queryString || selection.journey !== journey) {
    setSelection({
      queryString,
      journey,
      filters,
      pendingUrls:
        selection.journey === journey && acknowledgedIndex >= 0
          ? selection.pendingUrls.slice(acknowledgedIndex + 1)
          : [],
    });
  }
  useEffect(() => {
    function restoreHistoryFilters() {
      const restored = new URLSearchParams(window.location.search);
      const source = restored.toString();
      setSelection((current) => ({
        ...current,
        filters: readJourneyFilters(restored, journey),
        pendingUrls: current.queryString === source ? [] : [source],
      }));
    }
    window.addEventListener('popstate', restoreHistoryFilters);
    return () => window.removeEventListener('popstate', restoreHistoryFilters);
  }, [journey]);
  const groups = SERVICE_JOURNEY_GROUPS[journey];
  const matches = journeyServices(journey, filters, lmsMode, tronClassConnectEnabled);
  const filtering = Boolean(filters.query.trim() || filters.group !== 'all' || filters.publicOnly);
  const searching = Boolean(filters.query.trim());
  const withExtras = searching && Boolean(supplementalResults) && filters.group === 'all';
  const knownServices = withExtras ? flattenCampusServices(lmsMode, tronClassConnectEnabled) : [];
  const extras: SupplementalResult[] =
    withExtras && supplementalResults
      ? supplementalResults(filters.query.trim())
          .filter(
            (extra, index, all) =>
              all.findIndex((other) => other.href === extra.href) === index &&
              !matches.some(
                (service) =>
                  service.href === extra.href ||
                  service.name === extra.name ||
                  (!extra.href.includes('?') && service.href.split('?', 1)[0] === extra.href),
              ),
          )
          .map((extra) => describeSupplemental(extra, knownServices))
          .filter(
            (extra): extra is SupplementalResult =>
              extra !== null && (!filters.publicOnly || extra.directlyAvailable),
          )
      : [];
  const resultTotal = matches.length + extras.length;
  const resultsId = `${journey}-service-results`;
  const resultsTitle = searching
    ? '搜尋結果'
    : filters.group !== 'all'
      ? groups.find((group) => group.id === filters.group)?.label
      : filters.publicOnly
        ? '免登入服務'
        : '服務目錄';

  useEffect(() => {
    if (!visit?.restoreRow) return;
    focusServiceRow(directory.current, visit.restoreRow);
    visit.finishReturn();
  }, [visit]);

  useEffect(() => {
    if (
      !historyReturn ||
      getPendingDirectoryReturn() !== historyReturn ||
      historyReturn.journey !== journey
    )
      return;
    if (visit && visit.ownerToken === undefined) return;
    const current = directoryReturnState(window.history.state);
    if (
      current?.token !== historyReturn.token ||
      current.url !== currentDirectoryUrl() ||
      current.url !== historyReturn.url ||
      current.scope !== scope ||
      (visit && (!visit.ownerToken || current.ownerToken !== visit.ownerToken))
    ) {
      publishDirectoryReturn(null);
      return;
    }
    // Wait for Next's search params and the rendered results to catch up with
    // popstate. A new entry, changed campus or edited filters cannot opt in.
    if (new URL(current.url, window.location.origin).searchParams.toString() !== queryString)
      return;
    const target = focusServiceRow(directory.current, current.serviceHref);
    if (target && window.location.hash) {
      // A native fragment restoration can blur the link immediately after the
      // router mounts it. Respect any new user input during that frame.
      const frame = window.requestAnimationFrame(() => {
        if (getPendingDirectoryReturn() !== historyReturn) return;
        if (
          document.activeElement === document.body &&
          target.isConnected &&
          currentDirectoryUrl() === current.url
        ) {
          focusServiceRow(directory.current, current.serviceHref);
        }
        publishDirectoryReturn(null);
      });
      return () => window.cancelAnimationFrame(frame);
    }
    publishDirectoryReturn(null);
  }, [historyReturn, journey, queryString, lmsMode, tronClassConnectEnabled, scope, visit]);

  function rememberReturn(event: MouseEvent<HTMLAnchorElement>, serviceHref: string) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      (event.currentTarget.target && event.currentTarget.target !== '_self')
    )
      return;
    publishDirectoryReturn(null);
    const returnParams = new URLSearchParams(scope);
    writeJourneyFilters(returnParams, filters);
    const ownerToken = visit?.remember({
      journey,
      serviceHref,
      destination: campusServiceHref(serviceHref, scope).split('#', 1)[0]!,
      returnHref: campusServiceHref(
        journey === 'all' ? '/services' : journey === 'life' ? '/life' : '/connect',
        returnParams.toString(),
      ),
    });
    try {
      window.history.replaceState(
        {
          ...window.history.state,
          [DIRECTORY_RETURN_STATE]: {
            token: `${Date.now()}-${++returnSequence}`,
            journey,
            url: currentDirectoryUrl(),
            scope,
            ownerToken,
            serviceHref,
          } satisfies DirectoryReturn,
        },
        '',
      );
    } catch {
      // Opening a service must still work if History access is unavailable.
    }
  }

  function updateFilters(next: JourneyFilters, persist = true) {
    const url = new URL(window.location.href);
    writeJourneyFilters(url.searchParams, next);
    const destination = `${url.pathname}${url.search}${url.hash}`;
    const shouldPublish = persist && destination !== currentDirectoryUrl();
    const pendingUrl = url.searchParams.toString();
    setSelection((current) => ({
      queryString,
      journey,
      filters: next,
      pendingUrls: shouldPublish
        ? [...current.pendingUrls.filter((entry) => entry !== pendingUrl), pendingUrl].slice(-32)
        : current.pendingUrls,
    }));
    publishDirectoryReturn(null);
    if (!shouldPublish) return;
    try {
      // Let Next copy its routing state and observe the URL update. Passing its
      // private state back skips that notification and can revert input drafts.
      const state = { ...window.history.state };
      delete state[DIRECTORY_RETURN_STATE];
      delete state.__NA;
      delete state._N;
      window.history.replaceState(state, '', destination);
    } catch {
      setSelection((current) => ({
        ...current,
        pendingUrls: current.pendingUrls.filter((entry) => entry !== pendingUrl),
      }));
    }
  }

  function resetFilters() {
    updateFilters({ query: '', group: 'all' });
    search.current?.focus();
  }

  function broadenResults() {
    updateFilters(
      filters.group !== 'all' ? { ...filters, group: 'all' } : { ...filters, query: '' },
    );
    search.current?.focus();
  }

  function removeFilter(filter: 'query' | 'group' | 'publicOnly') {
    if (filter === 'query') {
      updateFilters({ ...filters, query: '' });
      search.current?.focus();
    } else if (filter === 'group') {
      updateFilters({ ...filters, group: 'all' });
      (allCategories.current ?? search.current)?.focus();
    } else {
      updateFilters({ ...filters, publicOnly: false });
      search.current?.focus();
    }
  }

  // A caller-provided idle view (the 校園 tab tiles) replaces the built-in campus grid.
  const campusGrid = journey === 'life' && !filtering && !idleContent;
  const renderServices = (
    services: readonly CampusService[],
    grouped = false,
    more: readonly SupplementalResult[] = [],
  ) => (
    <ul className={campusGrid ? `${styles.serviceList} ${styles.campusGrid}` : styles.serviceList}>
      {services.map((service) => (
        <ServiceRow
          key={service.href}
          service={service}
          scope={scope}
          lmsMode={lmsMode}
          tronClassConnectEnabled={tronClassConnectEnabled}
          showChildren={!searching}
          publicOnly={Boolean(filters.publicOnly)}
          onVisit={rememberReturn}
          grouped={grouped}
          tile={campusGrid}
          names={serviceNames}
        />
      ))}
      {more.map((service) => (
        <SupplementalServiceRow
          key={service.href}
          service={service}
          scope={scope}
          onVisit={rememberReturn}
          names={serviceNames}
        />
      ))}
    </ul>
  );

  return (
    <div ref={directory} className={styles.directory} data-journey={journey}>
      {!filtering && children}
      <div className={styles.finder}>
        <form
          role="search"
          aria-label={journey === 'all' ? '搜尋全部服務' : journey === 'life' ? '校園服務搜尋' : '交流服務搜尋'}
          onSubmit={(event) => {
            event.preventDefault();
            if (composing.current) return;
            // Only an explicit search leaves the field. Live filtering and
            // category changes keep the user's current input position.
            resultsHeading.current?.focus();
          }}
        >
          <label className={styles.searchLabel} htmlFor={`${id}-search`}>
            {journey === 'life' ? '搜尋' : '快速找服務'}
          </label>
          <div className={styles.searchRow}>
            <div className={styles.searchField}>
              <CampusIcon name="search" size={21} />
              <input
                ref={search}
                id={`${id}-search`}
                type="search"
                aria-label="快速找服務"
                value={filters.query}
                onChange={(event) =>
                  updateFilters({ ...filters, query: event.target.value }, !composing.current)
                }
                onCompositionStart={() => {
                  composing.current = true;
                }}
                onCompositionEnd={(event) => {
                  composing.current = false;
                  updateFilters({ ...filters, query: event.currentTarget.value });
                }}
                onKeyDown={(event) => {
                  const usingInputMethod =
                    event.nativeEvent.isComposing || composing.current || event.keyCode === 229;
                  if (event.key === 'Enter' && usingInputMethod) event.preventDefault();
                  if (event.key === 'Escape' && !usingInputMethod && filters.query) {
                    event.preventDefault();
                    updateFilters({ ...filters, query: '' });
                  }
                }}
                placeholder={journey === 'all' ? '搜尋服務' : journey === 'life' ? '找服務、地點或店家' : '話題、訊息、好友…'}
                autoComplete="off"
                enterKeyHint="search"
                maxLength={journey === 'life' ? 80 : 100}
                aria-controls={resultsId}
              />
              {filters.query && (
                <button
                  type="button"
                  className={styles.clearSearch}
                  aria-label="清除搜尋"
                  onClick={() => {
                    updateFilters({ ...filters, query: '' });
                    search.current?.focus();
                  }}
                >
                  清除
                </button>
              )}
            </div>
          </div>
        </form>
        {/* 校園 (Figma M20) has one search and no category chips. */}
        {journey !== 'life' && (
        <div className={styles.filterBar}>
          <div className={styles.categories} role="group" aria-label="服務分類" data-scroll-row="">
            {[{ id: 'all', label: '全部' }, ...groups].map((group) => (
              <button
                key={group.id}
                ref={group.id === 'all' ? allCategories : undefined}
                type="button"
                aria-pressed={filters.group === group.id}
                aria-label={group.label}
                aria-controls={resultsId}
                onClick={() => updateFilters({ ...filters, group: group.id })}
              >
                {group.label}
              </button>
            ))}
          </div>
        </div>
        )}
        {filtering && (
          <div className={styles.activeFilters} role="group" aria-label="目前篩選條件">
            {searching && (
              <button
                type="button"
                className={styles.filterChip}
                aria-label={`移除關鍵字「${filters.query.trim()}」`}
                aria-controls={resultsId}
                onClick={() => removeFilter('query')}
              >
                <span>「{filters.query.trim()}」</span>
                <span className={styles.removeFilter} aria-hidden="true">×</span>
              </button>
            )}
            {filters.group !== 'all' && (
              <button
                type="button"
                className={styles.filterChip}
                aria-label={`移除分類「${groups.find((group) => group.id === filters.group)?.label}」`}
                aria-controls={resultsId}
                onClick={() => removeFilter('group')}
              >
                <span>{groups.find((group) => group.id === filters.group)?.label}</span>
                <span className={styles.removeFilter} aria-hidden="true">×</span>
              </button>
            )}
            {filters.publicOnly && (
              <button
                type="button"
                className={styles.filterChip}
                aria-label="移除免登入限制"
                aria-controls={resultsId}
                onClick={() => removeFilter('publicOnly')}
              >
                <span>免登入</span>
                <span className={styles.removeFilter} aria-hidden="true">×</span>
              </button>
            )}
          </div>
        )}
      </div>

      <section id={resultsId} aria-label="服務搜尋結果">
        <div className={`${styles.sectionHeading} ${styles.resultsHeading} ${campusGrid ? styles.campusHeading : ''}`}>
          <div className={styles.resultsSummary}>
            <h2
              ref={resultsHeading}
              id={`${id}-results-title`}
              tabIndex={-1}
              className={idleContent && !filtering ? styles.srOnly : styles.resultsTitle}
              aria-describedby={`${id}-results-count`}
            >
              {resultsTitle}
            </h2>
            {/* The idle total is for screen readers only; a visible count appears while filtering. */}
            <p
              id={`${id}-results-count`}
              className={filtering ? styles.resultCount : styles.srOnly}
              role="status"
              aria-live="polite"
              aria-atomic="true"
            >
              {filtering ? '找到' : '共'} {filtering ? resultTotal : (idleContent && idleCount) || matches.length} 項服務
            </p>
          </div>
          {filtering && (
            <button type="button" className={styles.resetFilters} onClick={resetFilters}>
              顯示全部服務
            </button>
          )}
        </div>
        {filtering ? (
          <>
            {resultTotal > 0 ? (
              renderServices(matches, false, extras)
            ) : (
              <div className={styles.emptyResults}>
                <CampusIcon name="search" size={26} />
                <h3>{journey === 'life' ? '找不到相關服務' : '沒有找到符合的服務'}</h3>
                <p>
                  {journey === 'life' && searching && filters.group === 'all' && !filters.publicOnly
                    ? '試試「圖書館」、「公車」或「公告」。'
                    : filters.group !== 'all'
                    ? searching
                      ? '這個分類沒有符合的項目，可以保留關鍵字搜尋其他分類。'
                      : '這個分類沒有符合的項目，可以看看其他分類。'
                    : filters.publicOnly
                      ? '目前只顯示免登入服務。可以換個關鍵字，或調整上方的篩選。'
                      : journey === 'life'
                        ? '試試「公車」「借書」或「活動」，也可以先清除關鍵字。'
                        : '試試「好友」「公告」或「訊息」，也可以先清除關鍵字。'}
                </p>
                {(filters.group !== 'all' || searching) && (
                  <button type="button" className={styles.recoveryAction} onClick={broadenResults}>
                    {filters.group !== 'all'
                      ? '搜尋所有分類'
                      : journey === 'life' && !filters.publicOnly
                        ? '查看所有服務'
                        : '清除關鍵字'}
                    <ServiceIcon name="arrow" className={styles.serviceArrow} />
                  </button>
                )}
                {filters.publicOnly && (
                  <button
                    type="button"
                    className={styles.recoveryAction}
                    onClick={() => removeFilter('publicOnly')}
                  >
                    不限登入狀態
                    <ServiceIcon name="arrow" className={styles.serviceArrow} />
                  </button>
                )}
              </div>
            )}
          </>
        ) : idleContent ? (
          typeof idleContent === 'function' ? <IdleContent render={idleContent} onVisit={rememberReturn} /> : idleContent
        ) : campusGrid ? (
          renderServices([...matches].sort((a, b) => campusPosition(a) - campusPosition(b)))
        ) : (
          <div className={styles.groups}>
            {groups.map((group) => {
              const services = matches.filter(
                (service) => serviceJourneyGroup(journey, service) === group.id,
              );
              if (services.length === 0) return null;
              return (
                <section
                  key={group.id}
                  className={styles.group}
                  aria-labelledby={`${id}-${group.id}`}
                >
                  <div className={`${styles.sectionHeading} ${styles.groupHeading}`}>
                    <h3 id={`${id}-${group.id}`}>{group.label}</h3>
                  </div>
                  {renderServices(services, true)}
                </section>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

/** Same shape as the loaded directory: search, category chips, then grouped rows. */
export function ServiceDirectorySkeleton({ label }: { label: string }) {
  return (
    <div className={styles.directory} role="status" aria-live="polite">
      <span className={styles.searchLabel}>{label}</span>
      <div className={styles.finder} aria-hidden="true">
        <span className={`${styles.searchRow} ${styles.skeletonSearch}`}>
          <span className={styles.searchField}>
            <Skeleton width="min(14rem, 60%)" height="1rem" />
          </span>
        </span>
        <span className={styles.filterBar}>
          <span className={styles.categories}>
            {[4, 6.5, 6.5, 5.5].map((width, key) => (
              <Skeleton key={key} width={`${width}rem`} height="36px" borderRadius="var(--radius-pill)" />
            ))}
          </span>
        </span>
      </div>
      <div className={styles.groups} aria-hidden="true">
        <Skeleton width="7rem" height="1.25rem" />
        {[3, 2].map((rows, group) => (
          <span key={group} className={styles.group}>
            <span className={styles.sectionHeading}>
              <Skeleton width="5.5rem" height="1.25rem" />
            </span>
            <span className={styles.serviceList}>
              {Array.from({ length: rows }, (_, row) => (
                <span key={row} className={`${styles.serviceRow} ${styles.skeletonRow}`}>
                  <Skeleton width="24px" height="24px" borderRadius="var(--radius-sm)" />
                  <Skeleton width="min(9rem, 50%)" height="1rem" />
                </span>
              ))}
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}
