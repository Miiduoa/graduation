'use client';

import { use, useState, type ReactNode } from 'react';
import {
  buildOfficialLibraryCatalogUrl,
  getOfficialLibrary,
  getOfficialLibraryCatalogQueryMaxLength,
  hasVerifiedCatalogSearch,
} from '@campus/shared/src/officialLibraries';
import { SiteShell } from '@/components/SiteShell';
import { useCampusBrowseContext, type CampusBrowseContext } from '@/lib/useCampusBrowseContext';
import styles from './library.module.css';
import { LibraryLoanNotice } from './LibraryLoanNotice';
import { SchoolQuickPicker } from '@/components/SchoolQuickPicker';
import { ExternalMark } from '@/components/ExternalMark';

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
  const [copyMessage, setCopyMessage] = useState('');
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
      setCopyMessage('已複製關鍵字，請貼到學校的官方館藏搜尋。');
    } catch {
      setCopyMessage('目前無法自動複製，請選取上方的關鍵字後複製。');
    }
  }

  if (status !== 'ready' || !schoolId) {
    const loading = status === 'loading';
    const failed = status === 'error';
    return (
      <SiteShell title="圖書館">
        <section className="card" role="status">
          <h2>{loading ? '正在讀取所選校園…' : failed ? '暫時無法確認校園' : '先選擇一所學校'}</h2>
          <p>
            {loading
              ? '確認校園後再提供對應圖書館，不會先顯示其他學校的館藏。'
              : failed
                ? '校園目錄讀取失敗，請在頁首重新取得目錄。'
                : '選好學校，即可開啟該校已核對的圖書館服務。'}
          </p>
        </section>
        {status === 'unselected' && <SchoolQuickPicker label="選擇學校" />}
      </SiteShell>
    );
  }

  if (!library) {
    return (
      <SiteShell title="圖書館" schoolName={schoolName}>
        <section className="card">
          <h2>尚未提供這所學校的圖書館入口</h2>
          <p>尚未核對到這所學校的官方圖書館網站，因此不會顯示其他學校的館藏或借閱入口。</p>
        </section>
      </SiteShell>
    );
  }

  return (
    <SiteShell title="圖書館" schoolName={schoolName}>
      <div className={styles.libraryContent}>
        <section className={styles.catalogCard} aria-labelledby="library-catalog-title">
          <header className={styles.catalogHeader}>
            <h2 id="library-catalog-title">找一本書</h2>
            <p className={styles.libraryName}>{library.name}</p>
          </header>
          {library.catalogSearch === 'pu-webpac' ? (
            <>
              <p className={styles.catalogDescription}>
                搜尋結果會在圖書館網站的新分頁開啟。
              </p>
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
                    搜尋學校館藏<ExternalMark />
                  </button>
                </div>
              </form>
            </>
          ) : (
            <CatalogSearchPanel enabled={verifiedSearch} searchUrl={catalogSearchUrl}>
              <p className={styles.catalogDescription}>
                {verifiedSearch
                  ? '搜尋結果會在新分頁開啟，可到館方網站查看借閱與預約狀態。'
                  : '請前往校方館藏網站搜尋。可先在這裡輸入並複製關鍵字，開啟後再貼上。'}
              </p>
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
                    setCopyMessage('');
                  }}
                  maxLength={queryMaxLength}
                  required={verifiedSearch}
                />
              </label>
              {library.catalogQueryMaxLength ? (
                <p className={styles.queryLimit}>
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
                    直接搜尋本校館藏<ExternalMark />
                  </button>
                )}
                <a
                  className={`${styles.catalogAction} ${verifiedSearch ? '' : styles.primaryAction}`}
                  href={library.catalogUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  前往官方館藏入口<ExternalMark />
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
              {copyMessage && (
                <p className={styles.copyMessage} role="status">
                  {copyMessage}
                </p>
              )}
            </CatalogSearchPanel>
          )}
        </section>
        <section className={styles.entry} aria-labelledby="library-account-title">
          <h2 id="library-account-title">借閱紀錄與續借</h2>
          <div className={styles.entryBody}>
            <p className={styles.meta}>
              登入圖書館帳號，即可查看到期日及續借資格。
            </p>
            {library.accountUrl ? (
              <a className="btn" href={library.accountUrl} target="_blank" rel="noopener noreferrer">
                前往我的借閱紀錄<ExternalMark />
              </a>
            ) : (
              <a className="btn" href={library.websiteUrl} target="_blank" rel="noopener noreferrer">
                從本校圖書館官網登入<ExternalMark />
              </a>
            )}
          </div>
        </section>
        <section className={styles.entry} aria-labelledby="library-visit-title">
          <h2 id="library-visit-title">到館前先看看</h2>
          <div className={styles.entryBody}>
            <p className={styles.meta}>開放時間與空間使用規定可能因假日或館方公告調整。</p>
            <div className={styles.entryLinks}>
              {library.hoursUrl && (
                <a className="btn" href={library.hoursUrl} target="_blank" rel="noopener noreferrer">
                  開館時間<ExternalMark />
                </a>
              )}
              {library.spacesUrl && (
                <a className="btn" href={library.spacesUrl} target="_blank" rel="noopener noreferrer">
                  空間與設備預約<ExternalMark />
                </a>
              )}
              {library.electronicResourcesUrl && (
                <a className="btn" href={library.electronicResourcesUrl} target="_blank" rel="noopener noreferrer">
                  電子資源<ExternalMark />
                </a>
              )}
              <a className="btn" href={library.websiteUrl} target="_blank" rel="noopener noreferrer">
                {library.hoursUrl ? '圖書館官網' : '開館時間與服務資訊'}<ExternalMark />
              </a>
            </div>
          </div>
        </section>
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
