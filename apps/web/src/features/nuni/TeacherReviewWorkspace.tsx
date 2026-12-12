'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { NuniError, nuniErrorMessage, type NuniWorkspace } from '@campus/shared/src/nuni';
import {
  matchesFeedbackQueueFilter,
  sortFeedbackQueue,
  type FeedbackQueueFilter,
} from '@campus/shared/src/lmsReviewQueue';
import { formatTaipeiDateTime } from '@campus/shared/src/taipeiTime';
import { AppHeader } from '@/components/AppHeader';
import { CampusIcon } from '@/components/CampusIcon';
import { LoginLink } from '@/components/LoginLink';
import { PageLoadingCard } from '@/components/PageLoadingCard';
import { SiteShell } from '@/components/SiteShell';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { useClasses } from './CourseUI';
import { useNuniSession } from './Session';
import { classroomDirectoryHref, courseSearchKey } from './studyNavigation';
import { teacherReviewReceiptHref } from './teacherReviewNavigation';
import {
  inReviewBatches,
  isTeachingWorkspace,
  readReviewCourse,
  REVIEW_COURSE_BATCH,
  reviewRowState,
  reviewSessionExpired,
  type ReviewCoursePage,
} from './teacherReviewQueue';
import styles from './TeacherReviewWorkspace.module.css';

type CourseState = {
  workspace: NuniWorkspace;
  phase: 'unread' | 'loading' | 'ready' | 'partial' | 'error' | 'denied';
  page?: ReviewCoursePage;
  error?: string;
};
const filters: { value: FeedbackQueueFilter; label: string }[] = [
  { value: 'needs_feedback', label: '等待回饋' },
  { value: 'reviewed', label: '已回饋' },
  { value: 'all', label: '全部' },
];
const ROW_PAGE = 40;

function CourseQueue({ context }: { context: string }) {
  const classes = useClasses();
  const api = useRef(classes);
  useEffect(() => {
    api.current = classes;
  });
  const generation = useRef(0);
  const [epoch, setEpoch] = useState(0);
  const [courses, setCourses] = useState<CourseState[] | null>(null);
  const [directoryBusy, setDirectoryBusy] = useState(true);
  const [error, setError] = useState('');
  const [expired, setExpired] = useState(false);
  const [filter, setFilter] = useState<FeedbackQueueFilter>('needs_feedback');
  const [course, setCourse] = useState('all');
  const [kind, setKind] = useState('all');
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(ROW_PAGE);
  const busy = directoryBusy || !!courses?.some((entry) => entry.phase === 'loading');

  const loadCourses = useCallback(
    async (entries: CourseState[], token: number, continuation = false) => {
      const active = () => generation.current === token;
      const selected = new Set(entries.map((entry) => entry.workspace.id));
      setCourses(
        (current) =>
          current?.map((entry) =>
            selected.has(entry.workspace.id)
              ? {
                  ...entry,
                  phase: 'loading',
                  error: undefined,
                  page: continuation ? entry.page : undefined,
                }
              : entry,
          ) ?? null,
      );
      await inReviewBatches(
        entries,
        async (entry) => {
          try {
            const page = await readReviewCourse(
              api.current,
              entry.workspace.id,
              active,
              continuation ? entry.page : undefined,
            );
            if (!active()) return;
            setCourses(
              (current) =>
                current?.map((candidate) =>
                  candidate.workspace.id === entry.workspace.id
                    ? {
                        workspace: page.workspace,
                        phase: page.complete ? 'ready' : 'partial',
                        page,
                      }
                    : candidate,
                ) ?? null,
            );
          } catch (failure) {
            if (!active()) return;
            if (reviewSessionExpired(failure)) {
              ++generation.current;
              setCourses(null);
              setExpired(true);
              setDirectoryBusy(false);
              setError(nuniErrorMessage(failure));
              return;
            }
            setCourses(
              (current) =>
                current?.map((candidate) =>
                  candidate.workspace.id === entry.workspace.id
                    ? {
                        workspace: entry.workspace,
                        phase:
                          failure instanceof NuniError && [403, 404].includes(failure.status)
                            ? 'denied'
                            : 'error',
                        error: nuniErrorMessage(failure),
                      }
                    : candidate,
                ) ?? null,
            );
          }
        },
        active,
      );
    },
    [],
  );
  const cancelRead = useCallback(() => {
    ++generation.current;
  }, []);

  useEffect(() => {
    const token = ++generation.current;
    setCourses(null);
    setError('');
    setExpired(false);
    setDirectoryBusy(true);
    void api.current
      .list()
      .then(async (result) => {
        if (token !== generation.current) return;
        const entries: CourseState[] = result
          .filter(isTeachingWorkspace)
          .map((workspace) => ({ workspace, phase: 'unread' }));
        setCourses(entries);
        setDirectoryBusy(false);
        await loadCourses(entries.slice(0, REVIEW_COURSE_BATCH), token);
      })
      .catch((failure) => {
        if (token !== generation.current) return;
        setError(nuniErrorMessage(failure));
        setExpired(reviewSessionExpired(failure));
        setDirectoryBusy(false);
      });
    return cancelRead;
    // Classes uses the current verified session through api; this component is keyed by it.
  }, [epoch, loadCourses, cancelRead]);

  const allRows = sortFeedbackQueue((courses ?? []).flatMap((entry) => entry.page?.rows ?? []));
  const complete = courses !== null && courses.every((entry) => entry.phase === 'ready');
  const unread = (courses ?? []).filter((entry) => entry.phase === 'unread');
  const visibleCourses = (courses ?? []).filter((entry) => entry.phase !== 'unread');
  const selectedCourse = courses?.find((entry) => entry.workspace.id === course);
  const needle = courseSearchKey(query);
  const filtered = allRows.filter(
    (row) =>
      matchesFeedbackQueueFilter(row, filter) &&
      (course === 'all' || course === row.workspaceId) &&
      (kind === 'all' || kind === row.kind) &&
      (!needle ||
        courseSearchKey(`${row.courseTitle} ${row.activityTitle} ${row.displayName}`).includes(
          needle,
        )),
  );
  const first = allRows.filter((row) => reviewRowState(row) === 'first').length;
  const resubmitted = allRows.filter((row) => reviewRowState(row) === 'resubmitted').length;
  const resetRows = () => setShown(ROW_PAGE);
  const directoryContext = new URLSearchParams(context);
  directoryContext.set('courses', 'teaching');

  return (
    <div className={styles.workspace}>
      <header className={styles.heading}>
        <h1>批閱工作台</h1>
        <Button variant="outline" loading={busy} onClick={() => setEpoch((value) => value + 1)}>
          更新工作台
        </Button>
      </header>
      <nav className={styles.navigation} aria-label="教師工作區">
        <Link href={classroomDirectoryHref(directoryContext.toString())}>
          <CampusIcon name="course" size={20} />
          授課課程<span aria-hidden="true">→</span>
        </Link>
        <Link href={campusServiceHref('/teacher/appeals', context)}>
          <CampusIcon name="calendar" size={20} />
          課務申訴審核<span aria-hidden="true">→</span>
        </Link>
      </nav>
      {error && (
        <div className={styles.error} role="alert">
          {error}
        </div>
      )}
      {directoryBusy && <PageLoadingCard message="正在讀取授課課程…" compact />}
      {courses !== null && courses.length === 0 && (
        <section className={styles.empty} role="status">
          <h2>目前沒有可批閱的授課課程</h2>
        </section>
      )}
      {!!courses?.length && (
        <>
          <section className={styles.metrics} aria-label="批閱狀態">
            <div>
              <h2>首次待回饋</h2>
              <strong>{complete ? first : '—'}</strong>
            </div>
            <div>
              <h2>重繳待複閱</h2>
              <strong>{complete ? resubmitted : '—'}</strong>
            </div>
          </section>
          {!complete && (
            <p className={styles.status} role="status">
              {busy ? '正在讀取批閱項目…' : '尚有未讀取或讀取失敗的項目，總數待確認。'}
            </p>
          )}
          <div className={styles.columns}>
            <section className={styles.queue} aria-labelledby="teacher-review-title">
              <h2 id="teacher-review-title">作業與測驗</h2>
              <div className={styles.filters} role="group" aria-label="回饋狀態">
                {filters.map((item) => (
                  <Button
                    key={item.value}
                    variant={filter === item.value ? 'primary' : 'outline'}
                    aria-pressed={filter === item.value}
                    onClick={() => {
                      setFilter(item.value);
                      resetRows();
                    }}
                  >
                    {item.label}
                  </Button>
                ))}
              </div>
              <div className={styles.search}>
                <Input
                  label="搜尋批閱項目"
                  placeholder="課程、作業、測驗或學生姓名"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value.slice(0, 120));
                    resetRows();
                  }}
                />
              </div>
              <div className={styles.selects}>
                <Select
                  label="授課課程"
                  value={course}
                  onChange={(event) => {
                    setCourse(event.target.value);
                    resetRows();
                  }}
                  options={[
                    { value: 'all', label: '全部授課課程' },
                    ...(courses ?? []).map((entry) => ({
                      value: entry.workspace.id,
                      label: entry.workspace.title,
                    })),
                  ]}
                />
                <Select
                  label="項目類型"
                  value={kind}
                  onChange={(event) => {
                    setKind(event.target.value);
                    resetRows();
                  }}
                  options={[
                    { value: 'all', label: '作業與測驗' },
                    { value: 'assignment', label: '作業' },
                    { value: 'quiz', label: '測驗' },
                  ]}
                />
              </div>
              {selectedCourse?.phase === 'unread' && (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => void loadCourses([selectedCourse], generation.current)}
                >
                  讀取所選課程
                </Button>
              )}
              {needle && (
                <p className={styles.status} role="status">
                  {filtered.length} 筆符合搜尋{complete ? '' : '（已讀取項目）'}
                </p>
              )}
              {filtered.length > 0 ? (
                <ul className={styles.rows}>
                  {filtered.slice(0, shown).map((row) => (
                    <li key={row.key}>
                      <Link
                        className={styles.receiptLink}
                        href={teacherReviewReceiptHref(row, context)}
                      >
                        <CampusIcon
                          name={row.kind === 'assignment' ? 'course' : 'calendar'}
                          size={22}
                        />
                        <span>
                          {row.courseTitle} · {row.activityTitle} · {row.displayName || '課程成員'}
                        </span>
                        <span aria-hidden="true">→</span>
                      </Link>
                      <div className={styles.receiptStatus}>
                        <span
                          className={
                            reviewRowState(row) === 'reviewed' ? styles.reviewed : styles.pending
                          }
                        >
                          {reviewRowState(row) === 'reviewed'
                            ? '已回饋'
                            : reviewRowState(row) === 'resubmitted'
                              ? '重繳待複閱'
                              : '等待回饋'}
                        </span>
                        <time dateTime={row.submittedAt}>
                          繳交 {formatTaipeiDateTime(row.submittedAt)}
                        </time>
                        {row.dueAt && (
                          <time dateTime={row.dueAt}>截止 {formatTaipeiDateTime(row.dueAt)}</time>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={styles.empty} role="status">
                  {busy
                    ? '正在讀取…'
                    : !complete
                      ? '已讀取的項目中沒有符合的批閱項目。'
                      : needle || course !== 'all' || kind !== 'all'
                        ? '沒有符合篩選的批閱項目。'
                        : filter === 'needs_feedback'
                          ? '目前沒有等待回饋的項目。'
                          : filter === 'reviewed'
                            ? '目前沒有已回饋的項目。'
                            : '目前尚無繳交內容。'}
                </p>
              )}
              {filtered.length > shown && (
                <Button variant="outline" onClick={() => setShown((value) => value + ROW_PAGE)}>
                  顯示更多批閱項目
                </Button>
              )}
            </section>
            <aside className={styles.coursePanel} aria-labelledby="review-course-status">
              <h2 id="review-course-status">課程讀取狀態</h2>
              <ul className={styles.courseStates}>
                {visibleCourses.map((entry) => (
                  <li key={entry.workspace.id}>
                    <h3>{entry.workspace.title}</h3>
                    <p
                      className={entry.error ? styles.error : styles.status}
                      role={entry.error ? 'alert' : 'status'}
                    >
                      {entry.phase === 'loading'
                        ? '讀取中…'
                        : entry.phase === 'ready'
                          ? '已讀取'
                          : entry.error ||
                            (entry.page?.errors.length ? '部分項目讀取失敗' : '尚有項目未讀取')}
                    </p>
                    {entry.page?.errors.map((failure, index) => (
                      <p key={`${index}:${failure}`} className={styles.error}>
                        {failure}
                      </p>
                    ))}
                    {['error', 'denied', 'partial'].includes(entry.phase) && (
                      <Button
                        variant="outline"
                        disabled={busy}
                        aria-label={`${entry.page?.errors.length || entry.error ? '重試' : '繼續讀取'}${entry.workspace.title}`}
                        onClick={() =>
                          void loadCourses([entry], generation.current, entry.phase === 'partial')
                        }
                      >
                        {entry.page?.errors.length || entry.error ? '重試' : '繼續讀取'}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
              {unread.length > 0 && (
                <Button
                  variant="outline"
                  fullWidth
                  disabled={busy}
                  onClick={() =>
                    void loadCourses(unread.slice(0, REVIEW_COURSE_BATCH), generation.current)
                  }
                >
                  讀取更多授課課程
                </Button>
              )}
            </aside>
          </div>
        </>
      )}
      {expired && (
        <LoginLink
          className="btn primary"
          returnPath={`/classroom/review${context ? `?${context}` : ''}`}
        >
          重新登入
        </LoginLink>
      )}
    </div>
  );
}

function VerifiedTeacherReview() {
  const { session, loading, error, pendingLogout, refresh, logout } = useNuniSession();
  const params = useSearchParams();
  const context = useCampusNavigationSearch(params);
  const returnPath = `/classroom/review${context ? `?${context}` : ''}`;
  return (
    <SiteShell header={<AppHeader />}>
      {loading ? (
        <PageLoadingCard message="正在確認登入狀態…" />
      ) : error || pendingLogout ? (
        <section className={styles.empty}>
          <h1>批閱工作台</h1>
          <p role="alert">{error || '正在登出…'}</p>
          <Button onClick={() => void (pendingLogout ? logout() : refresh())}>重試</Button>
        </section>
      ) : !session ? (
        <section className={styles.empty}>
          <h1>登入後開啟批閱工作台</h1>
          <LoginLink className="btn primary" returnPath={returnPath}>
            登入
          </LoginLink>
        </section>
      ) : (
        <CourseQueue
          key={`${session.platformAccountId}:${session.context}:${context}`}
          context={context}
        />
      )}
    </SiteShell>
  );
}

export function TeacherReviewWorkspace() {
  return (
    <Suspense fallback={<PageLoadingCard message="載入中…" />}>
      <VerifiedTeacherReview />
    </Suspense>
  );
}
