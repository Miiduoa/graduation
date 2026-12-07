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
  getAssistantRoleWorkflow,
  type AssistantWorkContext,
} from '@campus/shared/src/assistantRoleWorkflows';
import { getAssistantService } from '@campus/shared/src/assistantServices';
import { CampusIcon, type CampusIconName } from './CampusIcon';
import { useSchoolLmsReadonlyEnabled } from './SchoolLmsReadonlyProvider';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import {
  directoryServiceStatus,
  flattenCampusServices,
  presentCampusService,
  searchCampusServices,
} from '@/lib/campusServices';
import { isCurrentTabNavigationClick } from '@/lib/currentTabNavigation';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { useOptionalAssistantWorkspace } from './AssistantWorkspaceContext';
import { useDirectoryVisit } from './DirectoryVisit';
import { TodayServiceShortcuts } from './today/TodayWelcome';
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

function experienceWorkContext(experience: AssistantExperience, context: Filters['workContext']): AssistantWorkContext {
  return experience.workContext === 'all' ? context === 'all' ? 'student' : context : experience.workContext;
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
  const campus = useCampusBrowseContext({ schoolId: params?.get('schoolId') ?? undefined,
    campus: params?.get('campus') ?? undefined, school: params?.get('school') ?? undefined });
  const workspace = useOptionalAssistantWorkspace();
  const visit = useDirectoryVisit();
  const content = useRef<HTMLDivElement>(null);
  const schoolLmsEnabled = useSchoolLmsReadonlyEnabled();
  const id = useId();
  const searchInput = useRef<HTMLInputElement>(null);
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
      setSelection((current) => ({
        ...current,
        filters: readFilters(new URLSearchParams(source)),
        pendingUrls: current.queryString === source ? [] : [source],
      }));
    }
    window.addEventListener('popstate', restoreFilters);
    return () => window.removeEventListener('popstate', restoreFilters);
  }, []);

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
  const services = flattenCampusServices(schoolLmsEnabled).map(presentCampusService);
  const term = filters.query.trim();
  const experienceDestinations = new Set(experiences.map((item) => getAssistantService(item.serviceId)?.href));
  const matches = term
    ? searchCampusServices(term, 'all', schoolLmsEnabled).filter((item) => !experienceDestinations.has(item.href))
    : [];
  const directoryHref = campusServiceHref(term ? `/search?${new URLSearchParams({ q: term })}` : '/search', campusSearch);
  const filtering =
    filters.category !== 'all' || filters.workContext !== 'all' || Boolean(term);

  function rememberService(event: MouseEvent<HTMLAnchorElement>, row: string) {
    if (!isCurrentTabNavigationClick(event, event.currentTarget)) return;
    const back = new URLSearchParams(campusSearch);
    if (filters.category !== 'all') back.set('category', filters.category);
    if (filters.workContext !== 'all') back.set('workContext', filters.workContext);
    if (filters.query) back.set('q', filters.query);
    visit?.remember({
      journey: 'life', source: 'explore', serviceHref: row,
      destination: event.currentTarget.pathname + event.currentTarget.search,
      returnHref: `/explore${back.size ? `?${back}` : ''}`,
    });
  }

  useLayoutEffect(() => {
    if (!visit?.restoreRow) return;
    const target = Array.from(content.current?.querySelectorAll<HTMLAnchorElement>('[data-experience-return]') ?? [])
      .find((link) => link.dataset.experienceReturn === visit.restoreRow);
    if (!target) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    visit.finishReturn();
  }, [visit]);

  return (
    <div ref={content} className={styles.explore}>
      <section className={styles.finder} aria-label="篩選探索內容">
        <div className={styles.finderRow}>
          <label className={styles.searchField}>
            <CampusIcon name="search" size={20} />
            <span className={styles.srOnly}>尋找想做的事</span>
            <input
              ref={searchInput}
              type="search"
              value={filters.query}
              placeholder="試試作業、午餐、活動…"
              maxLength={100}
              onChange={(event) => updateFilters({ ...filters, query: event.target.value })}
            />
          </label>
          <label className={styles.roleField}>
            <span>工作情境</span>
            <span className={styles.selectWrap}>
              <select
                value={filters.workContext}
                onChange={(event) =>
                  updateFilters({
                    ...filters,
                    workContext: event.target.value as Filters['workContext'],
                  })
                }
              >
                <option value="all">所有情境</option>
                {ASSISTANT_ROLE_WORKFLOWS.map((workflow) => (
                  <option key={workflow.id} value={workflow.id}>
                    {workflow.label}
                  </option>
                ))}
              </select>
              <svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true">
                <path
                  d="m4 6 4 4 4-4"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
          </label>
        </div>
        <div className={styles.categories} role="group" aria-label="助理範例分類">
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
        <div className={styles.resultsSummary}>
          <p role="status">
            {experiences.length} 個助理範例{matches.length > 0 && ` · ${matches.length} 項相關服務`}
          </p>
          {/* 沒有關鍵字時，下方「校園服務」已連到全部服務；頁首也有「所有服務」。 */}
          {term && (
            <Link className={styles.serviceLink} href={directoryHref}>
              在服務目錄搜尋
            </Link>
          )}
          {filtering && (
            <button
              type="button"
              onClick={() => {
                updateFilters({ category: 'all', workContext: 'all', query: '' });
                searchInput.current?.focus({ preventScroll: true });
              }}
            >
              清除篩選
            </button>
          )}
        </div>
      </section>

      {/* 與 App 的「探索」一致：先給校園服務，再給助理用法。 */}
      {!term && (
        <div className={styles.campusServices}>
          <TodayServiceShortcuts campusSearch={campusSearch} standalone headingLevel="h2" />
        </div>
      )}

      {matches.length > 0 && (
        <section className={styles.category} aria-labelledby={`${id}-services`}>
          <div className={styles.categoryHeading}><h2 id={`${id}-services`}>相關服務</h2></div>
          <ul className={styles.serviceResults}>
            {matches.slice(0, 4).map((service) => {
              const status = directoryStatusText(service);
              return (
                <li key={service.href}>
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
        </section>
      )}

      {experiences.length === 0 && matches.length === 0 ? (
        <section className={styles.empty} aria-labelledby={`${id}-empty`}>
          <h2 id={`${id}-empty`}>換個關鍵字試試看</h2>
          <p>可以試試「課表」「餐廳」或「社團」，也能直接到服務目錄尋找。</p>
        </section>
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
                <CampusIcon name={categoryIcons[category.id]} size={24} />
                <h2 id={`${id}-${category.id}`}>{category.label}</h2>
              </div>
              <div className={styles.entries}>
                {items.map((experience) => {
                  const service = getAssistantService(experience.serviceId);
                  const availableService = service
                    ? services.find((item) => item.href === service.href)
                    : undefined;
                  const status = availableService ? directoryStatusText(availableService) : undefined;
                  const statusId = `${id}-${experience.id}-access`;
                  return (
                    <article
                      key={experience.id}
                      className={styles.entry}
                      aria-labelledby={`${id}-${experience.id}`}
                    >
                      <div className={styles.subject}>
                        {filters.workContext === 'all' && experience.workContext !== 'all' && (
                          <span className={styles.context}>{getAssistantRoleWorkflow(experience.workContext).label}</span>
                        )}
                        <h3>
                          <Link
                            className={styles.tryLink}
                            href={experienceHref(experience, campusSearch, filters.workContext)}
                            aria-label={`試著問 nuni：${experience.title}`}
                            onClick={(event) => {
                              if (!workspace || !isCurrentTabNavigationClick(event, event.currentTarget)) return;
                              if (workspace.requestEntry({ prompt: experience.prompt,
                                workContext: experienceWorkContext(experience, filters.workContext), schoolId: campus.schoolId }))
                                event.preventDefault();
                            }}
                          >
                            <span id={`${id}-${experience.id}`}>{experience.title}</span>
                            <CampusIcon name="arrow" size={16} />
                          </Link>
                        </h3>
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
                          {status && <p id={statusId} className={styles.access}>{status}</p>}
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
      {experiences.length > 0 && <p className={styles.footnote}>
        範例會先放進問題欄，送出前可以修改。需要的資料與權限，會在接續操作時確認。
      </p>}
    </div>
  );
}
