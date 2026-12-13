'use client';

import { useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import Link from 'next/link';
import { materialFailureMessage, readMaterialWithDeadline } from '@campus/shared/src/materialAccess';
import { formatTaipeiDateTime } from '@campus/shared/src/taipeiTime';
import {
  continueSearchableMaterials,
  courseMaterialHref,
  describeMaterial,
  isMaterialNew,
  loadSearchableMaterials,
  restartSearchableMaterials,
  searchCourseMaterials,
  type MaterialSearchSeed,
  type SearchableMaterial,
  type SearchableMaterialsCatalog,
} from '@/lib/courseMaterials';
import { useClientNow } from '@/lib/useMaterialClientState';
import { searchSchoolCourseMaterials } from '@/lib/schoolCourseMaterials';
import type { TronClassCourseworkView } from '@/lib/useTronClassCoursework';
import { useClasses } from './CourseUI';
import { useNuniSession } from './Session';
import { classroomCourseHref } from './studyNavigation';
import shared from './NuniApp.module.css';
import styles from './CourseLearning.module.css';

// The history entry carries only a marker. The search phrase remains in this tab's
// memory and can only be restored by the account and campus that opened the result.
let lastResult: { marker: string; scope: string; url: string; query: string } | null = null;

export function CourseMaterialSearch({
  compact = false,
  seed = null,
  context = '',
  schoolCoursework,
  onJoin,
}: {
  onJoin?: () => void;
  compact?: boolean;
  seed?: MaterialSearchSeed | null;
  context?: string;
  schoolCoursework?: Pick<TronClassCourseworkView, 'snapshot' | 'phase'>;
}) {
  const { session, pendingLogout } = useNuniSession();
  if (!session || pendingLogout) return null;
  const scope = JSON.stringify([session.context, session.platformAccountId, context]);
  return <Search key={scope} scope={scope} onJoin={onJoin} compact={compact} seed={seed} context={context} schoolCoursework={schoolCoursework} />;
}

function Search({
  scope,
  compact,
  seed,
  context,
  schoolCoursework,
  onJoin,
}: {
  onJoin?: () => void;
  scope: string;
  compact: boolean;
  seed: MaterialSearchSeed | null;
  context: string;
  schoolCoursework?: Pick<TronClassCourseworkView, 'snapshot' | 'phase'>;
}) {
  const classes = useClasses();
  const courseApi = useRef(classes);
  const inputId = useId();
  const [restoredQuery] = useState(() => {
    const saved = lastResult;
    if (!saved || saved.scope !== scope || typeof window === 'undefined') return '';
    return saved.url === window.location.href && window.history.state?.nuniMaterialReturn === saved.marker
      ? saved.query : '';
  });
  const [query, setQuery] = useState(restoredQuery);
  const [catalog, setCatalog] = useState<SearchableMaterialsCatalog | null>(null);
  const [reading, setReading] = useState(false);
  const [continuing, setContinuing] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [error, setError] = useState('');
  const [loadEpoch, setLoadEpoch] = useState(0);
  const now = useClientNow();
  const request = useRef(0);
  const loadStarted = useRef(false);
  const continueRequest = useRef(0);
  const restartRequest = useRef(0);
  const mounted = useRef(true);
  const seedAllowed = useRef(!restoredQuery);
  const firstPagePending = useRef(false);
  const suspended = useRef(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    lastResult = null;
  }, [scope]);

  function rememberQuery(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    try {
      const marker = crypto.randomUUID();
      window.history.replaceState({ ...window.history.state, nuniMaterialReturn: marker }, '');
      lastResult = { marker, scope, url: window.location.href, query };
    } catch {
      // Navigation still works if the browser disallows history updates.
    }
  }

  useEffect(() => {
    courseApi.current = classes;
  });

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    function invalidate() {
      request.current += 1;
      continueRequest.current += 1;
      restartRequest.current += 1;
      loadStarted.current = false;
      seedAllowed.current = false;
      firstPagePending.current = false;
      suspended.current = true;
      setCatalog(null);
      setReading(false);
      setContinuing(false);
      setRestarting(false);
      setError('');
    }
    function resume() {
      suspended.current = false;
      setLoadEpoch((value) => value + 1);
    }
    function onVisibility() {
      if (document.visibilityState === 'hidden') invalidate();
      else resume();
    }
    function onShow(event: PageTransitionEvent) {
      if (event.persisted) { invalidate(); resume(); }
    }
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', invalidate);
    window.addEventListener('pageshow', onShow);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', invalidate);
      window.removeEventListener('pageshow', onShow);
    };
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      request.current += 1;
      continueRequest.current += 1;
      restartRequest.current += 1;
      // Clearing the query cancels in-flight catalogue work without keeping stale hits.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setReading(false);
      setContinuing(false);
      setRestarting(false);
      if (firstPagePending.current) {
        setCatalog(null);
        firstPagePending.current = false;
        loadStarted.current = false;
      } else if (!catalog) loadStarted.current = false;
      return;
    }
    if (suspended.current || document.visibilityState === 'hidden' || catalog || loadStarted.current) return;
    loadStarted.current = true;
    firstPagePending.current = true;
    const run = ++request.current;
    setReading(true);
    setError('');
    const api = courseApi.current;
    const fence = { cancelled: () => !mounted.current || run !== request.current };
    void readMaterialWithDeadline(api.list())
      .then((workspaces) => {
        if (fence.cancelled()) return null;
        return loadSearchableMaterials(api, workspaces, seedAllowed.current ? seed : null, fence, setCatalog);
      })
      .then((result) => {
        if (!result || fence.cancelled()) return;
        setCatalog(result);
      })
      .catch((failure) => {
        if (fence.cancelled()) return;
        loadStarted.current = false;
        setError(materialFailureMessage(failure, !navigator.onLine));
      })
      .finally(() => {
        if (mounted.current && run === request.current) {
          firstPagePending.current = false;
          setReading(false);
        }
      });
  }, [catalog, loadEpoch, query, seed]);

  async function loadMore(courseId?: string) {
    const current = catalog;
    if (!current || reading || continuing || restarting) return;
    const pending = current.courses.some(
      (course) => !course.denied && !course.complete && !course.needsRestart && !!course.nextCursor,
    );
    if (!pending) return;
    const run = ++continueRequest.current;
    const loadRun = request.current;
    setContinuing(true);
    const api = courseApi.current;
    const fence = {
      courseId,
      onAccessRemoved: setCatalog,
      cancelled: () =>
        !mounted.current || run !== continueRequest.current || loadRun !== request.current,
    };
    try {
      const next = await continueSearchableMaterials(api, current, fence);
      if (fence.cancelled()) return;
      setCatalog(next);
    } catch (failure) {
      if (fence.cancelled()) return;
      setCatalog({
        ...current,
        partialError: materialFailureMessage(failure, !navigator.onLine),
      });
    } finally {
      if (mounted.current && run === continueRequest.current) setContinuing(false);
    }
  }

  async function restartCatalog(courseId?: string) {
    const current = catalog;
    if (reading || continuing || restarting) return;
    if (current) {
      const stalled = current.courses.some((course) => !course.denied && course.needsRestart);
      if (!stalled) return;
      const run = ++restartRequest.current;
      const loadRun = request.current;
      setRestarting(true);
      const api = courseApi.current;
      const fence = {
        courseId,
        onAccessRemoved: setCatalog,
        cancelled: () =>
          !mounted.current || run !== restartRequest.current || loadRun !== request.current,
      };
      try {
        const next = await restartSearchableMaterials(api, current, fence);
        if (fence.cancelled()) return;
        setCatalog(next);
      } catch (failure) {
        if (fence.cancelled()) return;
        setCatalog({
          ...current,
          partialError: materialFailureMessage(failure, !navigator.onLine),
        });
      } finally {
        if (mounted.current && run === restartRequest.current) setRestarting(false);
      }
      return;
    }
    // First-page catalogue failure: explicit retry without editing the query.
    loadStarted.current = false;
    setError('');
    request.current += 1;
    continueRequest.current += 1;
    restartRequest.current += 1;
    setCatalog(null);
    setLoadEpoch((value) => value + 1);
  }

  const items: SearchableMaterial[] = catalog?.items ?? [];
  const hits = catalog && query.trim() ? searchCourseMaterials(query, items) : [];
  const schoolSnapshot = schoolCoursework && (schoolCoursework.phase === 'ready' || schoolCoursework.phase === 'reading')
    ? schoolCoursework.snapshot : null;
  const schoolHits = searchSchoolCourseMaterials(query, schoolSnapshot);
  const schoolReading = schoolCoursework?.phase === 'checking' || schoolCoursework?.phase === 'reading';
  const schoolIncomplete = !!schoolCoursework && schoolHits.incomplete;
  const needsRestart =
    !!catalog && catalog.courses.some((course) => !course.denied && course.needsRestart);
  const canContinuePages =
    !!catalog &&
    catalog.courses.some(
      (course) => !course.denied && !course.complete && !course.needsRestart && !!course.nextCursor,
    );
  const hasMore = !!catalog && (catalog.truncated || !!catalog.partialError);
  const noHits = !!query.trim() && !!(catalog?.courses.length || schoolSnapshot) &&
    !reading && !schoolReading && !hits.length && !schoolHits.items.length;
  const showContinue =
    !!catalog && !reading && !restarting && query.trim().length > 0 && canContinuePages;
  const showRestart =
    !!query.trim() && !reading && !continuing && (needsRestart || (!!error && !catalog));

  return (
    <section className={compact ? styles.homeSearch : shared.panel} aria-label="跨課找教材">
      {!compact && <h2>跨課搜尋教材</h2>}
      <label className={styles.cabinetSearch} htmlFor={inputId}>
        {compact ? '找所有課的教材' : '搜尋教材'}
        <input
          ref={input}
          id={inputId}
          type="search"
          maxLength={120}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="例如：主鍵、第三週、口試簡報"
          autoComplete="off"
        />
      </label>
      {!!query.trim() && (
        <button type="button" className={`${shared.button} ${shared.secondary}`} onClick={() => {
          setQuery('');
          input.current?.focus();
        }}>清除關鍵字</button>
      )}
      {reading && <p role="status">正在讀取你各門課的教材…</p>}
      {!!query.trim() && schoolReading && <p role="status">正在更新學校教材…</p>}
      {continuing && <p role="status">正在載入較早的教材頁面…</p>}
      {restarting && <p role="status">正在重新讀取教材…</p>}
      {!!query.trim() && error && (
        <p role="alert" className={shared.notice}>
          <strong>教材目錄暫時讀不到</strong> {error} 部分教材尚未載入。
        </p>
      )}
      {!!query.trim() && schoolIncomplete && !schoolReading && (
        <p role="status">部分學校教材尚未納入搜尋，請更新課程或進入課程查看。</p>
      )}
      {!!query.trim() && (catalog?.skipped ?? 0) > 0 && catalog && (
        <p className={styles.note}>有 {catalog.skipped} 門課目前無法查看，搜尋結果不包含這些課程。</p>
      )}
      {!!query.trim() && needsRestart && catalog?.partialError && (
        <p role="alert" className={styles.note}>
          <strong>教材分頁暫時停住</strong> {catalog.partialError} 請重新讀取教材。
        </p>
      )}
      {!!query.trim() && catalog?.partialError && !needsRestart && (
        <p role="alert" className={styles.note}>
          <strong>還有課程尚未搜完</strong> {catalog.partialError}
        </p>
      )}
      {!!query.trim() && !reading && hasMore && catalog && !catalog.partialError && !needsRestart && (
        <p role="status" className={styles.note}>
          還有課程尚未搜完
        </p>
      )}
      {!!query.trim() && catalog && catalog.courses.length > 0 && (
        <p role="status">
          課程空間已搜完 {catalog.courses.filter((course) => course.complete && !course.denied).length}／{catalog.courses.length} 門
        </p>
      )}
      {!!query.trim() && catalog && !catalog.courses.length && !reading && (
        <div>
          <p>目前沒有可搜尋的課程空間</p>
          {onJoin && <button type="button" className={shared.button} onClick={onJoin}>加入課程</button>}
        </div>
      )}
      {noHits && (
        <p role="status" className={shared.muted}>
          {hasMore || schoolIncomplete || !!error || !!catalog?.skipped
            ? `目前已載入的教材中找不到「${query.trim()}」`
            : `找不到符合「${query.trim()}」的教材`}
        </p>
      )}
      {(hits.length > 0 || schoolHits.items.length > 0) && (
        <ul className={`${shared.list} ${styles.searchHits}`}>
          {hits.map((item) => {
            const described = describeMaterial(item);
            return (
              <li key={`${item.workspaceId}-${item.id}`}>
                <Link
                  className={styles.searchHit}
                  onClick={rememberQuery}
                  href={
                    context
                      ? classroomCourseHref(item.workspaceId, context, {
                          kind: 'material',
                          id: item.id,
                        })
                      : courseMaterialHref(item.workspaceId, item.id)
                  }
                >
                  <strong>{item.title}</strong>
                  <span>
                    {item.courseTitle}
                    {item.unitTitle ? ` · ${item.unitTitle}` : ''}
                    {` · ${described.kindLabel}`}
                    {now != null && isMaterialNew(item.createdAt, now) ? ' · 新教材' : ''}
                  </span>
                  <small>
                    發布 {formatTaipeiDateTime(item.createdAt, { seconds: false })} · 開啟這份教材
                  </small>
                </Link>
              </li>
            );
          })}
          {schoolHits.items.map(item => (
            <li key={item.key}>
              <Link className={styles.searchHit} href={item.href} onClick={rememberQuery}>
                <strong>{item.title}</strong>
                <span>{item.courseTitle} · 教材</span>
                {item.fileNames.length > 0 && <span>{item.fileNames.slice(0, 2).join('、')}</span>}
                <span>查看課程教材</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {schoolHits.total > schoolHits.items.length && (
        <p role="status">已顯示 {schoolHits.items.length} 份學校教材，可加入課名或檔名縮小搜尋範圍。</p>
      )}
      {!!query.trim() && catalog?.courses.map((course) => course.error && !course.denied && (
        <button
          type="button"
          key={course.courseId}
          className={`${shared.button} ${shared.secondary}`}
          disabled={reading || continuing || restarting}
          onClick={() => void (course.needsRestart ? restartCatalog(course.courseId) : loadMore(course.courseId))}
        >
          重試{course.courseTitle}
        </button>
      ))}
      {showContinue && (
        <button
          type="button"
          className={`${shared.button} ${shared.secondary}`}
          disabled={continuing}
          onClick={() => void loadMore()}
        >
          {continuing
            ? '載入較早教材中…'
            : catalog?.partialError
              ? '重試載入較早教材'
              : '繼續載入較早教材'}
        </button>
      )}
      {showRestart && (
        <button
          type="button"
          className={`${shared.button} ${shared.secondary}`}
          disabled={restarting}
          onClick={() => void restartCatalog()}
        >
          {restarting ? '重新讀取教材中…' : '重新讀取教材'}
        </button>
      )}
    </section>
  );
}
