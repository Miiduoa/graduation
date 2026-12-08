'use client';

import Link from 'next/link';
import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  ASSISTANT_EXPERIENCE_CATEGORIES,
  filterAssistantExperiences,
  type AssistantExperience,
  type AssistantExperienceCategory,
} from '@campus/shared/src/assistantExperiences';
import {
  ASSISTANT_ROLE_WORKFLOWS,
  assistantTaskProfileForWorkContext,
  type AssistantWorkContext,
} from '@campus/shared/src/assistantRoleWorkflows';
import { getAssistantService } from '@campus/shared/src/assistantServices';
import { CampusIcon, type CampusIconName } from './CampusIcon';
import { useSchoolLmsReadonlyEnabled } from './SchoolLmsReadonlyProvider';
import { useTronClassConnectEnabled } from './TronClassConnectProvider';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import {
  EVERYDAY_SERVICE_HREFS,
  SERVICE_CATEGORIES,
  directoryServiceStatus,
  flattenCampusServices,
  presentCampusService,
  searchCampusServices,
  type ServiceCategory,
} from '@/lib/campusServices';
import { isImeComposing } from '@/lib/imeSafeEnter';
import { isCurrentTabNavigationClick } from '@/lib/currentTabNavigation';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { useOptionalAssistantWorkspace } from './AssistantWorkspaceContext';
import { useDirectoryVisit } from './DirectoryVisit';
import { Skeleton } from './ui/Skeleton';
import { StatusView } from './ui/StatusView';
import styles from './ExploreExperiences.module.css';

type Filters = {
  category: AssistantExperienceCategory | 'all';
  workContext: AssistantWorkContext | 'all';
  query: string;
};

const categoryIcons: Record<AssistantExperienceCategory, CampusIconName> = {
  plan: 'calendar',
  study: 'course',
  campus: 'map',
  connect: 'people',
  work: 'services',
};

const serviceCategoryIcons: Record<ServiceCategory, CampusIconName> = {
  study: 'course',
  campus: 'map',
  connect: 'announcements',
  account: 'profile',
};

/** Short chip labels; the three everyday roles come first. */
const roleLabels: Record<AssistantWorkContext, string> = {
  student: '學生',
  teacher: '老師',
  staff: '職員',
  merchant: '店家',
  club: '社團幹部',
  operator: '平台管理',
};
const primaryRoles: readonly AssistantWorkContext[] = ['student', 'teacher', 'staff'];
const moreRoles: readonly AssistantWorkContext[] = ASSISTANT_ROLE_WORKFLOWS.map(
  (workflow) => workflow.id,
).filter((role) => !primaryRoles.includes(role));

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]') !==
      null
  );
}

function readFilters(search: URLSearchParams): Filters {
  const category = search.get('category');
  const workContext = search.get('workContext');
  return {
    category: ASSISTANT_EXPERIENCE_CATEGORIES.some((item) => item.id === category)
      ? (category as AssistantExperienceCategory)
      : 'all',
    workContext: ASSISTANT_ROLE_WORKFLOWS.some((item) => item.id === workContext)
      ? (workContext as AssistantWorkContext)
      : 'all',
    query: Array.from(search.get('q') ?? '')
      .filter((character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127)
      .join('')
      .slice(0, 100),
  };
}

function experienceWorkContext(
  experience: AssistantExperience,
  context: Filters['workContext'],
): AssistantWorkContext {
  return experience.workContext === 'all'
    ? context === 'all'
      ? 'student'
      : context
    : experience.workContext;
}

function directoryStatusText(service: Parameters<typeof directoryServiceStatus>[0]) {
  const status = directoryServiceStatus(service);
  return [...status.notes, status.access].join(' ');
}

function experienceHref(
  experience: AssistantExperience,
  scope: string,
  context: Filters['workContext'],
) {
  const workContext = experienceWorkContext(experience, context);
  const search = new URLSearchParams({
    q: experience.prompt,
    taskProfile: assistantTaskProfileForWorkContext(workContext),
  });
  return campusServiceHref(`/ai-assistant?${search}`, scope);
}

export function ExploreExperiences() {
  const params = useSearchParams();
  const queryString = params?.toString() ?? '';
  const campusSearch = useCampusNavigationSearch(params);
  const campus = useCampusBrowseContext({
    schoolId: params?.get('schoolId') ?? undefined,
    campus: params?.get('campus') ?? undefined,
    school: params?.get('school') ?? undefined,
  });
  const workspace = useOptionalAssistantWorkspace();
  const visit = useDirectoryVisit();
  const content = useRef<HTMLDivElement>(null);
  const schoolLmsEnabled = useSchoolLmsReadonlyEnabled();
  const tronClassConnectEnabled = useTronClassConnectEnabled();
  const id = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  // Text an input method is still composing; filtering waits for the final characters.
  const [composing, setComposing] = useState<string | null>(null);
  const composingNow = useRef(false);
  const [showMoreRoles, setShowMoreRoles] = useState(false);
  const focusMoreRoles = useRef(false);
  const firstMoreRole = useRef<HTMLButtonElement>(null);
  const [selection, setSelection] = useState(() => ({
    queryString,
    filters: readFilters(new URLSearchParams(queryString)),
    pendingUrls: [] as string[],
  }));
  const acknowledgedIndex = selection.pendingUrls.indexOf(queryString);
  const filters =
    selection.queryString === queryString || acknowledgedIndex >= 0
      ? selection.filters
      : readFilters(new URLSearchParams(queryString));
  if (selection.queryString !== queryString) {
    setSelection({
      queryString,
      filters,
      pendingUrls: acknowledgedIndex >= 0 ? selection.pendingUrls.slice(acknowledgedIndex + 1) : [],
    });
  }

  useEffect(() => {
    function restoreFilters() {
      const source = window.location.search.slice(1);
      composingNow.current = false;
      setComposing(null);
      setSelection((current) => ({
        ...current,
        filters: readFilters(new URLSearchParams(source)),
        pendingUrls: current.queryString === source ? [] : [source],
      }));
    }
    window.addEventListener('popstate', restoreFilters);
    return () => window.removeEventListener('popstate', restoreFilters);
  }, []);

  // Rows that arrive after the first paint fade in; the first render stays still.
  useEffect(() => {
    content.current?.setAttribute('data-settled', '');
  }, []);

  useEffect(() => {
    if (!showMoreRoles || !focusMoreRoles.current) return;
    focusMoreRoles.current = false;
    firstMoreRole.current?.focus();
  }, [showMoreRoles]);

  // '/' focuses the search, except while typing or while the assistant is open.
  const assistantOpen = Boolean(workspace?.open);
  useEffect(() => {
    if (assistantOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey || isImeComposing(event)) return;
      if (isEditableTarget(event.target) || isEditableTarget(document.activeElement)) return;
      // Never pull focus out from under an open dialog.
      if (document.querySelector('dialog[open], [aria-modal="true"]')) return;
      event.preventDefault();
      searchInput.current?.focus();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [assistantOpen]);

  function updateFilters(next: Filters) {
    const search = new URLSearchParams(queryString);
    for (const key of ['school', 'schoolId', 'campus']) search.delete(key);
    new URLSearchParams(campusSearch).forEach((value, key) => search.set(key, value));
    if (next.category === 'all') search.delete('category');
    else search.set('category', next.category);
    if (next.workContext === 'all') search.delete('workContext');
    else search.set('workContext', next.workContext);
    if (next.query) search.set('q', next.query);
    else search.delete('q');
    const nextQuery = search.toString();
    setSelection((current) => ({
      queryString,
      filters: next,
      pendingUrls: [...current.pendingUrls, nextQuery].slice(-20),
    }));
    try {
      window.history.replaceState(
        window.history.state,
        '',
        `/explore${nextQuery ? `?${nextQuery}` : ''}`,
      );
    } catch {
      // Filtering remains usable when browser history is unavailable.
    }
  }

  const experiences = filterAssistantExperiences(filters);
  const services = flattenCampusServices(schoolLmsEnabled, tronClassConnectEnabled).map(
    presentCampusService,
  );
  const term = filters.query.trim();
  const experienceDestinations = new Set(
    experiences.map((item) => getAssistantService(item.serviceId)?.href),
  );
  const matches = term
    ? searchCampusServices(term, 'all', schoolLmsEnabled, tronClassConnectEnabled).filter(
        (item) => !experienceDestinations.has(item.href),
      )
    : [];
  const directoryHref = campusServiceHref(
    term ? `/search?${new URLSearchParams({ q: term })}` : '/search',
    campusSearch,
  );
  const filtering = filters.category !== 'all' || filters.workContext !== 'all' || Boolean(term);
  const visibleRoles =
    showMoreRoles || moreRoles.includes(filters.workContext as AssistantWorkContext)
      ? [...primaryRoles, ...moreRoles]
      : primaryRoles;
  const hintId = `${id}-hint`;

  function rememberService(event: MouseEvent<HTMLAnchorElement>, row: string) {
    if (!isCurrentTabNavigationClick(event, event.currentTarget)) return;
    const back = new URLSearchParams(campusSearch);
    if (filters.category !== 'all') back.set('category', filters.category);
    if (filters.workContext !== 'all') back.set('workContext', filters.workContext);
    if (filters.query) back.set('q', filters.query);
    visit?.remember({
      journey: 'life',
      source: 'explore',
      serviceHref: row,
      destination: event.currentTarget.pathname + event.currentTarget.search,
      returnHref: `/explore${back.size ? `?${back}` : ''}`,
    });
  }

  useLayoutEffect(() => {
    if (!visit?.restoreRow) return;
    const target = Array.from(
      content.current?.querySelectorAll<HTMLAnchorElement>('[data-experience-return]') ?? [],
    ).find((link) => link.dataset.experienceReturn === visit.restoreRow);
    if (!target) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    visit.finishReturn();
  }, [visit]);

  // A search that finds nothing at all says so once, above the groups. The
  // chips stay visible, so the reader can still widen the category or role.
  const nothingFound = Boolean(term) && experiences.length === 0 && matches.length === 0;
  const narrowed = filters.category !== 'all' || filters.workContext !== 'all';

  return (
    <div ref={content} className={styles.explore}>
      <section className={styles.finder} aria-label="搜尋探索內容">
        <label className={styles.searchField}>
          <CampusIcon name="search" size={20} />
          <span className={styles.srOnly}>尋找想做的事</span>
          <input
            ref={searchInput}
            type="search"
            value={composing ?? filters.query}
            placeholder="搜尋服務或想做的事…"
            maxLength={100}
            enterKeyHint="search"
            aria-keyshortcuts="/"
            onCompositionStart={(event) => {
              composingNow.current = true;
              setComposing(event.currentTarget.value);
            }}
            onCompositionEnd={(event) => {
              composingNow.current = false;
              setComposing(null);
              updateFilters({ ...filters, query: event.currentTarget.value });
            }}
            onChange={(event) => {
              if (composingNow.current || (event.nativeEvent as InputEvent).isComposing === true) {
                setComposing(event.target.value);
                return;
              }
              setComposing(null);
              updateFilters({ ...filters, query: event.target.value });
            }}
          />
          <kbd className={styles.slash} aria-hidden="true">
            /
          </kbd>
        </label>
        <div className={styles.resultsSummary}>
          <p role="status">
            <span key={`${experiences.length}:${matches.length}`} className={styles.count}>
              {experiences.length} 個助理範例
              {matches.length > 0 && ` · ${matches.length} 項服務`}
            </span>
          </p>
          <div className={styles.summaryActions}>
            {filtering && (
              <button
                type="button"
                className={styles.textButton}
                onClick={() => {
                  composingNow.current = false;
                  setComposing(null);
                  updateFilters({ category: 'all', workContext: 'all', query: '' });
                  searchInput.current?.focus({ preventScroll: true });
                }}
              >
                清除篩選
              </button>
            )}
            <Link className={styles.serviceLink} href={directoryHref}>
              {term ? '在服務目錄搜尋' : '查看所有服務'}
              <span aria-hidden="true"> →</span>
            </Link>
          </div>
        </div>
      </section>

      {nothingFound && (
        <StatusView
          kind="empty"
          headingLevel={2}
          size="compact"
          title="換個關鍵字試試看"
          description={
            narrowed
              ? '也可以放寬下方的分類或身分，或直接到服務目錄尋找。'
              : '可以試試「課表」「餐廳」或「社團」，也能直接到服務目錄尋找。'
          }
        />
      )}
      {(!term || matches.length > 0) && (
        <section className={styles.group} aria-labelledby={`${id}-services`}>
          <h2 id={`${id}-services`} className={styles.groupTitle}>
            服務
          </h2>
          {term ? (
            <ul className={styles.serviceResults}>
              {matches.slice(0, 6).map((service) => {
                const status = directoryStatusText(service);
                return (
                  <li key={service.href} className={styles.reveal}>
                    <Link
                      href={campusServiceHref(service.href, campusSearch)}
                      data-experience-return={service.href}
                      onClick={(event) => rememberService(event, service.href)}
                    >
                      <strong>{service.name}</strong>
                      <small>{status}</small>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <ul className={styles.serviceCategories}>
              {SERVICE_CATEGORIES.map((category) => {
                const preview = EVERYDAY_SERVICE_HREFS[category.id]
                  .flatMap((href) => services.filter((service) => service.href === href))
                  .slice(0, 3);
                return (
                  <li key={category.id}>
                    <Link
                      href={campusServiceHref(
                        `/search?${new URLSearchParams({ category: category.id })}`,
                        campusSearch,
                      )}
                    >
                      <span className={styles.tileIcon} aria-hidden="true">
                        <CampusIcon name={serviceCategoryIcons[category.id]} size={20} />
                      </span>
                      <span className={styles.tileText}>
                        <strong>{category.label}</strong>
                        <small>
                          {preview.map((service, index) => (
                            <span key={service.href} className={styles.previewName}>
                              {service.name}
                              {index < preview.length - 1 && '、'}
                            </span>
                          ))}
                        </small>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      <section className={styles.group} aria-labelledby={`${id}-assistant`}>
        <div className={styles.groupHeading}>
          <h2 id={`${id}-assistant`} className={styles.groupTitle}>
            可以請助理做的事
          </h2>
          <p id={hintId} className={styles.hint}>
            範例只會放進問題欄，送出前可以修改；需要的資料與權限會在之後確認。
          </p>
        </div>
        <div className={styles.chipRows}>
          <div className={styles.chips} role="group" aria-label="助理範例分類">
            <button
              type="button"
              aria-pressed={filters.category === 'all'}
              onClick={() => updateFilters({ ...filters, category: 'all' })}
            >
              全部
            </button>
            {ASSISTANT_EXPERIENCE_CATEGORIES.map((category) => (
              <button
                key={category.id}
                type="button"
                aria-pressed={filters.category === category.id}
                onClick={() => updateFilters({ ...filters, category: category.id })}
              >
                {category.label}
              </button>
            ))}
          </div>
          <div className={styles.chips} role="group" aria-label="身分">
            <button
              type="button"
              aria-pressed={filters.workContext === 'all'}
              onClick={() => updateFilters({ ...filters, workContext: 'all' })}
            >
              所有身分
            </button>
            {visibleRoles.map((role) => (
              <button
                key={role}
                ref={role === moreRoles[0] ? firstMoreRole : undefined}
                type="button"
                aria-pressed={filters.workContext === role}
                onClick={() => updateFilters({ ...filters, workContext: role })}
              >
                {roleLabels[role]}
              </button>
            ))}
            {visibleRoles.length < primaryRoles.length + moreRoles.length && (
              <button
                type="button"
                className={styles.moreChip}
                onClick={() => {
                  // The button leaves with this click; focus the first role it reveals.
                  focusMoreRoles.current = true;
                  setShowMoreRoles(true);
                }}
              >
                更多身分
              </button>
            )}
          </div>
        </div>

        {experiences.length === 0 ? (
          nothingFound ? null : (
            <StatusView
              kind="empty"
              size="inline"
              headingLevel={3}
              title="這個分類沒有符合的範例"
              description={
                term && matches.length > 0
                  ? '換個分類或身分，或改用上方的服務。'
                  : '換個分類或身分再看看。'
              }
            />
          )
        ) : (
          ASSISTANT_EXPERIENCE_CATEGORIES.map((category) => {
            const items = experiences.filter((experience) => experience.category === category.id);
            if (!items.length) return null;
            return (
              <section
                key={category.id}
                className={styles.category}
                aria-labelledby={`${id}-${category.id}`}
              >
                <div className={styles.categoryHeading}>
                  <CampusIcon name={categoryIcons[category.id]} size={20} />
                  <h3 id={`${id}-${category.id}`}>{category.label}</h3>
                </div>
                <div className={styles.entries}>
                  {items.map((experience) => {
                    const service = getAssistantService(experience.serviceId);
                    const availableService = service
                      ? services.find((item) => item.href === service.href)
                      : undefined;
                    const status = availableService
                      ? directoryStatusText(availableService)
                      : undefined;
                    const statusId = `${id}-${experience.id}-access`;
                    return (
                      <article
                        key={experience.id}
                        className={`${styles.entry} ${styles.reveal}`}
                        aria-labelledby={`${id}-${experience.id}`}
                      >
                        <div className={styles.subject}>
                          {filters.workContext === 'all' && experience.workContext !== 'all' && (
                            <span className={styles.context}>
                              {roleLabels[experience.workContext]}
                            </span>
                          )}
                          <h4>
                            <Link
                              className={styles.tryLink}
                              href={experienceHref(experience, campusSearch, filters.workContext)}
                              aria-describedby={hintId}
                              onClick={(event) => {
                                if (
                                  !workspace ||
                                  !isCurrentTabNavigationClick(event, event.currentTarget)
                                )
                                  return;
                                if (
                                  workspace.requestEntry({
                                    prompt: experience.prompt,
                                    workContext: experienceWorkContext(
                                      experience,
                                      filters.workContext,
                                    ),
                                    schoolId: campus.schoolId,
                                  })
                                )
                                  event.preventDefault();
                              }}
                            >
                              <span id={`${id}-${experience.id}`}>{experience.title}</span>
                              <CampusIcon name="arrow" size={16} />
                            </Link>
                          </h4>
                        </div>
                        {availableService && (
                          <div className={styles.destination}>
                            <Link
                              className={styles.directLink}
                              href={campusServiceHref(availableService.href, campusSearch)}
                              aria-label={`開啟相關服務：${availableService.name}`}
                              aria-describedby={status ? statusId : undefined}
                              data-experience-return={experience.id}
                              onClick={(event) => rememberService(event, experience.id)}
                            >
                              {availableService.name}
                            </Link>
                            {status && (
                              <p id={statusId} className={styles.access}>
                                {status}
                              </p>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              </section>
            );
          })
        )}
      </section>
    </div>
  );
}

/** Same shape as the loaded page: search, summary, service tiles, then example rows. */
export function ExploreExperiencesSkeleton({ label = '正在準備探索內容…' }: { label?: string }) {
  return (
    <div className={styles.explore} role="status" aria-live="polite">
      <span className={styles.srOnly}>{label}</span>
      <div className={styles.finder} aria-hidden="true">
        <span className={`${styles.searchField} ${styles.skeletonField}`}>
          <Skeleton width="min(16rem, 60%)" height="1rem" />
        </span>
        <span className={styles.resultsSummary}>
          <Skeleton width="7rem" height="0.875rem" />
          <Skeleton width="5.5rem" height="0.875rem" />
        </span>
      </div>
      <div className={styles.group} aria-hidden="true">
        <Skeleton width="3.5rem" height="1.5rem" />
        <span className={styles.serviceCategories}>
          {[0, 1, 2, 3].map((key) => (
            <span key={key} className={styles.skeletonTile}>
              <Skeleton
                width="var(--tile-icon-size)"
                height="var(--tile-icon-size)"
                borderRadius="var(--radius-pill)"
              />
              <span className={styles.tileText}>
                <Skeleton width="5.5rem" height="1rem" />
                <Skeleton width="8rem" height="0.75rem" className={styles.skeletonPreview} />
              </span>
            </span>
          ))}
        </span>
      </div>
      <div className={styles.group} aria-hidden="true">
        <span className={styles.groupHeading}>
          <Skeleton width="9rem" height="1.5rem" />
          <Skeleton width="min(26rem, 90%)" height="0.875rem" />
        </span>
        {/* Two chip rows, as loaded: categories, then roles. */}
        <span className={styles.chipRows}>
          {[
            [3, 4.5, 4.5, 4.5, 4.5, 4.5],
            [4.5, 3, 3, 3, 4.5],
          ].map((row, rowKey) => (
            <span key={rowKey} className={styles.chips}>
              {row.map((width, key) => (
                <Skeleton
                  key={key}
                  width={`${width}rem`}
                  height="36px"
                  borderRadius="var(--radius-pill)"
                  className={styles.skeletonChip}
                />
              ))}
            </span>
          ))}
        </span>
        <span className={styles.category}>
          <Skeleton width="5.5rem" height="1.25rem" />
          <span className={styles.entries}>
            {[0, 1, 2].map((key) => (
              <span key={key} className={`${styles.entry} ${styles.skeletonEntry}`}>
                <Skeleton width="min(14rem, 80%)" height="1.125rem" />
                <Skeleton width="4rem" height="0.875rem" />
              </span>
            ))}
          </span>
        </span>
      </div>
    </div>
  );
}
