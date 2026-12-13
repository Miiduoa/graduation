'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { SiteShell } from '@/components/SiteShell';
import { PersonalCalendar } from '@/components/calendar/PersonalCalendar';
import { CampusEventsWorkspace } from '@/components/events/CampusEventsWorkspace';
import eventStyles from '@/components/events/events.module.css';
import { readCampusEventFilters } from '@/components/events/eventPresentation';
import { SchoolQuickPicker } from '@/components/SchoolQuickPicker';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import styles from './calendarScope.module.css';

type CalendarScope = 'personal' | 'campus';

// 課表與今天已在同一畫面的課務分頁與主要導覽，這裡只區分兩種行事曆。
// 兩種都留在 /calendar：切換只改網址的 scope，課務導覽、頁首與返回鍵都不會被帶到別的區塊。
const SCOPES: ReadonlyArray<{ scope: CalendarScope; label: string }> = [
  { scope: 'personal', label: '個人行程' },
  { scope: 'campus', label: '校園活動' },
];

function readScope(value: string | null | undefined): CalendarScope {
  return value === 'campus' ? 'campus' : 'personal';
}

// 校園活動清單自己的網址參數：回到這個分頁時帶回上次的搜尋、檢視與頁數。
const CAMPUS_LIST_KEYS = ['q', 'view', 'page', 'saved'] as const;

function campusListQuery(params: URLSearchParams | null): string {
  const query = new URLSearchParams();
  for (const key of CAMPUS_LIST_KEYS) {
    const value = params?.get(key);
    if (value) query.set(key, value);
  }
  return query.toString();
}

function scopeHref(scope: CalendarScope, schoolSearch: string, campusQuery: string) {
  if (scope === 'personal') return campusServiceHref('/calendar', schoolSearch);
  return campusServiceHref(`/calendar?${campusQuery ? `${campusQuery}&` : ''}scope=campus`, schoolSearch);
}

function CalendarScopeNavigation({ current, campusQuery }: { current: CalendarScope; campusQuery: string }) {
  const params = useSearchParams();
  const schoolSearch = useCampusNavigationSearch(params);

  return (
    <nav className={styles.navigation} aria-label="行事曆類型">
      <ul className={styles.destinations}>
        {SCOPES.map(({ scope, label }) => (
          <li key={scope}>
            {scope === current ? (
              <span className={styles.destination} aria-current="page">
                <span className={styles.label}>{label}</span>
              </span>
            ) : (
              <Link
                href={scopeHref(scope, schoolSearch, campusQuery)}
                className={styles.destination}
                scroll={false}
              >
                <span className={styles.label}>{label}</span>
              </Link>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}

function CalendarCampusEvents() {
  const params = useSearchParams();
  const context = useCampusBrowseContext({
    school: params?.get('school') ?? undefined,
    schoolId: params?.get('schoolId') ?? undefined,
    campus: params?.get('campus') ?? undefined,
  });

  if (context.status !== 'ready' || !context.schoolId) {
    return (
      <section className={eventStyles.status}>
        <h2>
          {context.status === 'loading'
            ? '正在讀取所選校園…'
            : context.status === 'error'
              ? '無法取得校園目錄'
              : '先選擇一所學校'}
        </h2>
        {context.status === 'unselected' ? <SchoolQuickPicker label="選擇學校" /> : null}
      </section>
    );
  }

  return (
    <CampusEventsWorkspace
      key={context.schoolId}
      host="calendar"
      schoolId={context.schoolId}
      schoolSearch={context.schoolSearch}
      initialFilters={readCampusEventFilters({
        q: params?.get('q') ?? undefined,
        view: params?.get('view') ?? undefined,
        page: params?.get('page') ?? undefined,
        saved: params?.get('saved') ?? undefined,
      })}
    />
  );
}

function CalendarScopes() {
  const params = useSearchParams();
  const scope = readScope(params?.get('scope'));
  // 個人行事曆打開過就保留在頁面上（只是隱藏），切回來時月份與選取的日期都還在。
  const [personalOpened, setPersonalOpened] = useState(scope === 'personal');
  if (scope === 'personal' && !personalOpened) setPersonalOpened(true);
  // 記住校園活動清單上次的網址參數，從個人行程切回去時不會重頭開始。
  const visibleCampusQuery = scope === 'campus' ? campusListQuery(params) : null;
  const [campusQuery, setCampusQuery] = useState(visibleCampusQuery ?? '');
  if (visibleCampusQuery !== null && visibleCampusQuery !== campusQuery) setCampusQuery(visibleCampusQuery);

  return (
    <>
      <CalendarScopeNavigation current={scope} campusQuery={campusQuery} />
      {personalOpened && (
        <div hidden={scope !== 'personal'}>
          <PersonalCalendar />
        </div>
      )}
      {scope === 'campus' && <CalendarCampusEvents />}
    </>
  );
}

export default function CalendarPage() {
  return (
    <SiteShell title="行事曆">
      <CalendarScopes />
    </SiteShell>
  );
}
