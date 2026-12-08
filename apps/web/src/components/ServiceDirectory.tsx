'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { useDirectoryVisit } from './DirectoryVisit';
import { CampusIcon } from './CampusIcon';
import { NavigationLinkFeedback } from './NavigationLinkFeedback';
import { useSchoolLmsReadonlyEnabled } from './SchoolLmsReadonlyProvider';
import { useTronClassConnectEnabled } from './TronClassConnectProvider';
import { Skeleton } from './ui/Skeleton';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import {
  directoryServiceStatus,
  secondaryCampusServices,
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
    (value.journey === 'life' || value.journey === 'connect') &&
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

function ServiceRow({
  service,
  scope,
  schoolLmsEnabled,
  tronClassConnectEnabled,
  showChildren,
  recommended,
  publicOnly,
  onVisit,
  grouped,
}: {
  service: CampusService;
  scope: string;
  schoolLmsEnabled: boolean;
  tronClassConnectEnabled: boolean;
  showChildren: boolean;
  recommended: boolean;
  publicOnly: boolean;
  onVisit: (event: MouseEvent<HTMLAnchorElement>, serviceHref: string) => void;
  grouped: boolean;
}) {
  const id = useId();
  const Heading = grouped ? 'h4' : 'h3';
  const { access, notes } = directoryServiceStatus(service);
  const statusIds = [
    ...notes.map((_, index) => `${id}-note-${index}`),
    `${id}-access`,
  ];
  const children = showChildren
    ? secondaryCampusServices(service.href, schoolLmsEnabled, tronClassConnectEnabled).filter(
        (child) => !publicOnly || isDirectlyAvailable(child),
      )
    : [];
  return (
    <li className={styles.serviceRow} data-recommended={recommended || undefined}>
      <Link
        className={styles.service}
        href={campusServiceHref(service.href, scope)}
        data-service-href={service.href}
        onClick={(event) => onVisit(event, service.href)}
        aria-labelledby={`${id}-name`}
        aria-describedby={statusIds.join(' ')}
      >
        <span className={styles.icon} aria-hidden="true">
          <CampusIcon name={serviceJourneyIcon(service.href)} size={22} />
        </span>
        <div className={styles.serviceBody}>
          <div className={styles.serviceTitle}>
            <Heading id={`${id}-name`}>{service.name}</Heading>
            {recommended && <span className={styles.recommended}>從這裡開始</span>}
          </div>
        </div>
        <span className={styles.access}>
          {notes.map((note, index) => (
            <span key={note} id={`${id}-note-${index}`}>
              {note}
            </span>
          ))}
          <span id={`${id}-access`}>{access}</span>
        </span>
        <CampusIcon name="arrow" size={18} />
        <NavigationLinkFeedback label={service.name} />
      </Link>
      {children.length > 0 && (
        <details className={styles.related}>
          <summary aria-label={`${service.name}的其他入口`}>
            {children.map((child) => child.name).join('、')}
          </summary>
          <ul>
            {children.map((child, index) => {
              const status = directoryServiceStatus(child);
              const parts = [...status.notes, status.access];
              const statusId = `${id}-child-${index}`;
              return (
                <li key={child.href}>
                  <Link
                    href={campusServiceHref(child.href, scope)}
                    data-service-href={child.href}
                    onClick={(event) => onVisit(event, child.href)}
                    aria-label={child.name}
                    aria-describedby={statusId}
                  >
                    <span>{child.name}</span>
                    <small id={statusId}>{parts.join(' · ')}</small>
                    <CampusIcon name="arrow" size={16} />
                    <NavigationLinkFeedback label={child.name} />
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

export function ServiceDirectory({
  journey,
  introduction,
  recommendedHref,
}: {
  journey: ServiceJourney;
  introduction?: string;
  recommendedHref?: string;
}) {
  const params = useSearchParams();
  const queryString = params?.toString() || '';
  const schoolLmsEnabled = useSchoolLmsReadonlyEnabled();
  const tronClassConnectEnabled = useTronClassConnectEnabled();
  const scope = useCampusNavigationSearch(params);
  const visit = useDirectoryVisit();
  const id = useId();
  const composing = useRef(false);
  const search = useRef<HTMLInputElement>(null);
  const allCategories = useRef<HTMLButtonElement>(null);
  const publicFilter = useRef<HTMLInputElement>(null);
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
  const matches = journeyServices(journey, filters, schoolLmsEnabled, tronClassConnectEnabled);
  const allGroupMatches = journeyServices(
    journey,
    { ...filters, group: 'all' },
    schoolLmsEnabled,
    tronClassConnectEnabled,
  );
  const filtering = Boolean(filters.query.trim() || filters.group !== 'all' || filters.publicOnly);
  const searching = Boolean(filters.query.trim());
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
  }, [historyReturn, journey, queryString, schoolLmsEnabled, tronClassConnectEnabled, scope, visit]);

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
        journey === 'life' ? '/life' : '/connect',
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
      allCategories.current?.focus();
    } else {
      updateFilters({ ...filters, publicOnly: false });
      publicFilter.current?.focus();
    }
  }

  const renderServices = (services: readonly CampusService[], grouped = false) => (
    <ul className={styles.serviceList}>
      {services.map((service) => (
        <ServiceRow
          key={service.href}
          service={service}
          scope={scope}
          schoolLmsEnabled={schoolLmsEnabled}
          tronClassConnectEnabled={tronClassConnectEnabled}
          showChildren={!searching}
          recommended={!filtering && recommendedHref === service.href}
          publicOnly={Boolean(filters.publicOnly)}
          onVisit={rememberReturn}
          grouped={grouped}
        />
      ))}
    </ul>
  );

  return (
    <div ref={directory} className={styles.directory}>
      {introduction && <p className={styles.introduction}>{introduction}</p>}
      <div className={styles.finder}>
        <form
          role="search"
          aria-label={journey === 'life' ? '生活服務搜尋' : '交流服務搜尋'}
          onSubmit={(event) => {
            event.preventDefault();
            if (composing.current) return;
            // Only an explicit search leaves the field. Live filtering and
            // category changes keep the user's current input position.
            resultsHeading.current?.focus();
          }}
        >
          <label className={styles.searchLabel} htmlFor={`${id}-search`}>
            快速找服務
          </label>
          <div className={styles.searchRow}>
            <div className={styles.searchField}>
              <CampusIcon name="search" size={21} />
              <input
                ref={search}
                id={`${id}-search`}
                type="search"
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
                placeholder={journey === 'life' ? '借書、公車、取餐…' : '話題、訊息、好友…'}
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
            <button
              type="submit"
              className={styles.searchSubmit}
              aria-controls={resultsId}
              aria-label="查看結果"
            >
              <CampusIcon name="search" size={19} />
              <span>查看結果</span>
            </button>
          </div>
        </form>
        <div className={styles.filterBar}>
          <div className={styles.categories} role="group" aria-label="服務分類">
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
                <span>{group.label}</span>
                <span className={styles.categoryCount} aria-hidden="true">
                  {group.id === 'all'
                    ? allGroupMatches.length
                    : allGroupMatches.filter(
                        (service) => serviceJourneyGroup(journey, service) === group.id,
                      ).length}
                </span>
              </button>
            ))}
          </div>
          <label className={styles.publicFilter}>
            <input
              ref={publicFilter}
              type="checkbox"
              checked={Boolean(filters.publicOnly)}
              onChange={(event) => updateFilters({ ...filters, publicOnly: event.target.checked })}
              aria-controls={resultsId}
            />
            只看免登入服務
          </label>
        </div>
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
        <div className={`${styles.sectionHeading} ${styles.resultsHeading}`}>
          <div className={styles.resultsSummary}>
            <h2
              ref={resultsHeading}
              id={`${id}-results-title`}
              tabIndex={-1}
              className={styles.resultsTitle}
              aria-describedby={`${id}-results-count`}
            >
              {resultsTitle}
            </h2>
            <p
              id={`${id}-results-count`}
              className={styles.resultCount}
              role="status"
              aria-live="polite"
              aria-atomic="true"
            >
              {filtering ? '找到' : '共'} {matches.length} 項服務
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
            {matches.length > 0 ? (
              renderServices(matches)
            ) : (
              <div className={styles.emptyResults}>
                <CampusIcon name="search" size={26} />
                <h3>沒有找到符合的服務</h3>
                <p>
                  {filters.group !== 'all'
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
                    {filters.group !== 'all' ? '搜尋所有分類' : '清除關鍵字'}
                    <CampusIcon name="arrow" size={16} />
                  </button>
                )}
                {filters.publicOnly && (
                  <button
                    type="button"
                    className={styles.recoveryAction}
                    onClick={() => removeFilter('publicOnly')}
                  >
                    不限登入狀態
                    <CampusIcon name="arrow" size={16} />
                  </button>
                )}
              </div>
            )}
          </>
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
          {/* The 「只看免登入服務」 switch, which wraps below the chips on phones. */}
          <span className={styles.publicFilter}>
            <Skeleton width="20px" height="20px" borderRadius="var(--radius-sm)" />
            <Skeleton width="6.5rem" height="0.875rem" />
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
                  <Skeleton width="4.5rem" height="0.75rem" />
                </span>
              ))}
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}
