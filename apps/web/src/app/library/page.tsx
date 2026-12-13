'use client';

import { use, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import { useAuth } from '@/components/AuthGuard';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { campusServiceHref } from '@/lib/campusNavigationLinks';
import { LibraryLoans } from './LibraryLoans';
import { ProvidenceCatalog } from './ProvidenceCatalog';
import { isFirebaseConfigured } from '@/lib/firebase';
import { areFunctionsConfigured } from '@/lib/functionsUrl';
import {
  buildOfficialLibraryCatalogUrl,
  getOfficialLibrary,
  getOfficialLibraryCatalogQueryMaxLength,
  hasVerifiedCatalogSearch,
} from '@campus/shared/src/officialLibraries';
import { SiteShell } from '@/components/SiteShell';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { SummaryCard } from '@/components/ui/Summary';
import { buttonClassName } from '@/components/ui/Button';
import { useCampusBrowseContext, type CampusBrowseContext } from '@/lib/useCampusBrowseContext';
import styles from './library.module.css';
import { LibraryLoanNotice } from './LibraryLoanNotice';
import { SchoolQuickPicker } from '@/components/SchoolQuickPicker';
import { ExternalMark } from '@/components/ExternalMark';
import { StatusPill } from '@/components/ui/StatusPill';

export default function LibraryPage(props: {
  searchParams?: Promise<{
    school?: string;
    schoolId?: string;
    campus?: string;
    loanId?: string;
    view?: string;
  }>;
}) {
  const searchParams = props.searchParams ? use(props.searchParams) : undefined;
  const context = useCampusBrowseContext(searchParams);
  const auth = useAuth();
  const uid = auth.loading || auth.error ? undefined : auth.user?.uid;
  const source = searchParams?.schoolId;
  // Notifications can point to a private school namespace (tw-pu) even
  // when the browsing picker resolves it to its public directory ID (pu).
  const loanSchoolId =
    source && toPublicSchoolId(source) === toPublicSchoolId(context.schoolId)
      ? source
      : context.schoolId;
  const schoolSearch = campusServiceHref(
    loanSchoolId ? '?schoolId=' + encodeURIComponent(loanSchoolId) : '',
    context.schoolSearch,
  );
  if (context.status === 'ready' && searchParams?.loanId) {
    return (
      <SiteShell title="圖書館" schoolName={context.schoolName}>
        <LibraryLoanNotice
          schoolId={context.schoolId}
          sourceSchoolId={searchParams.schoolId}
          loanId={searchParams.loanId}
        />
        <Link className="btn" href={campusServiceHref('/library?view=loans', schoolSearch)}>
          我的借閱
        </Link>
      </SiteShell>
    );
  }
  const openLoans = searchParams?.view === 'loans';
  return (
    <LibraryContent
      key={JSON.stringify([context.schoolId, loanSchoolId, context.status, uid, openLoans])}
      {...context}
      uid={uid}
      loanSchoolId={loanSchoolId}
      schoolSearch={schoolSearch}
      openLoans={openLoans}
    />
  );
}

const searchFields = [
  { value: 'FullText', label: '全部欄位' },
  { value: 'Title', label: '書名' },
  { value: 'Author', label: '作者' },
  { value: 'ISBN', label: 'ISBN' },
  { value: 'Subject', label: '主題' },
];

function LibraryContent({
  schoolId,
  schoolName,
  schoolSearch,
  status,
  openLoans,
  loanSchoolId,
  uid,
}: CampusBrowseContext & { openLoans: boolean; loanSchoolId: string | null; uid?: string }) {
  const [showLoans, setShowLoans] = useState(openLoans);
  const [busy, setBusy] = useState(false);
  const copyRequest = useRef(0);
  const queryInput = useRef<HTMLInputElement>(null);
  const [keyword, setKeyword] = useState('');
  const [field, setField] = useState('FullText');
  /** SV147 copied / SV148 clipboard unavailable (the query is shown for manual copy). */
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const library = getOfficialLibrary(schoolId, schoolName);
  const providence = library?.catalogSearch === 'pu-webpac';
  const verifiedSearch = providence || hasVerifiedCatalogSearch(library);
  const inlineCatalog = !!uid && providence && isFirebaseConfigured() && areFunctionsConfigured();
  const queryMaxLength = getOfficialLibraryCatalogQueryMaxLength(library);
  const catalogSearchUrl =
    schoolId && verifiedSearch && keyword.trim()
      ? buildOfficialLibraryCatalogUrl(schoolId, keyword, field, schoolName)
      : null;

  async function copyKeyword() {
    const query = keyword.trim();
    if (!query) return;
    const request = ++copyRequest.current;
    try {
      await navigator.clipboard.writeText(query);
      if (request !== copyRequest.current) return;
      setCopyState('copied');
    } catch {
      if (request !== copyRequest.current) return;
      queryInput.current?.select();
      setCopyState('failed');
    }
  }

  if (status !== 'ready' || !schoolId) {
    const loading = status === 'loading';
    const failed = status === 'error';
    return (
      <SiteShell title="圖書館">
        <section className="card" role="status">
          <h2>{loading ? '正在讀取所選校園…' : failed ? '暫時無法確認校園' : '選擇圖書館所屬學校'}</h2>
        </section>
        {status === 'unselected' && <SchoolQuickPicker label="選擇學校" />}
      </SiteShell>
    );
  }

  if (!library) {
    return (
      <SiteShell title="圖書館" schoolName={schoolName}>
        <section className="card">
          <h2>館藏入口尚未提供</h2>
        </section>
        <SchoolQuickPicker label="更換學校" />
      </SiteShell>
    );
  }

  const tabs = (
    <div className={styles.tabs} role="group" aria-label="圖書館功能">
      <button
        type="button"
        aria-pressed={!showLoans}
        disabled={busy}
        onClick={() => setShowLoans(false)}
      >
        館藏
      </button>
      <button type="button" aria-pressed={showLoans} onClick={() => setShowLoans(true)}>
        借閱帳號
      </button>
    </div>
  );

  return (
    <SiteShell title="圖書館" schoolName={schoolName}>
      <div className={styles.libraryContent}>
        {showLoans ? (
          <div className={styles.loanWorkspace}>
            {tabs}
            <LibraryLoans
              schoolId={loanSchoolId ?? schoolId}
              schoolName={schoolName}
              schoolSearch={schoolSearch}
              onBusy={setBusy}
            />
          </div>
        ) : (
          <section className={styles.catalogCard} aria-labelledby="library-catalog-title">
            <header className={styles.catalogHeader}>
              <h2 id="library-catalog-title">搜尋館藏</h2>
              <p className={styles.libraryName}>{library.name}</p>
            </header>
            {tabs}
            <CatalogSearchPanel
              enabled={verifiedSearch}
              searchUrl={catalogSearchUrl}
              emptyAction={
                providence ? new URL('search', library.catalogUrl).toString() : undefined
              }
            >
              {!verifiedSearch && (
                <p id="library-manual-search" className={styles.srOnly}>
                  請前往校方館藏網站搜尋。可先在這裡輸入並複製關鍵字，開啟後再貼上。
                </p>
              )}
              {verifiedSearch && library.catalogSearch !== 'primo-ve' && (
                <Select
                  label="搜尋範圍"
                  options={
                    providence
                      ? [...searchFields, { value: 'Publisher', label: '出版者' }]
                      : searchFields
                  }
                  value={field}
                  onChange={(event) => setField(event.target.value)}
                />
              )}
              <Input
                ref={queryInput}
                className={styles.searchInput}
                type="search"
                label={providence ? '關鍵字' : '想找的書或關鍵字'}
                placeholder="書名、作者或 ISBN"
                value={keyword}
                onChange={(event) => {
                  copyRequest.current += 1;
                  setKeyword(event.target.value);
                  setCopyState('idle');
                }}
                maxLength={queryMaxLength}
                required={verifiedSearch}
                aria-describedby={verifiedSearch ? undefined : 'library-manual-search'}
              />
              {library.catalogQueryMaxLength && (
                <p className={styles.srOnly}>
                  此校官方館藏關鍵字上限為 {library.catalogQueryMaxLength} 字。
                </p>
              )}
              {verifiedSearch && (
                <Button
                  variant={inlineCatalog ? 'outline' : 'primary'}
                  type="submit"
                  disabled={!catalogSearchUrl}
                >
                  {providence ? '搜尋學校館藏' : '直接搜尋本校館藏'}<ExternalMark />
                </Button>
              )}
              <CatalogLink url={library.catalogUrl} />
              <Button type="button" disabled={!keyword.trim()} onClick={copyKeyword}>
                {verifiedSearch ? '複製查詢字詞' : '複製關鍵字'}
              </Button>
              <div role="status" aria-live="polite">
                {copyState === 'copied' && <StatusPill status="done" label="查詢字詞已複製" />}
              </div>
              {copyState === 'failed' && (
                <section className={styles.manualCopy} aria-labelledby="library-manual-copy">
                  <h3 id="library-manual-copy">目前無法自動複製</h3>
                  <p role="alert" className={styles.copyMessage}>請手動複製查詢字詞</p>
                  <output className={styles.manualQuery} aria-label="查詢字詞">
                    {keyword.trim()}
                  </output>
                </section>
              )}
              {inlineCatalog && (
                <ProvidenceCatalog
                  key={JSON.stringify([keyword.trim(), field])}
                  uid={uid}
                  keyword={keyword.trim()}
                  field={field}
                />
              )}
            </CatalogSearchPanel>
          </section>
        )}
        <SummaryCard title="借閱與續借">
          {!library.accountUrl && <p role="status">借閱帳戶入口尚未提供</p>}
          <a
            className={buttonClassName({
              variant: library.accountUrl ? 'primary' : 'secondary',
              size: 'action',
            })}
            href={library.accountUrl ?? library.websiteUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            {library.accountUrl ? '前往我的借閱紀錄' : '從本校圖書館官網登入'}<ExternalMark />
          </a>
        </SummaryCard>
        <EntryGroup label="圖書館服務">
          {library.hoursUrl && <EntryRow name="開館時間" href={library.hoursUrl} external />}
          {library.spacesUrl && <EntryRow name="空間與座位" href={library.spacesUrl} external />}
          {library.electronicResourcesUrl && (
            <EntryRow name="電子資源" href={library.electronicResourcesUrl} external />
          )}
          <EntryRow
            name={library.hoursUrl ? '圖書館官網' : '開館時間與服務資訊'}
            href={library.websiteUrl}
            external
          />
        </EntryGroup>
      </div>
    </SiteShell>
  );
}

function ServiceLink({ url, children }: { url: string; children: ReactNode }) {
  return (
    <a className={styles.serviceLink} href={url} target="_blank" rel="noopener noreferrer">
      {children}<ExternalMark />
    </a>
  );
}

function CatalogLink({ url }: { url: string }) {
  return <ServiceLink url={url}>前往官方館藏入口</ServiceLink>;
}

function CatalogSearchPanel({
  enabled,
  searchUrl,
  emptyAction,
  children,
}: {
  enabled: boolean;
  searchUrl: string | null;
  emptyAction?: string;
  children: ReactNode;
}) {
  const [blocked, setBlocked] = useState<string | null>(null);
  useEffect(() => {
    if (!searchUrl) return;
    const origin = new URL(searchUrl).origin;
    const report = (event: SecurityPolicyViolationEvent) => {
      if (
        event.effectiveDirective === 'form-action' &&
        event.disposition === 'enforce' &&
        (event.blockedURI === origin || event.blockedURI.startsWith(origin + '/'))
      )
        setBlocked(searchUrl);
    };
    document.addEventListener('securitypolicyviolation', report);
    return () => document.removeEventListener('securitypolicyviolation', report);
  }, [searchUrl]);
  if (!enabled) return <div className={styles.catalogForm}>{children}</div>;
  const destination = searchUrl ? new URL(searchUrl) : null;
  return (
    <form
      className={styles.catalogForm}
      aria-label="搜尋本校館藏"
      action={destination ? `${destination.origin}${destination.pathname}` : emptyAction}
      method="get"
      target="_blank"
      rel="noopener noreferrer"
      onSubmit={(event) => {
        if (!destination) event.preventDefault();
        else setBlocked(null);
      }}
    >
      {destination &&
        Array.from(destination.searchParams.entries()).map(([name, value], index) => (
          <input key={`${name}:${index}`} type="hidden" name={name} value={value} />
        ))}
      {children}
      {blocked && blocked === searchUrl && (
        <p role="alert">無法開啟館藏查詢，請複製查詢字詞後前往官方館藏入口。</p>
      )}
    </form>
  );
}
