'use client';

import { use, useState, type ReactNode } from 'react';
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
import { StatusPill } from '@/components/ui/StatusPill';

export default function LibraryPage(props: {
  searchParams?: Promise<{ school?: string; schoolId?: string; campus?: string; loanId?: string }>;
}) {
  const searchParams = props.searchParams ? use(props.searchParams) : undefined;
  const context = useCampusBrowseContext(searchParams);
  if (context.status === 'ready' && searchParams?.loanId) {
    return <SiteShell title="圖書館" schoolName={context.schoolName}>
      <LibraryLoanNotice schoolId={context.schoolId} sourceSchoolId={searchParams.schoolId} loanId={searchParams.loanId} />
    </SiteShell>;
  }
  return <LibraryContent key={context.schoolId ?? context.status} {...context} />;
}

function LibraryContent({ schoolId, schoolName, status }: CampusBrowseContext) {
  const [keyword, setKeyword] = useState('');
  const [field, setField] = useState('FullText');
  /** SV147 copied / SV148 clipboard unavailable (the query is shown for manual copy). */
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const library = getOfficialLibrary(schoolId, schoolName);
  const verifiedSearch = hasVerifiedCatalogSearch(library);
  const queryMaxLength = getOfficialLibraryCatalogQueryMaxLength(library);
  const catalogSearchUrl = schoolId && verifiedSearch && keyword.trim()
    ? buildOfficialLibraryCatalogUrl(schoolId, keyword, field, schoolName)
    : null;

  async function copyKeyword() {
    const query = keyword.trim();
    if (!query) return;
    try {
      await navigator.clipboard.writeText(query);
      setCopyState('copied');
    } catch {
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

  return (
    <SiteShell title="圖書館" schoolName={schoolName}>
      <div className={styles.libraryContent}>
        <section className={styles.catalogCard} aria-labelledby="library-catalog-title">
          <header className={styles.catalogHeader}>
            <h2 id="library-catalog-title">搜尋館藏</h2>
            <p className={styles.libraryName}>{library.name}</p>
          </header>
          {library.catalogSearch === 'pu-webpac' ? (
            <>
              <form
                action={new URL('search', library.catalogUrl).toString()}
                method="get"
                target="_blank"
                rel="noopener noreferrer"
                className={styles.catalogForm}
              >
                <label className={styles.searchField}>
                  <span>搜尋範圍</span>
                  <select
                    className={styles.searchControl}
                    name="searchField"
                    value={field}
                    onChange={(event) => setField(event.target.value)}
                  >
                    <option value="FullText">全部欄位</option>
                    <option value="Title">書名</option>
                    <option value="Author">作者</option>
                    <option value="ISBN">ISBN</option>
                    <option value="Subject">主題</option>
                  </select>
                </label>
                <label className={styles.searchField}>
                  <span>關鍵字</span>
                  <input
                    className={styles.searchControl}
                    type="search"
                    name="searchInput"
                    placeholder="書名、作者或 ISBN"
                    value={keyword}
                    onChange={(event) => setKeyword(event.target.value)}
                    maxLength={200}
                    required
                  />
                </label>
                <div className={styles.catalogActions}>
                  <button
                    className={`${styles.catalogAction} ${styles.primaryAction}`}
                    type="submit"
                    disabled={!keyword.trim()}
                  >
                    搜尋學校館藏 
                  </button>
                </div>
              </form>
            </>
          ) : (
            <CatalogSearchPanel enabled={verifiedSearch} searchUrl={catalogSearchUrl}>
              {verifiedSearch ? null : (
                <p id="library-manual-search" className={styles.srOnly}>
                  請前往校方館藏網站搜尋。可先在這裡輸入並複製關鍵字，開啟後再貼上。
                </p>
              )}
              {verifiedSearch && library.catalogSearch !== 'primo-ve' ? (
                <label className={styles.searchField}>
                  <span>搜尋範圍</span>
                  <select
                    className={styles.searchControl}
                    value={field}
                    onChange={(event) => setField(event.target.value)}
                  >
                    <option value="FullText">全部欄位</option>
                    <option value="Title">書名</option>
                    <option value="Author">作者</option>
                    <option value="ISBN">ISBN</option>
                    <option value="Subject">主題</option>
                  </select>
                </label>
              ) : null}
              <label className={styles.searchField}>
                <span>想找的書或關鍵字</span>
                <input
                  className={styles.searchControl}
                  type="search"
                  placeholder="書名、作者或 ISBN"
                  value={keyword}
                  onChange={(event) => {
                    setKeyword(event.target.value);
                    setCopyState('idle');
                  }}
                  maxLength={queryMaxLength}
                  required={verifiedSearch}
                  aria-describedby={verifiedSearch ? undefined : 'library-manual-search'}
                />
              </label>
              {library.catalogQueryMaxLength ? (
                <p className={styles.srOnly}>
                  此校官方館藏關鍵字上限為 {library.catalogQueryMaxLength} 字。
                </p>
              ) : null}
              <div className={styles.catalogActions}>
                {verifiedSearch && (
                  <button
                    className={`${styles.catalogAction} ${styles.primaryAction}`}
                    type="submit"
                    disabled={!catalogSearchUrl}
                  >
                    直接搜尋本校館藏 
                  </button>
                )}
                <a
                  className={`${styles.catalogAction} ${verifiedSearch ? '' : styles.primaryAction}`}
                  href={library.catalogUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  前往官方館藏入口 
                </a>
                {!verifiedSearch && (
                  <button
                    className={styles.catalogAction}
                    type="button"
                    disabled={!keyword.trim()}
                    onClick={() => void copyKeyword()}
                  >
                    複製關鍵字
                  </button>
                )}
              </div>
              <div role="status" aria-live="polite">
                {copyState === 'copied' && <StatusPill status="done" label="查詢字詞已複製" />}
              </div>
              {copyState === 'failed' && (
                <section className={styles.manualCopy} aria-labelledby="library-manual-copy">
                  <h3 id="library-manual-copy">手動複製查詢字詞</h3>
                  <p role="alert" className={styles.copyMessage}>目前無法自動複製。</p>
                  <output className={styles.manualQuery} aria-label="查詢字詞">
                    {keyword.trim()}
                  </output>
                </section>
              )}
            </CatalogSearchPanel>
          )}
        </section>
        <SummaryCard
          title="借閱與續借"
          items={[
            { label: '學校', value: schoolName },
            { label: '入口', value: '圖書館讀者帳戶' },
          ]}
        >
          {library.accountUrl ? (
            <a
              className={buttonClassName({ variant: 'primary', size: 'action' })}
              href={library.accountUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              前往我的借閱紀錄
            </a>
          ) : (
            <a
              className={buttonClassName({ variant: 'secondary', size: 'action' })}
              href={library.websiteUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              從本校圖書館官網登入
            </a>
          )}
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

function CatalogSearchPanel({
  enabled,
  searchUrl,
  children,
}: {
  enabled: boolean;
  searchUrl: string | null;
  children: ReactNode;
}) {
  if (!enabled) return <div className={styles.catalogForm}>{children}</div>;
  const destination = searchUrl ? new URL(searchUrl) : null;
  return (
    <form
      className={styles.catalogForm}
      aria-label="搜尋本校館藏"
      action={destination ? `${destination.origin}${destination.pathname}` : undefined}
      method="get"
      target="_blank"
      rel="noopener noreferrer"
      onSubmit={(event) => {
        if (!destination) event.preventDefault();
      }}
    >
      {destination &&
        Array.from(destination.searchParams.entries()).map(([name, value], index) => (
          <input key={`${name}:${index}`} type="hidden" name={name} value={value} />
        ))}
      {children}
    </form>
  );
}
