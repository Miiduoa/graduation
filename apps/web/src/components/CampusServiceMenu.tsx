'use client';

import { useSchoolLmsReadonlyEnabled } from '@/components/SchoolLmsReadonlyProvider';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';

import Link from 'next/link';
import { CampusIcon } from './CampusIcon';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  visibleCampusServices,
  SERVICE_CATEGORIES,
  searchCampusServices,
  writeCampusServiceFilters,
  countCampusSearchResults,
  secondaryCampusServices,
  groupCampusServiceEntries,
  type CampusService,
  type ServiceCategory,
} from '@/lib/campusServices';
import {
  forgetDirectorySearch,
  rememberDirectorySearch,
  restoreDirectorySearch,
  expandedDirectorySections,
} from '@/lib/campusDirectorySearch';
import { isCurrentTabNavigationClick } from '@/lib/currentTabNavigation';
import { isWebOnlineOrderingEnabled, ONLINE_ORDERING_OFF_TEXT } from '@/lib/onlineOrdering';
import styles from './CampusServiceMenu.module.css';
import {
  campusServiceHref,
  campusServiceMatches,
  useCampusNavigationSearch,
} from '@/lib/campusNavigation';
import { primaryNavigationSection } from '@/lib/primaryNavigation';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { useOptionalAssistantWorkspace } from './AssistantWorkspaceContext';

/** The shortcut as this device writes it; the server renders the neutral form. */
const neutralShortcut = '⌘ / Ctrl K';
const noSubscription = () => () => {};
function deviceShortcut() {
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ||
    navigator.platform ||
    navigator.userAgent;
  return /mac|iphone|ipad|ipod/i.test(platform) ? '⌘K' : 'Ctrl K';
}
function useShortcutLabel() {
  return useSyncExternalStore(noSubscription, deviceShortcut, () => neutralShortcut);
}

const categoryLabels: Record<ServiceCategory, string> = {
  study: '課務',
  campus: '生活',
  connect: '交流',
  account: '帳號',
};

function ServiceMenuLink({
  service,
  href,
  currentService,
  secondary,
  onClose,
}: {
  service: CampusService & { note?: string };
  href: string;
  currentService?: string;
  secondary?: boolean;
  onClose: (href: string) => void;
}) {
  const statusId = useId();
  const foodClosed = service.href === '/food' && !isWebOnlineOrderingEnabled();
  return (
    <Link
      data-service-link
      href={href}
      aria-label={service.name}
      className={secondary ? styles.secondaryService : undefined}
      aria-describedby={foodClosed ? statusId : undefined}
      aria-current={currentService === service.href ? 'page' : undefined}
      onClick={(event) => {
        if (isCurrentTabNavigationClick(event, event.currentTarget)) onClose(href);
      }}
    >
      <span className={styles.serviceName}>{service.name}</span>
      {foodClosed ? (
        <small id={statusId} className={styles.srOnly}>
          {ONLINE_ORDERING_OFF_TEXT}
        </small>
      ) : null}
      <span aria-hidden="true">→</span>
    </Link>
  );
}

export function CampusServiceMenu() {
  const schoolLmsEnabled = useSchoolLmsReadonlyEnabled();
  const tronClassConnectEnabled = useTronClassConnectEnabled();
  const pathname = usePathname();
  const params = useSearchParams();
  const context = useCampusNavigationSearch(params);
  const currentService = visibleCampusServices(schoolLmsEnabled, tronClassConnectEnabled)
    .filter((service) => campusServiceMatches(service.href, pathname, params))
    .sort((first, second) => second.href.length - first.href.length)[0]?.href;
  const menu = useRef<HTMLDetailsElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const directoryLink = useRef<HTMLAnchorElement>(null);
  const skipToggleSideEffects = useRef(false);
  const focusSearchOnOpen = useRef(false);
  const openingPointer = useRef<string | null>(null);
  const composing = useRef(false);
  const sheet = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<ServiceCategory | 'all'>('all');
  const [restoredExpanded, setRestoredExpanded] = useState<string[]>([]);
  const id = useId();
  const shortcut = useShortcutLabel();
  const workspace = useOptionalAssistantWorkspace();
  const campus = useCampusBrowseContext({
    schoolId: params?.get('schoolId') ?? undefined,
    campus: params?.get('campus') ?? undefined,
    school: params?.get('school') ?? undefined,
  });
  function assignMenuOpen(open: boolean) {
    const element = menu.current;
    if (!element || element.open === open) return;
    focusSearchOnOpen.current = false;
    skipToggleSideEffects.current = true;
    element.open = open;
    if (open) {
      // 還原打開後，瀏覽器可能延遲派發 toggle，並在把焦點移回頁面時觸發 blur。
      setTimeout(() => {
        skipToggleSideEffects.current = false;
      }, 0);
      return;
    }
    skipToggleSideEffects.current = false;
  }
  useLayoutEffect(() => {
    const snapshot = restoreDirectorySearch('menu', pathname || '/');
    if (!snapshot) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setRestoredExpanded([]);
      return;
    }
    // Restore filters after history navigation back to this page.
    setQuery(snapshot.query.slice(0, 100));
    setCategory(snapshot.category);
    setRestoredExpanded(snapshot.expanded ?? []);
    if (!snapshot.open) return;
    const previouslyFocused = document.activeElement;
    assignMenuOpen(true);
    if (
      previouslyFocused instanceof HTMLElement &&
      previouslyFocused !== document.activeElement &&
      previouslyFocused.isConnected
    ) {
      previouslyFocused.focus({ preventScroll: true });
    }
  }, [pathname]);
  // In a short window the whole sheet scrolls and the sticky title row covers its top. The row's
  // measured height is the scroll padding, so a focused row lands just below it at any text size,
  // and never beyond the sheet itself (a fixed rem value overshoots short windows at large text).
  // The root <details> is keyed by pathname, so a navigation remounts the sheet and head: measure
  // again on each pathname, so the new nodes get the height and the observer watches the new head.
  useLayoutEffect(() => {
    const sheetElement = sheet.current;
    const headElement = head.current;
    if (!sheetElement || !headElement || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      // Fractional height, rounded up: an integer that falls short leaves the row's top edge under the head.
      const height = Math.ceil(headElement.getBoundingClientRect().height);
      sheetElement.style.setProperty('--menu-head-height', `${height}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    // Border box: the title row's vertical padding changes at short heights, which a content-box
    // observer does not report.
    observer.observe(headElement, { box: 'border-box' });
    return () => observer.disconnect();
  }, [pathname]);
  useEffect(() => {
    function dismiss(event: PointerEvent) {
      const element = menu.current;
      if (element?.open && event.target instanceof Node && !element.contains(event.target)) {
        forgetDirectorySearch('menu');
        element.open = false;
      }
    }
    function openSearch(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== 'k' ||
        (event.target instanceof Element &&
          event.target.closest(
            'input, textarea, select, [contenteditable]:not([contenteditable="false"])',
          )) ||
        document.querySelector('dialog[open]')
      )
        return;
      if (!menu.current || !search.current) return;
      event.preventDefault();
      menu.current.open = true;
      search.current.focus();
    }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', openSearch);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', openSearch);
    };
  }, []);
  const matches = searchCampusServices(query, category, schoolLmsEnabled, tronClassConnectEnabled);
  const browsing = !query.trim();
  const filtering = browsing ? category !== 'all' : true;
  const href = (path: string) => campusServiceHref(path, context);
  const directoryParams = new URLSearchParams(context);
  writeCampusServiceFilters(directoryParams, query, category);
  const directoryHref = campusServiceHref('/search', directoryParams.toString());
  const question = query.trim();
  const askHref = campusServiceHref(
    `/ai-assistant?${new URLSearchParams({ q: question })}`,
    context,
  );
  function closeMenu() {
    if (!menu.current?.open) return;
    assignMenuOpen(false);
    setQuery('');
    setCategory('all');
    setRestoredExpanded([]);
    menu.current.querySelector('summary')?.focus({ preventScroll: true });
  }
  function dismissMenu() {
    forgetDirectorySearch('menu');
    closeMenu();
  }
  function persistAndClose(destination: string) {
    rememberDirectorySearch('menu', {
      path: pathname || '/',
      destination,
      query,
      category,
      open: true,
      expanded: expandedDirectorySections(results.current),
    });
    closeMenu();
  }
  function resetSearch() {
    forgetDirectorySearch('menu');
    setQuery('');
    setCategory('all');
    setRestoredExpanded([]);
    search.current?.focus({ preventScroll: true });
  }
  function renderService(service: CampusService & { note?: string }) {
    const children = browsing
      ? secondaryCampusServices(service.href, schoolLmsEnabled, tronClassConnectEnabled)
      : [];
    return (
      <div key={service.href} className={styles.serviceEntry}>
        <ServiceMenuLink
          service={service}
          href={href(service.href)}
          currentService={currentService}
          onClose={persistAndClose}
        />
        {children.length > 0 && (
          <details
            className={styles.related}
            data-directory-section={`service:${service.href}`}
            open={
              restoredExpanded.includes(`service:${service.href}`) ||
              children.some((child) => child.href === currentService) ||
              undefined
            }
          >
            <summary aria-label={`${service.name}的相關服務`}>
              相關服務 <span>{children.length}</span>
            </summary>
            {children.map((child) => (
              <ServiceMenuLink
                key={child.href}
                service={child}
                href={href(child.href)}
                currentService={currentService}
                secondary
                onClose={persistAndClose}
              />
            ))}
          </details>
        )}
      </div>
    );
  }
  return (
    <details
      ref={menu}
      name="campus-navigation-popover"
      className={styles.menu}
      key={pathname}
      onToggle={(event) => {
        // Nested service disclosures must not reset the surrounding search or menu.
        if (event.target !== event.currentTarget) return;
        if (skipToggleSideEffects.current) return;
        if (!event.currentTarget.open) {
          focusSearchOnOpen.current = false;
          setQuery('');
          setCategory('all');
          setRestoredExpanded([]);
        } else if (focusSearchOnOpen.current) {
          focusSearchOnOpen.current = false;
          // Focus only an explicit opening. A delayed native toggle from history
          // restoration must not take focus away from the page's return target.
          search.current?.focus({ preventScroll: true });
        }
      }}
      onKeyDown={(event) => {
        if (
          event.key === 'Escape' &&
          !composing.current &&
          !event.nativeEvent.isComposing &&
          event.nativeEvent.keyCode !== 229 &&
          event.currentTarget.open
        ) {
          event.preventDefault();
          event.stopPropagation();
          dismissMenu();
        }
      }}
      onBlur={(event) => {
        if (skipToggleSideEffects.current) return;
        if (
          event.relatedTarget instanceof Node &&
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          event.currentTarget.open = false;
        }
      }}
    >
      <summary
        aria-label="搜尋與所有服務"
        aria-controls={`${id}-services`}
        aria-keyshortcuts="Control+k Meta+k"
        aria-current={primaryNavigationSection(pathname) === 'more' ? 'page' : undefined}
        onPointerDown={(event) => { openingPointer.current = event.pointerType; }}
        onPointerCancel={() => { openingPointer.current = null; }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') openingPointer.current = null;
        }}
        onClick={() => {
          // Browsing services on a phone should not immediately cover the list
          // with a software keyboard. Keyboard activation still starts typing.
          const pointer = openingPointer.current;
          openingPointer.current = null;
          focusSearchOnOpen.current =
            !menu.current?.open && pointer !== 'touch' && pointer !== 'pen';
          if (menu.current?.open) forgetDirectorySearch('menu');
        }}
      >
        <CampusIcon name="search" size={18} />
        <span className={styles.desktopLabel} aria-hidden="true">
          搜尋與所有服務
        </span>
        <kbd className={styles.triggerShortcut} aria-hidden="true">
          {shortcut}
        </kbd>
      </summary>
      <div className={styles.menuPanel} id={`${id}-services`} ref={sheet}>
        <div className={styles.menuHead} ref={head}>
          <h2>校園服務</h2>
          <button
            type="button"
            className={styles.closeButton}
            aria-label="關閉所有服務"
            onClick={dismissMenu}
          >
            <svg
              viewBox="0 0 24 24"
              width="19"
              height="19"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              aria-hidden="true"
              focusable="false"
            >
              <path d="m6 6 12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        <div className={styles.menuControls}>
          <label htmlFor={`${id}-query`} className={styles.searchLabel}>
            搜尋服務
          </label>
          <form
            className={styles.searchForm}
            role="search"
            aria-label="搜尋校園服務"
            onSubmit={(event) => {
              event.preventDefault();
              if (composing.current) return;
              // Use the same Next link as touch or
              // pointer selection, rather than introducing a second route path.
              directoryLink.current?.click();
            }}
          >
            <div className={styles.searchField}>
              <CampusIcon name="search" size={19} />
              <input
                ref={search}
                id={`${id}-query`}
                name="q"
                type="search"
                enterKeyHint="search"
                autoComplete="off"
                maxLength={100}
                value={query}
                placeholder="課表、借書、公車…"
                aria-describedby={`${id}-search-help`}
                aria-controls={`${id}-results`}
                onCompositionStart={() => {
                  composing.current = true;
                }}
                onCompositionEnd={() => {
                  composing.current = false;
                }}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  const choosingCharacters =
                    composing.current ||
                    event.nativeEvent.isComposing ||
                    event.nativeEvent.keyCode === 229;
                  if (event.key === 'Enter' && choosingCharacters) {
                    event.preventDefault();
                    return;
                  }
                  if (
                    event.key === 'ArrowDown' &&
                    !choosingCharacters &&
                    !event.altKey &&
                    !event.ctrlKey &&
                    !event.metaKey &&
                    !event.shiftKey
                  ) {
                    const first =
                      results.current?.querySelector<HTMLAnchorElement>('[data-service-link]');
                    if (first) {
                      event.preventDefault();
                      first.focus();
                    }
                  }
                }}
              />
              {query ? (
                <button
                  type="button"
                  className={styles.clearSearch}
                  onClick={() => {
                    setQuery('');
                    search.current?.focus({ preventScroll: true });
                  }}
                >
                  清除
                </button>
              ) : (
                <kbd className={styles.shortcut} aria-hidden="true">
                  {shortcut}
                </kbd>
              )}
            </div>
            <button type="submit" className={styles.submitSearch}>
              查看結果
            </button>
          </form>
          <p id={`${id}-search-help`} className={styles.srOnly}>
            輸入服務名稱或想做的事，按 Enter 查看結果。
          </p>
          <div className={styles.filters} role="group" aria-label="快速篩選服務">
            <button
              type="button"
              aria-pressed={category === 'all'}
              onClick={() => setCategory('all')}
            >
              全部
            </button>
            {SERVICE_CATEGORIES.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-label={`篩選${item.label}`}
                aria-pressed={category === item.id}
                onClick={() => setCategory(item.id)}
              >
                {categoryLabels[item.id]}
              </button>
            ))}
          </div>
          {filtering && (
            <div className={styles.resultSummary}>
              <p role="status" aria-live="polite">
                找到 {countCampusSearchResults(matches, browsing, schoolLmsEnabled, tronClassConnectEnabled)} 項服務
              </p>
              <button type="button" onClick={resetSearch}>
                清除篩選
              </button>
            </div>
          )}
        </div>
        <div
          ref={results}
          className={`${styles.menuContents}${filtering ? ` ${styles.filteredContents}` : ''}`}
          id={`${id}-results`}
          onKeyDown={(event) => {
            if (
              event.defaultPrevented ||
              event.altKey ||
              event.ctrlKey ||
              event.metaKey ||
              event.shiftKey ||
              event.nativeEvent.isComposing ||
              event.nativeEvent.keyCode === 229 ||
              !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) ||
              !(event.target instanceof HTMLAnchorElement) ||
              !event.target.hasAttribute('data-service-link')
            )
              return;
            // Collapsed related services must never receive invisible focus.
            const links = Array.from(
              event.currentTarget.querySelectorAll<HTMLAnchorElement>('[data-service-link]'),
            ).filter((link) => !link.closest('details:not([open]), [hidden], [inert]'));
            const index = links.indexOf(event.target);
            if (index < 0) return;
            const destination =
              event.key === 'Home'
                ? links[0]
                : event.key === 'End'
                  ? links.at(-1)
                  : event.key === 'ArrowUp'
                    ? index === 0
                      ? search.current
                      : links[index - 1]
                    : links[index + 1];
            if (destination) {
              event.preventDefault();
              destination.focus();
            }
          }}
        >
          <Link
            ref={directoryLink}
            href={directoryHref}
            className={styles.menuOverview}
            aria-current={pathname === '/search' ? 'page' : undefined}
            onClick={(event) => {
              if (isCurrentTabNavigationClick(event, event.currentTarget)) {
                persistAndClose(directoryHref);
              }
            }}
          >
            尋找校園服務 <span aria-hidden="true">→</span>
          </Link>
          {SERVICE_CATEGORIES.map((group) => {
            const services = matches.filter((service) => service.category === group.id);
            if (!services.length) return null;
            const entries = groupCampusServiceEntries(services, group.id, !filtering);
            const currentInMore = entries.more.some(
              (service) =>
                service.href === currentService ||
                secondaryCampusServices(service.href, schoolLmsEnabled, tronClassConnectEnabled).some(
                  (child) => child.href === currentService,
                ),
            );
            return (
              <section key={group.id} className={styles.menuGroup} aria-label={group.label}>
                <h2>{group.label}</h2>
                {entries.primary.map(renderService)}
                {entries.more.length > 0 && (
                  <details
                    className={styles.moreServices}
                    data-directory-section={`group:${group.id}`}
                    open={
                      restoredExpanded.includes(`group:${group.id}`) || currentInMore || undefined
                    }
                  >
                    <summary>
                      更多{categoryLabels[group.id]}服務 <span>{entries.more.length}</span>
                    </summary>
                    {entries.more.map(renderService)}
                  </details>
                )}
              </section>
            );
          })}
          {!matches.length && (
            <section className={styles.noResults}>
              <h3>沒有符合的服務</h3>
              <p>試試「課表」或「公車」，也可以切回全部服務。</p>
              <button type="button" className="btn" onClick={resetSearch}>
                查看全部服務
              </button>
            </section>
          )}
          {question && (
            <div className={styles.askNuni}>
              <Link
                data-service-link
                href={askHref}
                className={styles.askLink}
                aria-describedby={`${id}-ask-note`}
                onClick={(event) => {
                  if (!isCurrentTabNavigationClick(event, event.currentTarget)) return;
                  // This row disappears with the menu. Hand focus to the menu's trigger
                  // first, so closing the assistant later returns the reader there.
                  menu.current?.querySelector('summary')?.focus({ preventScroll: true });
                  // Only places the question in the assistant; the reader still sends it.
                  if (
                    workspace?.requestEntry({
                      prompt: question,
                      ...(campus.schoolId ? { schoolId: campus.schoolId } : {}),
                    })
                  ) {
                    event.preventDefault();
                    forgetDirectorySearch('menu');
                    // The assistant takes focus, so the menu closes without reclaiming it.
                    assignMenuOpen(false);
                    setQuery('');
                    setCategory('all');
                    setRestoredExpanded([]);
                    return;
                  }
                  persistAndClose(askHref);
                }}
              >
                <CampusIcon name="social" size={18} />
                <span className={styles.askText}>問 nuni「{question}」</span>
                <span aria-hidden="true">→</span>
              </Link>
              <p id={`${id}-ask-note`}>會放進助理的問題欄，不會自動送出。</p>
            </div>
          )}
        </div>
      </div>
    </details>
  );
}
