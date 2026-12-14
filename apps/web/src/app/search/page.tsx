'use client';

import { useCampusLmsMode } from '@/components/SchoolLmsReadonlyProvider';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';

import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CampusSemanticResult } from '@campus/shared/src/campusSemantic';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { SiteShell } from '@/components/SiteShell';
import { useCampusFinderAccount, useCampusFinderDraftScope } from '@/lib/useCampusFinderAccount';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { findSchoolsByCode } from '@campus/shared/src/schools';
import { interpretCampusRequest } from '@/lib/campusIntentClient';
import {
  forgetDirectorySearch,
  rememberDirectorySearch,
  restoreDirectorySearch,
  expandedDirectorySections,
} from '@/lib/campusDirectorySearch';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { useSignInOptions } from '@/lib/signInOptions';
import { VoiceDictationButton } from '@/components/VoiceDictationButton';
import { CampusIcon } from '@/components/CampusIcon';
import { resolveCampusActions, getQuickCampusActions } from '@/lib/quickCampusActions';
import {
  clearSearchResultReturn,
  finishSearchFilterArrival,
  getSearchHistoryEntryKey,
  rememberSearchResultReturn,
  replaceSearchHistoryQuery,
  supersedeSearchResultReturn,
  useSearchResultReturn,
} from './searchResultReturn';
import styles from './search.module.css';
import {
  SERVICE_CATEGORIES,
  directoryServiceStatus,
  searchCampusServices,
  secondaryCampusServices,
  countCampusSearchResults,
  groupCampusServiceEntries,
  writeCampusServiceFilters,
  readCampusServiceFilters,
  serviceAccessLabel,
  type ServiceCategory,
  type CampusService,
} from '@/lib/campusServices';

function filtersFromUrlOrSession(params: URLSearchParams, pathname: string, scope: string) {
  const fromUrl = readCampusServiceFilters(params);
  if (fromUrl.query || fromUrl.category !== 'all') return fromUrl;
  const snapshot = restoreDirectorySearch('search', pathname, scope);
  if (!snapshot) return fromUrl;
  return { query: snapshot.query.slice(0, 100), category: snapshot.category };
}

function ServiceDirectory() {
  const tronClassConnectEnabled = useTronClassConnectEnabled();
  const params = useSearchParams();
  const account = useCampusFinderAccount();
  const selection = useOptionalSelectedSchool();
  const { uid, platformAudience } = account;
  const campusReady = !selection || (!selection.loading && selection.catalogStatus === 'ready');
  const canInterpret = account.canInterpret && campusReady;
  // A visitor's question is answered on their device, so asking needs no account.
  const visitorCanAsk = campusReady && account.status === 'guest';
  const canRemember = account.canRemember && campusReady;
  const searchInput = useRef<HTMLInputElement>(null);
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  const composition = useRef<{
    scope: string;
    filters: ReturnType<typeof readCampusServiceFilters>;
  } | null>(null);
  const directory = useRef<HTMLDivElement>(null);
  const [restoredExpanded, setRestoredExpanded] = useState<string[]>([]);
  const requestSequence = useRef(0);
  useEffect(
    () => () => {
      requestSequence.current += 1;
    },
    [],
  );
  const schoolSearch = useCampusNavigationSearch(params);
  const lmsMode = useCampusLmsMode(schoolSearch);
  const studentIdOptions = useSignInOptions(undefined, true, 'school');
  // 靜宜的 TronClass 登入也是學校帳號，只在選了靜宜時查詢。
  const campusLogin = useSignInOptions('pu', selection?.selectedSchoolId === 'pu', 'school').campusAccountLogin;
  const options = { ...studentIdOptions, campusAccountLogin: campusLogin };
  const queryString = params.toString();
  const schoolParams = new URLSearchParams(schoolSearch);
  const requestedCampus = schoolParams.get('campus') || schoolParams.get('schoolId');
  const legacySchool = schoolParams.get('school') || '';
  const legacyMatches = findSchoolsByCode(legacySchool);
  const campusId = selection
    ? selection.selectedSchool?.id || ''
    : requestedCampus
      ? ['all', 'personal'].includes(requestedCampus)
        ? ''
        : requestedCampus
      : legacyMatches.length === 1
        ? legacyMatches[0].id
        : legacySchool;
  const storageScope = JSON.stringify([account.ownerScope, schoolSearch]);
  const draftScope = useCampusFinderDraftScope(account.ownerScope, campusReady ? campusId : null);
  const [confirmedScope, setConfirmedScope] = useState(
    account.canRemember ? { draftScope, ownerScope: account.ownerScope } : null,
  );
  const restoredFilters = useRef<{ scope: string; queryString: string } | null>(null);
  const editedFilters = useRef<{
    scope: string;
    queryString: string;
  } | null>(null);
  const historyRestoration = useRef<{
    queryString: string;
    entryKey: string | null;
  } | null>(null);
  const [filters, setFilters] = useState(() => ({
    scope: draftScope,
    ...readCampusServiceFilters(new URLSearchParams(queryString)),
  }));
  const { query, category } =
    filters.scope === draftScope || confirmedScope === null
      ? filters
      : { query: '', category: 'all' as const };
  const returnScope = JSON.stringify([account.ownerScope, schoolSearch, campusId]);
  const filterArrival = useSearchResultReturn({
    directory,
    resultsHeading,
    scope: returnScope,
    ready: canRemember,
    blocked:
      account.status === 'error' ||
      account.status === 'signing-out' ||
      selection?.catalogStatus === 'error',
    queryString,
    query,
    category,
    composition,
  });
  const term = query.trim();
  const semanticScope = JSON.stringify([
    account.responseScope,
    schoolSearch,
    Boolean(selection?.loading),
    selection?.catalogStatus,
  ]);
  const currentScope = useRef(semanticScope);
  const [analysis, setAnalysis] = useState<{
    scope: string;
    term: string;
    status: 'pending' | 'ready' | 'error';
    result?: CampusSemanticResult;
  } | null>(null);
  useLayoutEffect(() => {
    if (!account.canRemember) return;
    const changedScope = confirmedScope !== null && confirmedScope.draftScope !== draftScope;
    const changedOwner = confirmedScope !== null && confirmedScope.ownerScope !== account.ownerScope;
    const restoring = historyRestoration.current;
    const isHistoryArrival =
      restoring !== null &&
      restoring.entryKey === getSearchHistoryEntryKey() &&
      restoring.queryString === new URLSearchParams(window.location.search).toString();
    if (confirmedScope === null) {
      // Bind edits made during initial account resolution without treating them as an account switch.
      if (editedFilters.current) editedFilters.current.scope = draftScope;
      if (composition.current) composition.current.scope = draftScope;
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setFilters((current) =>
        current.scope === draftScope ? current : { ...current, scope: draftScope },
      );
    }
    if (confirmedScope === null || changedScope) {
      setConfirmedScope({ draftScope, ownerScope: account.ownerScope });
    }
    // On a campus traversal the browser already selected the arriving entry.
    // Keep its saved return and restore its URL filters under the new draft scope.
    if (changedScope && (changedOwner || !isHistoryArrival)) {
      if (changedOwner) clearSearchResultReturn();
      else supersedeSearchResultReturn();
      editedFilters.current = null;
      historyRestoration.current = null;
      composition.current = null;
      forgetDirectorySearch('search');
      const url = new URL(window.location.href);
      writeCampusServiceFilters(url.searchParams, '', 'all');
      try {
        replaceSearchHistoryQuery(url);
      } catch {
        // The current input is still cleared when History access is unavailable.
      }
      restoredFilters.current = { scope: draftScope, queryString };
      setFilters({ scope: draftScope, query: '', category: 'all' });
      setRestoredExpanded([]);
      return;
    }
    if (!campusReady) return;
    // A real Back/Forward traversal wins over queued acknowledgements of earlier typing.
    if (isHistoryArrival && queryString !== restoring.queryString) return;
    historyRestoration.current = null;
    if (filterArrival) {
      // An accepted filter arrival supersedes any draft, including an active
      // composition whose end event may still arrive after this render.
      restoredFilters.current = { scope: draftScope, queryString };
      editedFilters.current = null;
      composition.current = null;
      const next =
        filterArrival.saved?.filters ?? readCampusServiceFilters(new URLSearchParams(queryString));
      const expanded = restoreDirectorySearch('search', '/search', storageScope)?.expanded ?? [];
      if (filterArrival.explicitSync) {
        requestSequence.current += 1;
        setAnalysis(null);
        // Persist the URL's filters, including an intentional empty query.
        rememberDirectorySearch('search', {
          path: '/search',
          destination: '/search',
          ...next,
          open: false,
          scope: storageScope,
          expanded,
        });
      }
      setFilters({ scope: draftScope, ...next });
      setRestoredExpanded(expanded);
      finishSearchFilterArrival(filterArrival);
      return;
    }
    if (
      restoredFilters.current?.scope === draftScope &&
      restoredFilters.current.queryString === queryString
    )
      return;
    restoredFilters.current = { scope: draftScope, queryString };
    const edited = editedFilters.current;
    // Router rendering can lag any number of keystrokes. While the browser is still at
    // our latest published URL, an older acknowledgement cannot replace the current draft.
    // External navigation changes that URL; Back/Forward is handled separately above.
    if (
      edited?.scope === draftScope &&
      new URLSearchParams(window.location.search).toString() === edited.queryString
    )
      return;
    editedFilters.current = null;
    // First arrival keeps an explicitly shared URL; later returns require the same account/campus.
    const urlParams = new URLSearchParams(queryString);
    const next = isHistoryArrival
      ? readCampusServiceFilters(urlParams)
      : filtersFromUrlOrSession(urlParams, window.location.pathname || '/search', storageScope);
    setFilters({ scope: draftScope, ...next });
    setRestoredExpanded(
      restoreDirectorySearch('search', window.location.pathname || '/search', storageScope)
        ?.expanded ?? [],
    );
  }, [
    account.canRemember,
    account.ownerScope,
    campusReady,
    confirmedScope,
    draftScope,
    queryString,
    filterArrival,
    storageScope,
  ]);
  useLayoutEffect(() => {
    currentScope.current = semanticScope;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAnalysis(null);
    return () => {
      requestSequence.current += 1;
    };
  }, [semanticScope]);
  useEffect(() => {
    function restoreHistoryFilters() {
      if (window.location.pathname !== '/search') return;
      const restored = new URLSearchParams(window.location.search);
      const source = restored.toString();
      const next = readCampusServiceFilters(restored);
      const expanded = canRemember
        ? (restoreDirectorySearch('search', '/search', storageScope)?.expanded ?? [])
        : [];
      requestSequence.current += 1;
      composition.current = null;
      setAnalysis(null);
      // An empty history entry is intentionally empty, even if a session draft exists.
      historyRestoration.current = {
        queryString: source,
        entryKey: getSearchHistoryEntryKey(),
      };
      editedFilters.current = { scope: draftScope, queryString: source };
      setFilters({ scope: draftScope, ...next });
      setRestoredExpanded(expanded);
      if (canRemember) {
        rememberDirectorySearch('search', {
          path: '/search',
          destination: '/search',
          ...next,
          open: false,
          scope: storageScope,
          expanded,
        });
      } else {
        forgetDirectorySearch('search');
      }
    }
    window.addEventListener('popstate', restoreHistoryFilters);
    return () => window.removeEventListener('popstate', restoreHistoryFilters);
  }, [canRemember, draftScope, storageScope]);
  const active = analysis?.scope === semanticScope && analysis.term === term ? analysis : null;
  const semantic = active?.status === 'ready' ? active.result : undefined;
  const matches = searchCampusServices(query, category, lmsMode, tronClassConnectEnabled);
  const browsing = !term;
  const assistantHref = campusServiceHref(
    '/ai-assistant?q=' + encodeURIComponent(term),
    schoolSearch,
  );
  const directoryCount = countCampusSearchResults(
    matches,
    browsing,
    lmsMode,
    tronClassConnectEnabled,
  );
  const suggested =
    semantic?.status === 'understood'
      ? resolveCampusActions(semantic.destinations, lmsMode, tronClassConnectEnabled)
      : getQuickCampusActions(
          query,
          lmsMode,
          platformAudience ? 'platform' : 'school',
          tronClassConnectEnabled,
        ).filter((action) => !matches.some((match) => match.href === action.href));

  async function analyze(text: string) {
    const utterance = text.trim().slice(0, 100);
    if (!canInterpret || !utterance) return;
    const request = ++requestSequence.current;
    const scope = semanticScope;
    setAnalysis({ scope, term: utterance, status: 'pending' });
    try {
      const result = await interpretCampusRequest({
        uid,
        schoolId: new URLSearchParams(schoolSearch).get('schoolId') || '',
        utterance,
      });
      if (request === requestSequence.current && currentScope.current === scope) {
        setAnalysis({ scope, term: utterance, status: 'ready', result });
      }
    } catch {
      if (request === requestSequence.current && currentScope.current === scope) {
        setAnalysis({ scope, term: utterance, status: 'error' });
      }
    }
  }
  function updateFilters(
    next: { query: string; category: ServiceCategory | 'all' },
    persist = true,
  ) {
    supersedeSearchResultReturn();
    requestSequence.current += 1;
    setAnalysis(null);
    setFilters({ scope: draftScope, ...next });
    const url = new URL(window.location.href);
    const currentQuery = url.searchParams.toString();
    writeCampusServiceFilters(url.searchParams, next.query, next.category);
    const destination = `${url.pathname}${url.search}${url.hash}`;
    const shouldPublish =
      persist &&
      destination !== `${window.location.pathname}${window.location.search}${window.location.hash}`;
    editedFilters.current = {
      scope: draftScope,
      queryString: shouldPublish ? url.searchParams.toString() : currentQuery,
    };
    historyRestoration.current = null;
    if (shouldPublish) {
      try {
        // Next copies its own routing state; passing that private state back skips URL sync.
        window.history.replaceState(null, '', destination);
      } catch {
        // Keep the draft through account/campus resolution even when History access is denied.
        editedFilters.current.queryString = currentQuery;
      }
    }
    if (!persist) return;
    if (canRemember && (next.query || next.category !== 'all')) {
      rememberDirectorySearch('search', {
        path: '/search',
        destination: '/search',
        query: next.query,
        category: next.category,
        open: false,
        scope: storageScope,
      });
    } else {
      forgetDirectorySearch('search');
    }
  }
  function resetFilters() {
    setRestoredExpanded([]);
    updateFilters({ query: '', category: 'all' });
    searchInput.current?.focus();
  }
  function rememberLeaving(
    href: string,
    kind: 'service' | 'suggested' | 'assistant',
  ) {
    if (!canRemember) return;
    rememberSearchResultReturn({
      scope: returnScope,
      filters: { query, category },
      href,
      kind,
    });
    rememberDirectorySearch('search', {
      path: '/search',
      destination: href,
      query,
      category,
      open: false,
      scope: storageScope,
      expanded: expandedDirectorySections(directory.current),
    });
  }
  function serviceStatus(service: Pick<CampusService, 'href' | 'access'> & { text?: string; note?: string }) {
    const { notes } = directoryServiceStatus(service);
    const access = serviceAccessLabel(service.access, options);
    return [...notes.filter((note) => note !== access), access].join(' · ');
  }
  function accessDescriptionId(href: string, kind: 'service' | 'suggested' = 'service') {
    return `${kind}-access-${href.replace(/[^a-z0-9]+/gi, '-')}`;
  }
  function renderServiceLink(service: CampusService & { note?: string }, secondary = false) {
    const status = serviceStatus(service);
    const nameId = `service-name-${service.href.replace(/[^a-z0-9]+/gi, '-')}`;
    const accessId = accessDescriptionId(service.href);
    return (
      <Link
        key={service.href}
        className={`${styles.service}${secondary ? ` ${styles.secondaryService}` : ''}`}
        href={campusServiceHref(service.href, schoolSearch)}
        data-search-return-kind="service"
        aria-labelledby={nameId}
        aria-describedby={accessId}
        onNavigate={() => rememberLeaving(campusServiceHref(service.href, schoolSearch), 'service')}
      >
        <div>
          <h3 id={nameId}>{service.name}</h3>
          <small id={accessId} className={styles.srOnly}>
            {status}
          </small>
        </div>
        <span aria-hidden="true">→</span>
      </Link>
    );
  }
  function renderService(service: CampusService) {
    const children = browsing
      ? secondaryCampusServices(service.href, lmsMode, tronClassConnectEnabled)
      : [];
    return (
      <div key={service.href} className={styles.serviceEntry}>
        {renderServiceLink(service)}
        {children.length > 0 && (
          <details
            className={styles.related}
            data-directory-section={`service:${service.href}`}
            open={restoredExpanded.includes(`service:${service.href}`) || undefined}
          >
            <summary aria-label={`${service.name}的相關服務`}>
              相關服務 <span>{children.length}</span>
            </summary>
            {children.map((child) => renderServiceLink(child, true))}
          </details>
        )}
      </div>
    );
  }
  return (
    <SiteShell title="所有服務">
      <div ref={directory} className={styles.directory}>
        <form
          className={styles.searchPanel}
          role="search"
          aria-label="尋找服務"
          onSubmit={(event) => {
            event.preventDefault();
            if (composition.current !== null) return;
            resultsHeading.current?.focus();
          }}
        >
          <label htmlFor="service-search">想找什麼？</label>
          <div className={styles.queryRow}>
            <div className={styles.queryField}>
              <CampusIcon name="search" size={21} />
              <input
                ref={searchInput}
                id="service-search"
                className={styles.searchInput}
                type="search"
                value={query}
                maxLength={100}
                autoComplete="off"
                enterKeyHint="search"
                placeholder="借書、教室、公車…"
                aria-describedby="service-search-help"
                aria-controls="service-search-results"
                onChange={(event) =>
                  updateFilters(
                    { query: event.target.value, category },
                    composition.current === null,
                  )
                }
                onCompositionStart={() => {
                  composition.current ??= { scope: draftScope, filters: { query, category } };
                }}
                onCompositionEnd={(event) => {
                  const scope = composition.current?.scope;
                  composition.current = null;
                  if (scope === draftScope)
                    updateFilters({ query: event.currentTarget.value, category });
                }}
                onKeyDown={(event) => {
                  const composing =
                    event.nativeEvent.isComposing || composition.current !== null;
                  if (event.key === 'Enter' && (composing || event.keyCode === 229)) {
                    event.preventDefault();
                  }
                  if (event.key === 'Escape' && !composing && query) {
                    event.preventDefault();
                    updateFilters({ query: '', category });
                  }
                }}
              />
              {query && (
                <button
                  type="button"
                  className={styles.clearSearch}
                  aria-label="清除搜尋"
                  onClick={() => {
                    updateFilters({ query: '', category });
                    searchInput.current?.focus();
                  }}
                >
                  清除
                </button>
              )}
            </div>
            <div className={styles.queryActions}>
              <VoiceDictationButton
                onTranscript={(text) => {
                  const next = text.slice(0, 100);
                  updateFilters({ query: next, category: 'all' });
                  if (canInterpret) void analyze(next);
                }}
              />
              <button type="submit" className={styles.searchSubmit}>
                查看結果
              </button>
            </div>
          </div>
          <p id="service-search-help" className={styles.srOnly}>
            輸入服務名稱或想做的事，按 Enter 查看結果。
          </p>
          <div className={styles.filters} role="group" aria-label="服務分類">
            {[{ id: 'all', label: '全部' }, ...SERVICE_CATEGORIES].map((item) => (
              <button
                type="button"
                key={item.id}
                aria-pressed={category === item.id}
                aria-controls="service-search-results"
                onClick={() =>
                  updateFilters({ query, category: item.id as ServiceCategory | 'all' })
                }
              >
                {item.label}
              </button>
            ))}
          </div>
          {((!campusReady && selection?.catalogStatus === 'error') || account.status === 'error') && (
            <p className={styles.voiceHelp} role="status">
              {account.status === 'error' ? '暫時無法確認帳號。' : '暫時無法確認校園。'}
            </p>
          )}
          {campusReady && account.status === 'guest' && term && (
            <p className={styles.voiceHelp}>
              輸入或語音轉寫後會搜尋服務；找不到時可以把整句問題交給 nuni，不用登入。
            </p>
          )}
          {term && (canInterpret || (campusReady && account.canUseAssistant)) && (
            <div className={styles.assistantActions}>
              {canInterpret && (
                <button
                  type="button"
                  className={styles.aiButton}
                  disabled={active?.status === 'pending'}
                  onClick={() => void analyze(term)}
                >
                  {active?.status === 'pending' ? '搜尋中…' : '找相關服務'}
                </button>
              )}
              {campusReady && account.canUseAssistant && (
                <Link
                  className={styles.assistantLink}
                  href={assistantHref}
                  data-search-return-kind="assistant"
                  onNavigate={() => rememberLeaving(assistantHref, 'assistant')}
                >
                  交給 nuni
                </Link>
              )}
            </div>
          )}
        </form>
        <div id="service-search-results" className={styles.results}>
          <div className={styles.resultSummary}>
            <div>
              <h2 ref={resultsHeading} tabIndex={-1} className={styles.resultTitle}>
                {term || category !== 'all' ? '搜尋結果' : '服務目錄'}
              </h2>
              <p
                className={term || category !== 'all' ? undefined : styles.srOnly}
                role="status"
                aria-live="polite"
                aria-atomic="true"
              >
                找到 {directoryCount} 項服務
              </p>
            </div>
            {(term || category !== 'all') && (
              <button type="button" onClick={resetFilters}>
                清除篩選
              </button>
            )}
          </div>
          {semantic?.source === 'model' &&
            (semantic.status === 'clarify' ? (
              <section className={styles.smartResults} aria-label="需要再確認">
                <h2>需要再確認</h2>
                <p>{semantic.clarifyingQuestion || semantic.summary}</p>
              </section>
            ) : (
              // Announced to assistive technology only; the suggestions below are the visible result.
              <p className={styles.srOnly} role="status">
                {semantic.summary}
              </p>
            ))}
          {term && suggested.length > 0 && (
            <section className={styles.smartResults} aria-label="根據需求推薦的服務">
              <h2>你可能想做</h2>
              <div className={styles.smartGrid}>
                {suggested.map((action) => {
                  const nameId = `suggested-name-${action.href.replace(/[^a-z0-9]+/gi, '-')}`;
                  const accessId = accessDescriptionId(action.href, 'suggested');
                  const preview = semantic?.previews?.find(
                    (item) => item.destination === action.destination,
                  );
                  const previewId = preview ? `${accessId}-preview` : undefined;
                  return (
                    <Link
                      key={action.href}
                      href={campusServiceHref(action.href, schoolSearch)}
                      className={styles.smartAction}
                      data-search-return-kind="suggested"
                      aria-labelledby={previewId ? `${nameId} ${previewId}` : nameId}
                      aria-describedby={accessId}
                      onNavigate={() =>
                        rememberLeaving(campusServiceHref(action.href, schoolSearch), 'suggested')
                      }
                    >
                      <strong id={nameId}>{action.name}</strong>
                      <small id={accessId} className={styles.srOnly}>
                        {serviceStatus(action)}
                      </small>
                      {preview ? (
                        <span id={previewId} className={styles.preview}>
                          <span>
                            {preview.source === 'campus-platform' ? 'nuni 資料' : '接通狀態'}：
                            {preview.message}
                          </span>
                          {preview.items.map((item, index) => (
                            <span key={index} className={styles.previewItem}>
                              {item.title}
                              {item.detail ? ' · ' + item.detail : ''}
                            </span>
                          ))}
                        </span>
                      ) : null}
                      <span aria-hidden="true">→</span>
                    </Link>
                  );
                })}
              </div>
              <p>這些連結只會開啟對應功能，不會自動提交資料。AI 也不代表已查到即時校務狀態。</p>
            </section>
          )}
          {options.error && (
            <div role="alert">
              <p>暫時無法確認學校登入方式，公開資訊仍可瀏覽。</p>
              <button type="button" className="btn" onClick={options.retry}>
                重新確認登入方式
              </button>
            </div>
          )}
          {matches.length ? (
            SERVICE_CATEGORIES.map((group) => {
              const services = matches.filter((service) => service.category === group.id);
              if (!services.length) return null;
              const entries = groupCampusServiceEntries(
                services,
                group.id,
                browsing && category === 'all',
              );
              return (
                <section
                  className={styles.category}
                  key={group.id}
                  aria-labelledby={`category-${group.id}`}
                >
                  <div className={styles.categoryHeading}>
                    <h2 id={`category-${group.id}`}>{group.label}</h2>
                  </div>
                  <div className={styles.categoryContent}>
                    <div className={styles.services}>{entries.primary.map(renderService)}</div>
                    {entries.more.length > 0 && (
                      <details
                        className={styles.moreServices}
                        data-directory-section={`group:${group.id}`}
                        open={restoredExpanded.includes(`group:${group.id}`) || undefined}
                      >
                        <summary>
                          更多{group.label}服務 <span>{entries.more.length}</span>
                        </summary>
                        <div className={styles.services}>{entries.more.map(renderService)}</div>
                      </details>
                    )}
                  </div>
                </section>
              );
            })
          ) : (
            <section className={styles.empty}>
              <h2>{suggested.length ? '沒有完全相符的服務' : '沒有符合的服務'}</h2>
              <p>
                {suggested.length
                  ? '你可以先使用上方推薦的入口，或調整關鍵字繼續找。'
                  : '試試「課表」或「公車」等關鍵字，也可以清除篩選，查看所有服務。'}
                {term && visitorCanAsk && '這裡找的是服務入口；整句的問題可以直接問 nuni。'}
              </p>
              <div className={styles.assistantActions}>
                <button type="button" className="btn primary" onClick={resetFilters}>
                  查看所有服務
                </button>
                {term && visitorCanAsk && (
                  <Link
                    className={styles.assistantLink}
                    href={assistantHref}
                    data-search-return-kind="assistant"
                    onNavigate={() => rememberLeaving(assistantHref, 'assistant')}
                  >
                    問 nuni
                  </Link>
                )}
              </div>
            </section>
          )}
        </div>
      </div>
    </SiteShell>
  );
}

export default function SearchPage() {
  return (
    <Suspense fallback={<p role="status">正在讀取服務…</p>}>
      <ServiceDirectory />
    </Suspense>
  );
}
