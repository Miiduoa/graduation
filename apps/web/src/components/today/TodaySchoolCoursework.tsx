'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { buildTronClassWorkHref } from '@/lib/tronClassWorkLanding';
import { compareTronClassHomework, tronClassHomeworkState } from '@campus/shared/src/tronClassWorkspacePresentation';
import type { TronClassHomeworkItem, TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';
import { useTronClassCoursework, type TronClassCourseworkOptions } from '@/lib/useTronClassCoursework';
import styles from './TodaySchoolCoursework.module.css';

type Props = TronClassCourseworkOptions & {
  coursework?: ReturnType<typeof useTronClassCoursework>;
  /** Confirmed pending work is already in the unified home timeline. */
  integrated?: boolean;
};
const workspaceHref = '/tronclass?campus=pu';
const dateFormatter = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', year: 'numeric', month: 'numeric', day: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
function formatDate(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? dateFormatter.format(date) : '時間待確認';
}
/** Platform bindings are independent of Firebase school sessions. Never fall back between them. */
export function TodaySchoolCoursework({ session, schoolId, paused, onSessionInvalidated, coursework, integrated }: Props) {
  if (!session || paused || schoolId !== 'pu') return null;
  if (coursework) return <CourseworkView {...coursework} integrated={integrated} />;
  return <ScopedCoursework key={JSON.stringify([session.accountId, session.context, schoolId])}
    accountId={session.accountId} context={session.context} onSessionInvalidated={onSessionInvalidated} />;
}

function ScopedCoursework({ accountId, context, onSessionInvalidated }: {
  accountId: string; context: string; onSessionInvalidated?: () => void;
}) {
  const { view, load } = useTronClassCoursework({ session: { accountId, context }, schoolId: 'pu', onSessionInvalidated });
  return <CourseworkView view={view} load={load} />;
}

function CourseworkView({ view, load, integrated }: ReturnType<typeof useTronClassCoursework> & { integrated?: boolean }) {
  const busy = view.phase === 'checking' || view.phase === 'reading';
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
          {!view.snapshot && <p className={styles.meta}>按下後讀取進行中與即將開始的課程作業。</p>}
        </div>
      ) : null}
      {view.snapshot && <CourseworkResults key={view.snapshot.fetchedAt} snapshot={view.snapshot} integrated={integrated} />}
    </section>
  );
}

function CourseworkResults({ snapshot, integrated }: { snapshot: TronClassSnapshot; integrated?: boolean }) {
  const [now, setNow] = useState(Date.now);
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
  const pending = snapshot.homework.filter(item => tronClassHomeworkState(item, now) === 'pending');
  const overdue = snapshot.homework.filter(item => tronClassHomeworkState(item, now) === 'overdue');
  const unknown = snapshot.homework.filter(item => item.submitted === null);
  const submitted = snapshot.homework.filter(item => item.submitted === true).length;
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
      {!integrated && <HomeworkList title="已確認待交" items={pending} now={now} revision={snapshot.revision} />}
      {!integrated && pending.length === 0 && <p className={styles.meta}>{incomplete
        ? '待辦仍需核對，請查看校方原始課程。'
        : overdue.length > 0 ? `另有 ${overdue.length} 份未交作業已過截止，請展開下方清單核對。`
          : '這次讀取的課程中，未發現已確認待交的作業。'}</p>}
      {unknown.length > 0 && <><p className={styles.meta}>下列作業的繳交狀態尚未確認，請開啟原作業核對。</p>
        <HomeworkList title="繳交狀態待確認" items={unknown} now={now} revision={snapshot.revision} /></>}
      {!integrated && overdue.length > 0 && <details className={styles.overdue}>
        <summary>已過截止 <span>{overdue.length}</span></summary>
        <p className={styles.meta}>以下作業依這次讀取的資料顯示未交，截止時間已過；是否仍可補交，請開啟校方原作業確認。</p>
        <HomeworkList title="截止已過的未交作業" items={overdue} now={now} revision={snapshot.revision} />
      </details>}
      {!integrated && submitted > 0 && <p className={styles.meta}>另有 {submitted} 份已繳交，未列入待辦。</p>}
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
    </li>)}</ul>}
    {items.length > 4 && <button className={styles.link} type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
      {expanded ? '收起作業' : `顯示其餘 ${items.length - 4} 份作業`}
    </button>}
  </div>;
}
