'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { tronClassWorkspaceHref } from '@/lib/tronClassWorkspaceLink';
import { compareTronClassAnnouncements } from '@campus/shared/src/tronClassAnnouncementDigest';
import { compareTronClassHomework, tronClassHomeworkState } from '@campus/shared/src/tronClassWorkspacePresentation';
import type { TronClassHomeworkItem, TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';
import { useTronClassAnnouncements, type TronClassAnnouncementsView } from '@/lib/useTronClassAnnouncements';
import { useTronClassCoursework, type TronClassCourseworkOptions } from '@/lib/useTronClassCoursework';
import styles from './TodaySchoolCoursework.module.css';

type Props = TronClassCourseworkOptions;
const workspaceHref = tronClassWorkspaceHref();
/** Home shows a few recent notices only; the workspace keeps each course's full list. */
const RECENT_ANNOUNCEMENT_DAYS = 14;
const RECENT_ANNOUNCEMENT_ROWS = 3;
const DAY_MS = 86_400_000;
const TAIPEI_OFFSET_MS = 8 * 3_600_000;
const dayFormatter = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric' });
const dateFormatter = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', year: 'numeric', month: 'numeric', day: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
function formatDate(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? dateFormatter.format(date) : '時間待確認';
}
/** Platform bindings are independent of Firebase school sessions. Never fall back between them. */
export function TodaySchoolCoursework({ session, schoolId, paused, onSessionInvalidated, autoRead = true }: Props) {
  if (!session || paused || schoolId !== 'pu') return null;
  return <ScopedCoursework key={JSON.stringify([session.accountId, session.context, schoolId])}
    accountId={session.accountId} context={session.context} onSessionInvalidated={onSessionInvalidated}
    autoRead={autoRead} />;
}

function ScopedCoursework({ accountId, context, onSessionInvalidated, autoRead }: {
  accountId: string; context: string; onSessionInvalidated?: () => void; autoRead: boolean;
}) {
  // Connecting once is the consent to read: keep the home view current without a button press.
  const { view, load } = useTronClassCoursework({ session: { accountId, context }, schoolId: 'pu', onSessionInvalidated, autoRead });
  const busy = view.phase === 'checking' || view.phase === 'reading';
  // Notices follow the verified binding; a failed notice read never touches homework.
  const verified = view.phase === 'ready' || view.phase === 'reading' ? view.connection : null;
  const recheck = useCallback(() => { void load(false); }, [load]);
  const notices = useTronClassAnnouncements({
    session: { accountId, context }, connection: verified, enabled: autoRead,
    deferred: view.phase === 'reading', onRejected: recheck,
  });
  return (
    <section className={styles.section} aria-label="靜宜玩課雲待辦" aria-busy={busy}>
      <div className={styles.heading}>
        <h2>靜宜玩課雲待辦</h2>
        <Link className={styles.link} href={workspaceHref}>前往玩課雲課程</Link>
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
          {!view.snapshot && !autoRead && <p className={styles.meta}>按下後讀取進行中與即將開始的課程作業。</p>}
        </div>
      ) : null}
      {view.snapshot && <CourseworkResults key={view.snapshot.fetchedAt} snapshot={view.snapshot} />}
      {verified && notices.view.phase !== 'idle' && (
        <RecentAnnouncements key={notices.view.digest?.fetchedAt ?? notices.view.phase}
          view={notices.view} onRetry={notices.reload} />
      )}
    </section>
  );
}

function CourseworkResults({ snapshot }: { snapshot: TronClassSnapshot }) {
  const [now, setNow] = useState(Date.now);
  const courseRoles = new Map(snapshot.courses.map(course => [course.id, course.courseRole]));
  const studyingHomework = snapshot.homework.filter(item => courseRoles.get(item.courseId) === 'student');
  const teachingCourses = snapshot.courses.filter(course => course.courseRole === 'teacher');
  const unconfirmedCourses = snapshot.courses.filter(course =>
    course.courseRole !== 'student' && course.courseRole !== 'teacher');
  const unconfirmedHomework = snapshot.homework.filter(item =>
    courseRoles.get(item.courseId) !== 'student' && courseRoles.get(item.courseId) !== 'teacher');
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
  const incomplete = snapshot.partial || snapshot.errors.length > 0;
  const pending = studyingHomework.filter(item => tronClassHomeworkState(item, now) === 'pending');
  const overdue = studyingHomework.filter(item => tronClassHomeworkState(item, now) === 'overdue');
  const unknown = studyingHomework.filter(item => item.submitted === null);
  const submitted = studyingHomework.filter(item => item.submitted === true).length;
  return (
    <div className={styles.results}>
      <p className={styles.meta}>來源：靜宜大學玩課雲 · 擷取於 {formatDate(snapshot.fetchedAt)}（台灣時間）</p>
      {incomplete && <div className={styles.notice} role="status">
        <p>這次僅讀到部分課程資料，不能據此判定校方作業都已完成。請重新讀取，或前往玩課雲確認。</p>
        {snapshot.errors.length > 0 && <details><summary>查看未完整讀取的項目（{snapshot.errors.length}）</summary>
          <ul>{snapshot.errors.slice(0, 10).map((error, index) => <li key={index}>{error.message}</li>)}</ul>
          {snapshot.errors.length > 10 && <p>另有 {snapshot.errors.length - 10} 項資料尚未完整讀取。</p>}
        </details>}
      </div>}
      <HomeworkList title="已確認待交" items={pending} now={now} />
      {pending.length === 0 && <p className={styles.meta}>{incomplete || unconfirmedCourses.length > 0
        ? '待辦仍需核對，請重新讀取課程資料。'
        : overdue.length > 0 ? `另有 ${overdue.length} 份未交作業已過截止，請展開下方清單核對。`
          : teachingCourses.length > 0 ? '已確認的修課課程中，未發現待交作業；授課課程請從下方入口查看。'
            : '這次讀取的課程中，未發現已確認待交的作業。'}</p>}
      {unknown.length > 0 && <><p className={styles.meta}>下列作業的繳交狀態尚未確認，請開啟作業查看紀錄。</p>
        <HomeworkList title="繳交狀態待確認" items={unknown} now={now} /></>}
      {overdue.length > 0 && <details className={styles.overdue}>
        <summary>已過截止 <span>{overdue.length}</span></summary>
        <p className={styles.meta}>以下作業依這次讀取的資料顯示未交，截止時間已過；開啟作業可查看補交條件。</p>
        <HomeworkList title="截止已過的未交作業" items={overdue} now={now} />
      </details>}
      {submitted > 0 && <p className={styles.meta}>另有 {submitted} 份已繳交，未列入待辦。</p>}
      {teachingCourses.length > 0 && <details className={styles.overdue}>
        <summary>授課課程 <span>{teachingCourses.length}</span></summary>
        <p className={styles.meta}>這些課程的作業不列為你的待交。進入課程查看授課內容。</p>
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
      {unconfirmedHomework.length > 0 && <HomeworkList title="課程角色待確認的作業" items={unconfirmedHomework} now={now} />}
      <p className={styles.meta}>涵蓋這次回傳的 {snapshot.courses.length} 門課程；作業要求與最新繳交狀態以校方頁面為準。</p>
    </div>
  );
}

function taipeiDay(time: number) {
  return Math.floor((time + TAIPEI_OFFSET_MS) / DAY_MS);
}

function publishedLabel(publishedAt: string, now: number) {
  const time = Date.parse(publishedAt);
  const days = taipeiDay(now) - taipeiDay(time);
  const relative = days <= 0 ? '今天' : days === 1 ? '昨天' : `${days} 天前`;
  return `${dayFormatter.format(time)}（${relative}）`;
}

function RecentAnnouncements({ view, onRetry }: { view: TronClassAnnouncementsView; onRetry: () => void }) {
  const [now] = useState(Date.now);
  const digest = view.digest;
  const since = now - RECENT_ANNOUNCEMENT_DAYS * DAY_MS;
  // Undated notices cannot be shown as recent; the workspace still lists them per course.
  const recent = (digest?.announcements ?? [])
    .filter(item => item.publishedAt !== null && Date.parse(item.publishedAt) >= since)
    .sort(compareTronClassAnnouncements)
    .slice(0, RECENT_ANNOUNCEMENT_ROWS);
  return <div className={styles.group} role="region" aria-label="玩課雲公告" aria-busy={view.phase === 'reading'}>
    <div className={styles.heading}>
      <h3>玩課雲公告</h3>
      <Link className={styles.link} href={workspaceHref}>查看各課公告</Link>
    </div>
    {view.phase === 'reading' && <p className={styles.meta} role="status">正在讀取玩課雲公告…</p>}
    {view.phase === 'error' && <div className={styles.actions}>
      <p className={styles.meta}>玩課雲公告暫時無法讀取，作業清單不受影響。</p>
      <button className={styles.link} type="button" onClick={onRetry}>重新讀取公告</button>
    </div>}
    {digest && <>
      {recent.length > 0 ? <ul className={styles.list}>{recent.map(item => <li key={item.id}>
        <Link className={styles.row} href={tronClassWorkspaceHref(item.courseId, undefined, 'announcements')}>
          <span className={styles.title}>{item.title}</span>
          <span className={styles.meta}>{item.courseName} · <time dateTime={item.publishedAt!}>{publishedLabel(item.publishedAt!, now)}</time></span>
        </Link>
      </li>)}</ul> : !digest.partial && <p className={styles.meta}>最近 {RECENT_ANNOUNCEMENT_DAYS} 天沒有新的課程公告。</p>}
      {digest.partial && <p className={styles.meta}>部分課程的公告尚未讀取完整，請到玩課雲各課程查看。</p>}
    </>}
  </div>;
}

function HomeworkList({ title, items, now }: { title: string; items: TronClassHomeworkItem[]; now: number }) {
  const [expanded, setExpanded] = useState(false);
  const sorted = [...items].sort((a, b) => compareTronClassHomework(a, b, now));
  const visible = expanded ? sorted : sorted.slice(0, 4);
  return <div className={styles.group}>
    <h3>{title} <span>{items.length}</span></h3>
    {items.length > 0 && <ul className={styles.list}>{visible.map(item => <li key={`${item.courseId}:${item.id}`}>
      <Link className={styles.row} href={tronClassWorkspaceHref(item.courseId, item.id)}
        aria-label={`查看作業：${item.title}`}>
        <span className={styles.title}>{item.title}</span>
        <span className={styles.meta}>{item.courseName}</span>
        <span className={styles.meta}>{item.deadline
          ? `${Date.parse(item.deadline) <= now ? '已過截止 · ' : ''}截止 ${formatDate(item.deadline)}`
          : item.deadlineLabel || '截止時間待確認'}</span>
        <span className={styles.link}>查看作業</span>
      </Link>
    </li>)}</ul>}
    {items.length > 4 && <button className={styles.link} type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
      {expanded ? '收起作業' : `顯示其餘 ${items.length - 4} 份作業`}
    </button>}
  </div>;
}
