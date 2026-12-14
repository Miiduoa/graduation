'use client';

import { tronClassCourseScheduleText, type TronClassCourseSummary } from '@campus/shared/src/tronClassCourseIndex';
import { splitCurrentTermCourses } from '@campus/shared/src/tronClassCourseTerm';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';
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
import { TRONCLASS_SNAPSHOT_CLOCK_SKEW_MS } from '@/lib/tronClassSnapshotContinuity';
import { useTronClassTimetable } from '@/lib/useTronClassTimetable';
import { useSchoolTimetable } from '@/lib/useSchoolTimetable';
import { savedSchoolTimetableRecords } from '@/lib/schoolTimetableRecords';
import type { TronClassTimetableView } from '@/lib/tronClassTimetableSnapshot';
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
  return tronClassCourseScheduleText(course) || '校方未提供上課時間';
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
  const { view, load } = useTronClassTimetable({
    session: { accountId, context },
    schoolId: 'pu',
    loginRevision: revision,
  });
  const [semester, setSemester] = useState('all');
  const [clock] = useState(createTimetableClock);
  const now = useSyncExternalStore(clock.subscribe, clock.getSnapshot, clock.getServerSnapshot);
  const source = view.snapshot;
  const saved = savedSchoolTimetableRecords(view, 'pu', now);
  // Response freshness is checked on receipt. Saved display data follows the
  // verified binding lifetime instead of the coursework response cache limit.
  const age = source ? now - Date.parse(source.fetchedAt) : NaN;
  const connectionCurrent =
    view.connection?.connected &&
    (view.connection.expiresAt === null || Date.parse(view.connection.expiresAt) > now);
  const sourceCurrent =
    view.phase !== 'disabled' && view.phase !== 'disconnected' &&
    connectionCurrent &&
    source?.revision === view.connection?.revision &&
    Number.isFinite(age) &&
    age >= -TRONCLASS_SNAPSHOT_CLOCK_SKEW_MS;
  const courses = sourceCurrent && source ? source.courses : null;
  const terms = [...new Set(courses?.map((course) => course.semester) ?? [])];
  const activeSemester = terms.some((term) => JSON.stringify(term) === semester) ? semester : 'all';
  const visible = courses?.filter(
    (course) => activeSemester === 'all' || JSON.stringify(course.semester) === activeSemester,
  );
  const partial =
    sourceCurrent && !!source && (source.partial || !!saved.error);
  const uncertainTime = !!courses?.some((course) =>
    course.datedMeetings === undefined && !tronClassCourseScheduleText(course));
  const busy = view.phase === 'checking' || view.phase === 'reading';
  const message =
    view.phase === 'disconnected'
      ? '校方課表的登入已失效，請重新用 TronClass 登入。'
      : view.message === '顯示上次讀取的課務，可重新讀取以更新。'
        ? ''
        : saved.error || view.message;
  const invalidSource = view.phase === 'ready' && !!source && !sourceCurrent;
  const week = visible?.length ? buildRealWeekTimetable(visible, 'pu', { now: new Date(now) }) : null;
  const calendar = visible?.length
    ? realCoursesToCalendarRecords(visible, { schoolId: 'pu', fetchedAt: source?.fetchedAt,
      now: source ? new Date(source.fetchedAt) : new Date(now) })
    : null;

  return (
    <section className={styles.root} aria-label="校方課表" aria-busy={busy}>
      {saved.window && <p aria-label="校方課表查詢期間">
        <time dateTime={saved.window.startDate}>{saved.window.startDate}</time>{' ～ '}
        <time dateTime={saved.window.endDate}>{saved.window.endDate}</time>
      </p>}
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
          <Button variant="outline" fullWidth onClick={() => void load(true)}>
            重新讀取課表
          </Button>
        )}
        {view.phase === 'disconnected' && <Entry href={LOGIN_HREF}>重新用 TronClass 登入</Entry>}
      </section>
    </section>
  );
}

/** A directory uses the same saved timetable as the home and weekly views. */
export function TronClassCourseList({ accountId, context, revision, view: suppliedView }: {
  accountId: string; context: string; revision: string; view?: TronClassTimetableView;
}) {
  const nuni = useOptionalNuniSession();
  const own = useTronClassTimetable({
    session: suppliedView ? null : { accountId, context }, schoolId: 'pu',
    loginRevision: nuni?.session?.courseworkRevision,
    paused: !!suppliedView,
  });
  const view = suppliedView ?? own.view;
  const source = view.snapshot?.revision === revision ? view.snapshot : null;
  const [clock] = useState(createTimetableClock);
  const now = useSyncExternalStore(clock.subscribe, clock.getSnapshot, clock.getServerSnapshot);
  const current = savedSchoolTimetableRecords(view, 'pu', now);
  const range = current.window;
  const busy = view.phase === 'checking' || view.phase === 'reading';

  // TronClass keeps old courses "ongoing"; this term's courses lead and the rest fold away.
  const terms = source && current.connected ? splitCurrentTermCourses(source.courses, new Date(now)) : null;
  const courseRow = (course: TronClassCourseSummary) => {
    const schedule = course.datedMeetings !== undefined || tronClassCourseScheduleText(course)
      ? schoolScheduleLabel(course) : '';
    return <li key={course.id}>
      <Link className={listStyles.row} href={schoolCourseHref(course.id)} aria-label={course.name}>
        <span className={listStyles.title}>{course.name}</span>{' '}
        {schedule && <><span>{schedule}</span>{' '}</>}
        {course.teachers.length > 0 && <span className={listStyles.meta}>{course.teachers.join('、')}</span>}
      </Link>
    </li>;
  };

  return <section className={listStyles.section} aria-label="玩課雲課表" aria-busy={busy}>
    <div className={listStyles.heading}>
      <h2>玩課雲課表</h2>
      <Link className={listStyles.link} href="/tronclass?campus=pu">查看課程內容</Link>
    </div>
    {busy && <p role="status">正在載入課表…</p>}
    {current.error && <p role="alert">{current.error}</p>}
    {source && current.connected && <>
      {range && <p aria-label="校方課表查詢期間">
        <time dateTime={range.startDate}>{range.startDate}</time>{' ～ '}<time dateTime={range.endDate}>{range.endDate}</time>
      </p>}
      {source.partial && <p className={listStyles.notice} role="status">部分課程尚未載入，可手動更新課表。</p>}
      {terms && terms.current.length > 0 && <ul className={listStyles.list}>{terms.current.map(courseRow)}</ul>}
      {terms && terms.other.length > 0 && <details className={listStyles.otherTerms} open={!terms.current.length}>
        <summary>其他學期的課程</summary>
        <ul className={listStyles.list}>{terms.other.map(courseRow)}</ul>
      </details>}
      {!source.courses.length && !source.partial && !current.error && <p>玩課雲目前沒有進行中或即將開始的課程。</p>}
      <time dateTime={source.fetchedAt}>最後更新：{formatTaipeiDateTime(source.fetchedAt)}</time>
    </>}
    {!suppliedView && (source || view.phase === 'error') && <button className={listStyles.button}
      disabled={busy} onClick={() => void own.load(true)}>更新課表</button>}
  </section>;
}

export function LinkedSchoolTimetable({ connectWhenDisconnected = true }: {
  connectWhenDisconnected?: boolean;
} = {}) {
  const enabled = useTronClassConnectEnabled();
  const nuni = useOptionalNuniSession();
  const school = useOptionalSelectedSchool();
  const schoolId = school?.catalogStatus === 'ready' && !school.loading ? school.selectedSchoolId : null;
  const timetable = useSchoolTimetable(schoolId ?? '', !enabled);
  const { view } = timetable;
  const session = nuni?.session && !nuni.error && !nuni.loading && !nuni.pendingLogout
    ? { accountId: nuni.session.platformAccountId, context: nuni.session.context } : null;
  if (timetable.source === 'pu-ecampus') {
    return <section className={styles.card} aria-label="校方課表" aria-busy={timetable.updating}>
      <h2>校方課表</h2>
      <Link className="btn" href="/timetable?campus=pu">查看完整課表</Link>
      {timetable.fetchedAt && <time dateTime={timetable.fetchedAt}>
        最後更新：{formatTaipeiDateTime(timetable.fetchedAt)}
      </time>}
      {timetable.error && <p role="alert">{timetable.error}</p>}
      <button className="btn" disabled={timetable.updating} onClick={() => void timetable.reload()}>更新課表</button>
    </section>;
  }
  if (view.phase === 'disabled') return null;
  if (session && view.connection?.revision) {
    return <>
      <TronClassCourseList accountId={session.accountId} context={session.context}
        revision={view.connection.revision} view={view} />
      <button className="btn" disabled={timetable.loading || timetable.updating}
        onClick={() => void timetable.reload()}>更新課表</button>
    </>;
  }
  if (view.phase === 'disconnected') {
    if (!connectWhenDisconnected) return null;
    return <Link className="btn" href="/tronclass?campus=pu">{view.reconnect ? '重新連接玩課雲' : '連接靜宜玩課雲'}</Link>;
  }
  if (view.phase === 'error') {
    return <div><p role="alert">{view.message}</p><button className="btn" onClick={() => void timetable.reload()}>重試載入課表</button></div>;
  }
  return <p role="status">正在確認玩課雲課表…</p>;
}
