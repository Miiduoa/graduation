'use client';

import Link from 'next/link';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { useSearchParams } from 'next/navigation';
import { Suspense, useRef, useState } from 'react';
import { CampusIcon } from '@/components/CampusIcon';
import { SiteShell } from '@/components/SiteShell';
import { useCampusLmsMode } from '@/components/SchoolLmsReadonlyProvider';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { getQuickCampusActions } from '@/lib/quickCampusActions';
import { CampusPickup } from './CampusPickup';
import { campusEntries, groups } from './catalog';
import styles from './services.module.css';

const directory = '/life/services';

function Row({ href, name, beforeOpen }: { href: string; name: string; beforeOpen?: () => void }) {
  return (
    <Link className={styles.row} href={href} onNavigate={beforeOpen}>
      {name}
      <CampusIcon name="chevron" size={20} />
    </Link>
  );
}

function Directory() {
  const params = useSearchParams();
  const scope = useCampusNavigationSearch(params);
  const group = groups.find((item) => item.id === params.get('group'));
  const pickup = params.get('pickup');
  if (pickup !== null)
    return (
      <SiteShell title="取餐資訊" showAcademicNavigation={false}>
        <div className={styles.directory}>
          <CampusPickup scope={scope} detailId={pickup} />
          <div className={styles.footer}>
            <Link href={campusServiceHref(directory, scope)}>返回校園服務</Link>
          </div>
        </div>
      </SiteShell>
    );
  return (
    <DirectoryView
      key={JSON.stringify([scope, group?.id])}
      scope={scope}
      group={group}
      initialQuery={group ? '' : (params.get('q') ?? '').slice(0, 100)}
    />
  );
}

function DirectoryView({
  scope,
  group,
  initialQuery,
}: {
  scope: string;
  group?: (typeof groups)[number];
  initialQuery: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(initialQuery);
  const [urlQuery, setUrlQuery] = useState(initialQuery);
  if (urlQuery !== initialQuery) {
    setUrlQuery(initialQuery);
    setQuery(initialQuery);
  }
  const term = query.trim();
  const school = new URLSearchParams(scope);
  const mode = useCampusLmsMode(scope);
  const connected = useTronClassConnectEnabled();
  const session = useOptionalNuniSession();
  const schoolId = school.get('campus') || school.get('schoolId');
  const entries = campusEntries(schoolId, group?.id, term);
  const actions =
    term && !entries.length
      ? getQuickCampusActions(term, mode, session?.session ? 'platform' : 'school', connected)
      : [];
  const noResults = Boolean(term && !entries.length && !actions.length);
  const title =
    group?.name ??
    (!term
      ? '搜尋校園服務'
      : entries.length
        ? '校園服務搜尋結果'
        : actions.length
          ? '依需求前往服務'
          : '找不到相關服務');

  function saveQuery(value: string) {
    const url = new URL(window.location.href);
    if (value) url.searchParams.set('q', value);
    else url.searchParams.delete('q');
    if (url.href !== window.location.href) {
      // Next observes native History updates. Retain the app's history markers.
      const state = { ...window.history.state };
      delete state.__NA;
      delete state._N;
      try {
        window.history.replaceState(state, '', url);
      } catch {
        // Keep the destination usable if the browser won't save this search.
      }
    }
  }

  function clear() {
    setQuery('');
    saveQuery('');
    input.current?.focus();
  }

  return (
    <SiteShell title={title} showAcademicNavigation={false}>
      <div className={styles.directory}>
        {noResults && <p role="status" className={styles.notice}>試試「圖書館」、「公車」或「公告」。</p>}
        {!group && (
          <form
            className={styles.search}
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              saveQuery(term);
              document.getElementById('campus-services-result')?.focus();
            }}
          >
            <label htmlFor="campus-services-query">搜尋服務</label>
            <div className={styles.field}>
              <input
                id="campus-services-query"
                ref={input}
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                maxLength={100}
                placeholder="請輸入搜尋服務"
                enterKeyHint="search"
              />
              <button type="submit" aria-label="搜尋">
                <CampusIcon name="search" size={22} />
              </button>
            </div>
          </form>
        )}
        {!group && !term && <CampusPickup scope={scope} />}
        <nav id="campus-services-result" tabIndex={-1} aria-label={title} className={styles.list}>
          {!group && !term
            ? groups.map((item) => (
                <Row
                  key={item.id}
                  name={item.name}
                  href={campusServiceHref(directory + '?group=' + item.id, scope)}
                />
              ))
            : entries.map((item) => (
                <Row
                  key={item.path}
                  name={item.name}
                  href={campusServiceHref(item.path, scope)}
                  beforeOpen={term ? () => saveQuery(term) : undefined}
                />
              ))}
          {actions.map((action) => {
            const tasks = action.href === '/classroom' && /作業/u.test(term);
            const campusBus = action.href === '/bus' && !isProvidenceSchoolId(schoolId);
            const destination = tasks
              ? { name: '查看待交作業', href: '/classroom?workspace=tasks&task=pending' }
              : campusBus
                ? { name: '校園公車', href: '/bus/registered' }
                : action;
            return (
              <Row
                key={action.href}
                beforeOpen={() => saveQuery(term)}
                name={destination.name}
                href={campusServiceHref(destination.href, scope)}
              />
            );
          })}
        </nav>
        <div className={styles.footer} data-empty={noResults || undefined}>
          {term && !group ? (
            <button type="button" onClick={clear}>
              {entries.length || actions.length ? '清除搜尋' : '查看所有服務'}
            </button>
          ) : (
            <Link href={campusServiceHref(group ? directory : '/life', scope)}>
              {group ? '收合分類' : '返回校園'}
            </Link>
          )}
        </div>
      </div>
    </SiteShell>
  );
}

export default function CampusServicesPage() {
  return (
    <Suspense fallback={<p role="status">正在載入校園服務…</p>}>
      <Directory />
    </Suspense>
  );
}
