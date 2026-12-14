'use client';

import { useEffect } from 'react';
import { isTronClassActorRevoked } from '@campus/shared/src/tronClassIntegration';
import type { TronClassCourseIndex, TronClassCourseSummary } from '@campus/shared/src/tronClassCourseIndex';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';
import { invalidateTronClassSnapshot } from '@/lib/tronClassSnapshotContinuity';
import { createTronClassClient, tronClassErrorMessage, TronClassRequestError } from '@/lib/tronClassIntegrationClient';
import listStyles from '@/components/today/TodaySchoolCoursework.module.css';
import Link from 'next/link';
import { useState, useSyncExternalStore } from 'react';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { formatTaipeiDateTime } from '@campus/shared/src/taipeiTime';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Input';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { schoolCourseHref } from '@/lib/schoolCourseRoutes';
import {
  TRONCLASS_SNAPSHOT_CLOCK_SKEW_MS,
  TRONCLASS_SNAPSHOT_MAX_AGE_MS,
} from '@/lib/tronClassSnapshotContinuity';
import { useTronClassCoursework } from '@/lib/useTronClassCoursework';
import { commonSchoolScheduleWindow, schoolTimetableRecords } from '@/lib/schoolTimetableRecords';
import {
  buildRealWeekTimetable,
  realCoursesToCalendarRecords,
  REAL_WEEK_DAY_LABELS,
} from '@campus/shared/src/timetable/realWeekTimetable';
import { PersonalCalendarExport } from './PersonalCalendarExport';
import styles from './TronClassTimetable.module.css';

const LOGIN_HREF = '/auth/platform/campus?returnUrl=%2Ftimetable%3Fcampus%3Dpu';

function schoolScheduleLabel(course: TronClassCourseSummary): string {
  if (course.datedMeetings !== undefined) {
    return course.datedMeetings.length
      ? course.datedMeetings.map(meeting => `${meeting.date} ${meeting.startTime}–${meeting.endTime}${meeting.location ? `（${meeting.location}）` : ''}`).join('；')
      : '查詢期間沒有排課';
  }
  return course.scheduleText?.trim() || course.schedule?.trim() || '校方未提供上課時間';
}

// Render reads a stable clock snapshot. Wall-clock changes are published by the
// subscription, so a mounted timetable also retires stale rows without a click.
function createTimetableClock() {
  let now = Date.now();
  return {
    getSnapshot: () => now,
    getServerSnapshot: () => 0,
    subscribe(notify: () => void) {
      const update = () => {
        const next = Date.now();
        if (next !== now) {
          now = next;
          notify();
        }
      };
      const timer = window.setInterval(update, 1000);
      window.addEventListener('focus', update);
      document.addEventListener('visibilitychange', update);
      update();
      return () => {
        window.clearInterval(timer);
        window.removeEventListener('focus', update);
        document.removeEventListener('visibilitychange', update);
      };
    },
  };
}

function Entry({ href, children, label }: { href: string; children: string; label?: string }) {
  return (
    <Link href={href} className={styles.entry} aria-label={label}>
      <img src="/design/services/services.svg" alt="" width={24} height={24} />
      <span>{children}</span>
      <img src="/design/workload/arrow.svg" alt="" width={24} height={24} />
    </Link>
  );
}

export function TimetablePersonalActions({
  calendarHref,
  importHref,
}: {
  calendarHref: string;
  importHref: string;
}) {
  return (
    <section className={styles.card} aria-label="我的行程">
      <h2>我的行程</h2>
      <Entry href={calendarHref}>新增個人行程</Entry>
      <Entry href={importHref}>手動匯入課表</Entry>
      <Entry href="#timetable-share">分享課表</Entry>
    </section>
  );
}

/** Campus login revision scopes the timetable; a platform login alone never grants a school read. */
export function TronClassTimetable() {
  const auth = useOptionalNuniSession();
  const school = useOptionalSelectedSchool();
  const session = auth?.session;
  const revision = session?.courseworkRevision;
  const schoolId = school
    ? school.requestedUnavailable
      ? null
      : school.selectedSchoolId
    : revision
      ? 'pu'
      : null;

  if (!isProvidenceSchoolId(schoolId)) return null;
  if (school?.loading || auth?.loading || auth?.pendingLogout) {
    return (
      <section className={styles.card} aria-label="校方課表">
        <p role="status">正在確認校方課表登入…</p>
      </section>
    );
  }
  if (auth?.error) {
    return (
      <section className={styles.card} aria-label="校方課表">
        <p role="alert" className={styles.error}>
          {auth.error}
        </p>
        <Button variant="outline" onClick={() => void auth.refresh()}>
          重新確認登入
        </Button>
      </section>
    );
  }
  if (!session || !revision || !/^[a-f0-9]{32}$/.test(revision)) {
    return (
      <section className={styles.card} aria-label="校方課表">
        <h2>校方課表</h2>
        <Entry href={LOGIN_HREF}>使用 TronClass 登入</Entry>
      </section>
    );
  }
  return (
    <TimetableReader
      key={JSON.stringify([session.platformAccountId, session.context, revision, schoolId])}
      accountId={session.platformAccountId}
      context={session.context}
      revision={revision}
    />
  );
}

function TimetableReader({
  accountId,
  context,
  revision,
}: {
  accountId: string;
  context: string;
  revision: string;
}) {
  const { view, load } = useTronClassCoursework({
    session: { accountId, context },
    schoolId: 'pu',
    loginRevision: revision,
    timetableOnly: true,
  });
  const [semester, setSemester] = useState('all');
  const [clock] = useState(createTimetableClock);
  const now = useSyncExternalStore(clock.subscribe, clock.getSnapshot, clock.getServerSnapshot);
  const source = view.courseIndex ?? view.snapshot;
  const age = source ? now - Date.parse(source.fetchedAt) : NaN;
  const connectionCurrent =
    view.connection?.connected &&
    view.connection.revision === revision &&
    (view.connection.expiresAt === null || Date.parse(view.connection.expiresAt) > now);
  const sourceCurrent =
    view.phase === 'ready' &&
    connectionCurrent &&
    source?.revision === revision &&
    Number.isFinite(age) &&
    age >= -TRONCLASS_SNAPSHOT_CLOCK_SKEW_MS &&
    age < TRONCLASS_SNAPSHOT_MAX_AGE_MS;
  const courses = sourceCurrent && source ? source.courses : null;
  const terms = [...new Set(courses?.map((course) => course.semester) ?? [])];
  const activeSemester = terms.some((term) => JSON.stringify(term) === semester) ? semester : 'all';
  const visible = courses?.filter(
    (course) => activeSemester === 'all' || JSON.stringify(course.semester) === activeSemester,
  );
  const partial =
    sourceCurrent && !!source && source.errors.some((issue) => issue.area === 'courses');
  const uncertainTime = !!courses?.some((course) =>
    course.datedMeetings === undefined && !course.scheduleText?.trim() && !course.schedule?.trim());
  const busy = view.phase === 'checking' || view.phase === 'reading';
  const message =
    view.phase === 'disconnected'
      ? '校方課表的登入已失效，請重新用 TronClass 登入。'
      : view.message === '顯示上次讀取的課務，可重新讀取以更新。'
        ? ''
        : view.message;
  const invalidSource = view.phase === 'ready' && !!source && !sourceCurrent;
  const week = visible?.length ? buildRealWeekTimetable(visible, 'pu', { now: new Date(now) }) : null;
  const calendar = visible?.length
    ? realCoursesToCalendarRecords(visible, { schoolId: 'pu', fetchedAt: source?.fetchedAt })
    : null;

  return (
    <section className={styles.root} aria-label="校方課表" aria-busy={busy}>
      {terms.length > 1 && (
        <Select
          label="校方課表學期"
          value={activeSemester}
          onChange={(event) => setSemester(event.target.value)}
          options={[
            { value: 'all', label: '全部學期' },
            ...terms.map((term) => ({ value: JSON.stringify(term), label: term || '未提供學期' })),
          ]}
        />
      )}
      {week && calendar && (
        <section className={styles.card} aria-label="本週課表">
          <h2>本週課表</h2>
          <div className={styles.tableWrap}>
            <table className={styles.weekTable}>
              <thead>
                <tr>
                  <th scope="col">星期</th>
                  <th scope="col">時間</th>
                  <th scope="col">課程</th>
                  <th scope="col">地點</th>
                </tr>
              </thead>
              <tbody>
                {week.rows.map((row) => (
                  <tr key={`${row.courseId}-${row.date ?? row.dayOfWeek}-${row.startTime}-${row.endTime}-${row.location}`}>
                    <th scope="row">{row.date ? <><time dateTime={row.date}>{row.date}</time>{' '}</> : null}
                      {REAL_WEEK_DAY_LABELS[(row.dayOfWeek ?? 1) - 1]}</th>
                    <td>
                      {row.startTime}–{row.endTime}
                    </td>
                    <td>
                      <Link href={schoolCourseHref(row.courseId)}>{row.courseName}</Link>
                    </td>
                    <td>{row.location || '地點未提供'}</td>
                  </tr>
                ))}
                {week.unscheduled.map((row) => (
                  <tr key={`unscheduled-${row.courseId}`}>
                    <th scope="row">時間未確認</th>
                    <td>{row.scheduleText || '校方未提供上課時間'}</td>
                    <td>
                      <Link href={schoolCourseHref(row.courseId)}>{row.courseName}</Link>
                    </td>
                    <td>地點未提供</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PersonalCalendarExport
            records={calendar.records}
            schoolId="pu"
            termKey={calendar.termKey}
            disabled={busy || partial}
          />
        </section>
      )}
      {visible?.map((course) => (
        <article key={course.id} className={styles.card} aria-label={course.name}>
          <h2>{course.semester || '校方課程'}</h2>
          <dl className={styles.values}>
            <div>
              <dt>{schoolScheduleLabel(course)}</dt>
              <dd>{course.name}</dd>
            </div>
            <div>
              <dt>來源</dt>
              <dd>校方課表</dd>
            </div>
          </dl>
          <Entry href={schoolCourseHref(course.id)} label={`開啟校方課程：${course.name}`}>
            開啟校方課程
          </Entry>
        </article>
      ))}
      <section className={styles.card} aria-label="資料狀態">
        <h2>資料狀態</h2>
        {busy && <p role="status">正在讀取校方課表…</p>}
        {message && (
          <p role={view.phase === 'error' || view.phase === 'disconnected' ? 'alert' : 'status'}>
            {message}
          </p>
        )}
        {invalidSource && (
          <p role="alert" className={styles.error}>
            校方課表已過期或來源變更，請重新讀取。
          </p>
        )}
        {(partial || uncertainTime) && (
          <p className={styles.warning} role="status">
            部分排課時間尚未確認
          </p>
        )}
        {courses?.length === 0 && !partial && <p role="status">本次校方課表沒有課程。</p>}
        {sourceCurrent && source && (
          <time dateTime={source.fetchedAt}>
            讀取時間：{formatTaipeiDateTime(source.fetchedAt)}
          </time>
        )}
        {(view.phase === 'ready' || view.phase === 'error') && (
          <Button variant="outline" fullWidth onClick={() => void load(view.phase === 'ready')}>
            重新讀取課表
          </Button>
        )}
        {view.phase === 'disconnected' && <Entry href={LOGIN_HREF}>重新用 TronClass 登入</Entry>}
      </section>
    </section>
  );
}

type DirectoryState =
  | { phase: 'loading' }
  | { phase: 'error'; message: string }
  | { phase: 'ready'; index: TronClassCourseIndex };

/** The caller keys this list to a platform session and freshly checked binding revision. */
export function TronClassCourseList({ accountId, context, revision, index }: {
  accountId: string; context: string; revision: string; index?: TronClassCourseIndex;
}) {
  const [state, setState] = useState<DirectoryState>({ phase: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (index) return;
    const controller = new AbortController();
    const client = createTronClassClient({ kind: 'platform', context });
    void client.courses(controller.signal, revision, true).then(
      index => { if (!controller.signal.aborted) setState({ phase: 'ready', index }); },
      error => {
        if (controller.signal.aborted) return;
        if (error instanceof TronClassRequestError && isTronClassActorRevoked(error.code)) {
          invalidateTronClassSnapshot({ kind: 'platform', accountId, context, schoolId: 'pu' });
        }
        setState({ phase: 'error', message: tronClassErrorMessage(error) });
      },
    );
    return () => controller.abort();
  }, [accountId, attempt, context, revision, index]);
  const visibleState: DirectoryState = index ? { phase: 'ready', index } : state;
  const window = visibleState.phase === 'ready' ? commonSchoolScheduleWindow(visibleState.index.courses) : undefined;

  return <section className={listStyles.section} aria-label="玩課雲課表" aria-busy={visibleState.phase === 'loading'}>
    <div className={listStyles.heading}>
      <h2>玩課雲課表</h2>
      <Link className={listStyles.link} href="/tronclass?campus=pu">查看課程內容</Link>
    </div>
    {visibleState.phase === 'loading' && <p role="status">正在載入課表…</p>}
    {visibleState.phase === 'error' && <>
      <p role="alert">{visibleState.message}</p>
      <button className={listStyles.button} onClick={() => { setState({ phase: 'loading' }); setAttempt(value => value + 1); }}>重試載入課表</button>
    </>}
    {visibleState.phase === 'ready' && <>
      {window && <p aria-label="校方課表查詢期間">
        <time dateTime={window.startDate}>{window.startDate}</time>{' ～ '}<time dateTime={window.endDate}>{window.endDate}</time>
      </p>}
      {(visibleState.index.partial || visibleState.index.errors.length > 0) &&
        <p className={listStyles.notice} role="status">部分課程尚未載入，可前往玩課雲核對。</p>}
      {visibleState.index.courses.length > 0 ? <ul className={listStyles.list}>
        {visibleState.index.courses.map(course => <li key={course.id}>
          <Link className={listStyles.row} href={schoolCourseHref(course.id)}>
            <span className={listStyles.title}>{course.name}</span>{' '}
            <span>{schoolScheduleLabel(course)}</span>{' '}
            {course.teachers.length > 0 && <span className={listStyles.meta}>{course.teachers.join('、')}</span>}
          </Link>
        </li>)}
      </ul> : !visibleState.index.partial && !visibleState.index.errors.length && <p>玩課雲目前沒有進行中或即將開始的課程。</p>}
    </>}
  </section>;
}

export function LinkedSchoolTimetable({
  connectWhenDisconnected = true,
  coursework,
}: {
  connectWhenDisconnected?: boolean;
  coursework?: ReturnType<typeof useTronClassCoursework>;
} = {}) {
  const enabled = useTronClassConnectEnabled();
  const nuni = useOptionalNuniSession();
  const school = useOptionalSelectedSchool();
  const schoolId = school?.catalogStatus === 'ready' && !school.loading ? school.selectedSchoolId : null;
  const session = nuni?.session && !nuni.error && !nuni.loading && !nuni.pendingLogout
    ? { accountId: nuni.session.platformAccountId, context: nuni.session.context } : null;
  const own = useTronClassCoursework({
    session: coursework ? null : session,
    schoolId: coursework ? null : (schoolId ?? null),
    paused: !enabled || !!coursework,
    onSessionInvalidated: () => { void nuni?.refresh(); },
  });
  const { view, load } = coursework ?? own;
  if (view.phase === 'disabled') return null;
  if (coursework && session) {
    const current = schoolTimetableRecords(view, schoolId ?? '');
    const source = current.connected ? view.courseIndex ?? view.snapshot : null;
    if (source) {
      const errors = source.errors.filter(issue => issue.area === 'courses').map(issue => ({
        courseId: null, area: 'courses' as const, message: issue.message,
      }));
      return <TronClassCourseList accountId={session.accountId} context={session.context}
        revision={source.revision} index={{ kind: 'course-index', revision: source.revision,
          fetchedAt: source.fetchedAt, courses: source.courses, errors, partial: errors.length > 0 }} />;
    }
    if (current.loading) return <p role="status">正在確認玩課雲課表…</p>;
    if (current.error) return <div><p role="alert">{current.error}</p>
      <button className="btn" onClick={() => void load(view.phase === 'ready')}>重試載入課表</button></div>;
  }
  if (session && view.connection?.revision) {
    return <TronClassCourseList key={JSON.stringify([session.accountId, session.context, view.connection.revision])}
      accountId={session.accountId} context={session.context} revision={view.connection.revision} />;
  }
  if (view.phase === 'disconnected') {
    if (!connectWhenDisconnected) return null;
    return <Link className="btn" href="/tronclass?campus=pu">{view.reconnect ? '重新連接玩課雲' : '連接靜宜玩課雲'}</Link>;
  }
  if (view.phase === 'error') {
    return <div><p role="alert">{view.message}</p><button className="btn" onClick={() => void load(false)}>重試載入課表</button></div>;
  }
  return <p role="status">正在確認玩課雲課表…</p>;
}
