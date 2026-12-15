'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { tronClassActivityHref } from '@campus/shared/src/puLmsReadonly';
import { authorizedTronClassStudentCourse } from '@campus/shared/src/tronClassCourseRole';
import { buildTronClassWorkHref } from '@/lib/tronClassWorkLanding';
import { tronClassWorkspaceHref } from '@/lib/tronClassWorkspaceLink';
import { compareTronClassHomework, tronClassHomeworkState } from '@campus/shared/src/tronClassWorkspacePresentation';
import type { TronClassHomeworkItem, TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';
import {
  schoolCourseworkGapCopy,
  schoolCourseworkHomeworkDetails,
  schoolCourseworkNoticeErrors,
} from '@/lib/schoolCourseworkSources';
import { useTronClassCoursework, type TronClassCourseworkOptions } from '@/lib/useTronClassCoursework';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';
import { NEW_TAB_LABEL } from '@/components/ExternalMark';
import { TronClassCourseList } from '@/components/timetable/TronClassTimetable';
import styles from './TodaySchoolCoursework.module.css';

type Props = TronClassCourseworkOptions & {
  coursework?: ReturnType<typeof useTronClassCoursework>;
  /** Confirmed pending work is already in the unified home timeline. */
  integrated?: boolean;
};
const workspaceHref = tronClassWorkspaceHref();
const dateFormatter = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', year: 'numeric', month: 'numeric', day: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
function formatDate(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? dateFormatter.format(date) : '時間待確認';
}
/** Platform bindings are independent of Firebase school sessions. Never fall back between them. */
export function TodaySchoolCoursework({ session, schoolId, paused, loginRevision, onSessionInvalidated, coursework, integrated }: Props) {
  if (!session || paused || schoolId !== 'pu') return null;
  if (coursework) return <CourseworkView {...coursework} integrated={integrated}
    accountId={session.accountId} context={session.context} />;
  return <ScopedCoursework key={JSON.stringify([session.accountId, session.context, schoolId])}
    loginRevision={loginRevision} accountId={session.accountId} context={session.context} onSessionInvalidated={onSessionInvalidated} />;
}

function ScopedCoursework({ accountId, context, loginRevision, onSessionInvalidated }: {
  accountId: string; context: string; loginRevision?: string; onSessionInvalidated?: () => void;
}) {
  const automaticallyRead = useTronClassConnectEnabled();
  const { view, load } = useTronClassCoursework({
    session: { accountId, context },
    schoolId: 'pu',
    loginRevision,
    automaticallyRead,
    onSessionInvalidated,
  });
  return <CourseworkView view={view} load={load} accountId={accountId} context={context} />;
}

function CourseworkView({ view, load, integrated, accountId, context }: ReturnType<typeof useTronClassCoursework> & {
  integrated?: boolean; accountId: string; context: string;
}) {
  const automaticallyRead = useTronClassConnectEnabled();
  if (view.phase === 'disabled') return null;
  const busy = view.phase === 'checking' || view.phase === 'reading';
  return (<>
    {automaticallyRead && !integrated && view.connection?.revision &&
      <TronClassCourseList key={view.connection.revision} accountId={accountId} context={context} revision={view.connection.revision} />}
    <section className={styles.section} aria-label="靜宜玩課雲待辦" aria-busy={busy}>
      <div className={styles.heading}>
        <h2>靜宜玩課雲待辦</h2>
        <Link className={styles.link} href="/classroom?campus=pu">查看課程</Link>
      </div>
      <div aria-live="polite" aria-atomic="true">
        {view.connection && <p className={styles.meta}>已連接：{view.connection.userName || view.connection.account}
          {view.connection.userName && view.connection.account ? `（${view.connection.account}）` : ''}</p>}
        {view.message && <p className={styles.notice} role={view.phase === 'error' ? 'alert' : undefined}>{view.message}</p>}
        {busy && <p className={styles.meta} role="status">{view.phase === 'checking' ? '正在確認校方連接…' : '正在讀取校方作業，其他內容可以先看。'}</p>}
      </div>
      {view.phase === 'disconnected' ? (
        <Link className={styles.button} href={workspaceHref}>{view.reconnect ? '重新連接玩課雲' : '連接靜宜玩課雲'}</Link>
      ) : view.phase === 'error' ? (
        <button className={styles.button} type="button" onClick={() => void load(false)}>重新確認連接</button>
      ) : view.connection ? (
        <div className={styles.actions}>
          <button className={styles.button} type="button" disabled={busy} onClick={() => void load(true)}>
            {view.phase === 'reading' ? '正在讀取校方待辦…' : view.snapshot ? '重新讀取校方待辦' : '讀取校方待辦'}
          </button>
          {!automaticallyRead && !view.snapshot && <p className={styles.meta}>按下後讀取進行中與即將開始的課程作業。</p>}
        </div>
      ) : null}
      {view.snapshot && <CourseworkResults key={view.snapshot.fetchedAt} snapshot={view.snapshot} integrated={integrated} />}
    </section>
  </>);
}

function CourseworkResults({ snapshot, integrated }: { snapshot: TronClassSnapshot; integrated?: boolean }) {
  const [now, setNow] = useState(Date.now);
  const courses = new Map(snapshot.courses.map(course => [course.id, course]));
  const studyingHomework = snapshot.homework.filter(item =>
    authorizedTronClassStudentCourse(courses.get(item.courseId)));
  const teachingCourses = snapshot.courses.filter(course => course.courseRole === 'teacher');
  const unconfirmedCourses = snapshot.courses.filter(course =>
    course.courseRole !== 'student' && course.courseRole !== 'teacher');
  const unconfirmedHomework = snapshot.homework.filter(item => {
    const course = courses.get(item.courseId);
    return !authorizedTronClassStudentCourse(course) && course?.courseRole !== 'teacher';
  });
  useEffect(() => {
    const nextDeadline = snapshot.homework.reduce((next, item) => {
      const deadline = item.deadline ? Date.parse(item.deadline) : NaN;
      return item.submitted !== true && Number.isFinite(deadline) && deadline > now
        ? Math.min(next, deadline) : next;
    }, Infinity);
    if (!Number.isFinite(nextDeadline)) return;
    // Update at the next deadline, and recheck the clock while a future deadline remains.
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(60_000, Math.max(1, nextDeadline - Date.now())));
    return () => window.clearTimeout(timer);
  }, [now, snapshot.homework]);
  const noticeErrors = schoolCourseworkNoticeErrors(snapshot.errors);
  const homeworkDetails = schoolCourseworkHomeworkDetails(snapshot.errors);
  const gapCopy = schoolCourseworkGapCopy(snapshot.errors);
  const incomplete = snapshot.partial || noticeErrors.length > 0;
  const pending = studyingHomework.filter(item => tronClassHomeworkState(item, now) === 'pending');
  const overdue = studyingHomework.filter(item => tronClassHomeworkState(item, now) === 'overdue');
  const unknown = studyingHomework.filter(item => item.submitted === null);
  const submitted = studyingHomework.filter(item => item.submitted === true).length;
  return (
    <div className={styles.results}>
      <p className={styles.meta}>來源：靜宜大學玩課雲 · 擷取於 {formatDate(snapshot.fetchedAt)}（台灣時間）</p>
      {incomplete && noticeErrors.length > 0 && <div className={styles.notice} role="status">
        <p>這次僅讀到部分課程資料，不能據此判定校方作業都已完成。請重新讀取，或前往玩課雲確認。</p>
        {gapCopy ? <p>{gapCopy}</p> : null}
        {homeworkDetails.labels.length > 0 && <details><summary>查看哪幾門</summary>
          <ul>{homeworkDetails.labels.map((label) => <li key={label}>{label}</li>)}</ul>
          {homeworkDetails.extra > 0 && <p>另有 {homeworkDetails.extra} 門。</p>}
        </details>}
      </div>}
      {incomplete && noticeErrors.length === 0 && <div className={styles.notice} role="status">
        <p>這次僅讀到部分課程資料，不能據此判定校方作業都已完成。請重新讀取，或前往玩課雲確認。</p>
      </div>}
      {!integrated && <HomeworkList title="已確認待交" items={pending} now={now} revision={snapshot.revision} />}
      {!integrated && pending.length === 0 && <p className={styles.meta}>{incomplete || unconfirmedCourses.length > 0
        ? '待辦仍需核對，請重新讀取課程資料。'
        : overdue.length > 0 ? `另有 ${overdue.length} 份未交作業已過截止，請展開下方清單核對。`
          : teachingCourses.length > 0 ? '已確認的修課課程中，未發現待交作業；授課課程請從下方入口查看。'
            : '這次讀取的課程中，未發現已確認待交的作業。'}</p>}
      {unknown.length > 0 && <><p className={styles.meta}>下列作業的繳交狀態尚未確認，請開啟作業查看紀錄。</p>
        <HomeworkList title="繳交狀態待確認" items={unknown} now={now} revision={snapshot.revision} /></>}
      {!integrated && overdue.length > 0 && <details className={styles.overdue}>
        <summary>已過截止 <span>{overdue.length}</span></summary>
        <p className={styles.meta}>以下作業依這次讀取的資料顯示未交，截止時間已過；是否仍可補交，請開啟校方原作業確認。</p>
        <HomeworkList title="截止已過的未交作業" items={overdue} now={now} revision={snapshot.revision} />
      </details>}
      {!integrated && submitted > 0 && <p className={styles.meta}>另有 {submitted} 份已繳交，未列入待辦。</p>}
      {teachingCourses.length > 0 && <details className={styles.overdue}>
        <summary>授課課程 <span>{teachingCourses.length}</span></summary>
        <ul className={styles.list}>{teachingCourses.map(course => <li key={course.id}>
          <Link className={styles.row} href={tronClassWorkspaceHref(course.id)}
            aria-label={`查看授課課程：${course.name}`}>
            <span className={styles.title}>{course.name}</span><span className={styles.link}>查看授課課程</span>
          </Link>
        </li>)}</ul>
      </details>}
      {unconfirmedCourses.length > 0 && <div className={styles.notice}>
        <p>有 {unconfirmedCourses.length} 門課程的角色尚未確認，相關作業未列為已確認待交；請進入課程核對。</p>
        <details><summary>查看角色待確認的課程</summary>
          <ul>{unconfirmedCourses.map(course => <li key={course.id}>
            <Link className={styles.link} href={tronClassWorkspaceHref(course.id)}
              aria-label={`查看角色待確認課程：${course.name}`}>{course.name}</Link>
          </li>)}</ul>
        </details>
      </div>}
      {unconfirmedHomework.length > 0 && <HomeworkList title="課程角色待確認的作業" items={unconfirmedHomework} now={now} revision={snapshot.revision} />}
      <p className={styles.meta}>涵蓋這次回傳的 {snapshot.courses.length} 門課程；作業要求與最新繳交狀態以校方頁面為準。</p>
    </div>
  );
}

function HomeworkList({ title, items, now, revision }: { title: string; items: TronClassHomeworkItem[]; now: number; revision: string }) {
  const [expanded, setExpanded] = useState(false);
  const sorted = [...items].sort((a, b) => compareTronClassHomework(a, b, now));
  const visible = expanded ? sorted : sorted.slice(0, 4);
  return <div className={styles.group}>
    <h3>{title} <span>{items.length}</span></h3>
    {items.length > 0 && <ul className={styles.list}>{visible.map(item => <li key={`${item.courseId}:${item.id}`}>
      <Link className={styles.row} href={buildTronClassWorkHref({ courseId: item.courseId, homeworkId: item.id, revision }) ?? workspaceHref}
        prefetch={false} aria-label={`處理作業：${item.title}`}>
        <span className={styles.title}>{item.title}</span>
        <span className={styles.meta}>{item.courseName}</span>
        <span className={styles.meta}>{item.deadline
          ? `${Date.parse(item.deadline) <= now ? '已過截止 · ' : ''}截止 ${formatDate(item.deadline)}`
          : item.deadlineLabel || '截止時間待確認'}</span>
        <span className={styles.link}>處理作業</span>
      </Link>
      <a className={styles.link} href={tronClassActivityHref(item.courseId, item.id)} target="_blank" rel="noopener noreferrer"
        aria-label={`在 TronClass 查看原作業：${item.title}${NEW_TAB_LABEL}`}>校方原作業</a>
    </li>)}</ul>}
    {items.length > 4 && <button className={styles.link} type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
      {expanded ? '收起作業' : `顯示其餘 ${items.length - 4} 份作業`}
    </button>}
  </div>;
}
