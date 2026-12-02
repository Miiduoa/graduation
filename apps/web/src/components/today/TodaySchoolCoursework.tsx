'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { tronClassActivityHref } from '@campus/shared/src/puLmsReadonly';
import { compareTronClassHomework, tronClassHomeworkState } from '@campus/shared/src/tronClassWorkspacePresentation';
import { createTronClassClient, tronClassErrorMessage, TronClassRequestError } from '@/lib/tronClassIntegrationClient';
import type { TronClassConnection, TronClassHomeworkItem, TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';
import {
  invalidateTronClassSnapshot,
  publishTronClassSnapshot,
  readTronClassSnapshot,
  type TronClassSnapshotScope,
} from '@/lib/tronClassSnapshotContinuity';
import styles from './TodaySchoolCoursework.module.css';

type Props = {
  session: { accountId: string; context: string } | null;
  schoolId: string | null;
  paused?: boolean;
  onSessionInvalidated?: () => void;
};
type View = {
  phase: 'checking' | 'ready' | 'reading' | 'disconnected' | 'error';
  connection: TronClassConnection | null;
  snapshot: TronClassSnapshot | null;
  message: string;
  reconnect: boolean;
};
const initialView: View = { phase: 'checking', connection: null, snapshot: null, message: '', reconnect: false };
const workspaceHref = '/tronclass?campus=pu';
const dateFormatter = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', year: 'numeric', month: 'numeric', day: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
function expired(connection: TronClassConnection) {
  return connection.expiresAt !== null && Date.parse(connection.expiresAt) <= Date.now();
}
function formatDate(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? dateFormatter.format(date) : '時間待確認';
}
function checkedSnapshot(snapshot: TronClassSnapshot): TronClassSnapshot {
  const courses = new Set(snapshot.courses.map(course => course.id));
  const unique = new Map<string, TronClassHomeworkItem>();
  for (const item of snapshot.homework) {
    const key = `${item.courseId}:${item.id}`;
    const previous = unique.get(key);
    if (!courses.has(item.courseId) || !Number.isSafeInteger(item.courseId) || item.courseId <= 0 ||
      !Number.isSafeInteger(item.id) || item.id <= 0 ||
      (previous && (previous.title !== item.title || previous.deadline !== item.deadline ||
        previous.submitted !== item.submitted))) {
      throw new TronClassRequestError('TRONCLASS_SOURCE_MISMATCH', '這次作業來源無法核對，請重新讀取或到玩課雲確認。');
    }
    if (!previous) unique.set(key, item);
  }
  return { ...snapshot, homework: [...unique.values()] };
}

/** Platform bindings are independent of Firebase school sessions. Never fall back between them. */
export function TodaySchoolCoursework({ session, schoolId, paused, onSessionInvalidated }: Props) {
  if (!session || paused || schoolId !== 'pu') return null;
  return <ScopedCoursework key={JSON.stringify([session.accountId, session.context, schoolId])}
    accountId={session.accountId} context={session.context} onSessionInvalidated={onSessionInvalidated} />;
}

function ScopedCoursework({ accountId, context, onSessionInvalidated }: {
  accountId: string; context: string; onSessionInvalidated?: () => void;
}) {
  const client = useMemo(() => createTronClassClient({ kind: 'platform', context }), [context]);
  const snapshotScope = useMemo<TronClassSnapshotScope>(() =>
    ({ kind: 'platform', accountId, context, schoolId: 'pu' }), [accountId, context]);
  const [view, setView] = useState<View>(initialView);
  const currentView = useRef(view);
  const mounted = useRef(false);
  const request = useRef<AbortController | null>(null);
  const knownRevision = useRef<string | null>(null);
  // A local status read only checks the binding's lifetime, not the upstream cookie.
  const rejectedRevision = useRef<string | null>(null);
  const invalidated = useRef(onSessionInvalidated);
  useLayoutEffect(() => { invalidated.current = onSessionInvalidated; }, [onSessionInvalidated]);
  const publish = useCallback((next: View) => {
    currentView.current = next;
    setView(next);
  }, []);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      request.current?.abort();
      request.current = null;
    };
  }, []);

  const load = useCallback(async (read: boolean) => {
    if (!mounted.current || (request.current && (read || currentView.current.phase === 'checking'))) return;
    const previous = currentView.current;
    const expectedRevision = read ? previous.connection?.revision : null;
    if (read && (!expectedRevision || previous.phase !== 'ready')) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const active = () => mounted.current && request.current === controller && !controller.signal.aborted;
    let connection = read ? previous.connection : null;
    let verifiedSnapshot: TronClassSnapshot | null = null;
    publish({ ...initialView, phase: read ? 'reading' : 'checking', connection });
    try {
      connection = await client.status(controller.signal);
      if (!active()) return;
      if (!connection.connected || !connection.revision || expired(connection) ||
        connection.revision === rejectedRevision.current) {
        invalidateTronClassSnapshot(snapshotScope);
        publish({ ...initialView, phase: 'disconnected', reconnect: !!knownRevision.current,
          message: knownRevision.current ? '校方連接已失效，重新連接後就能讀取待辦。' : '連接學校帳號後，可在這裡查看校方作業。' });
        return;
      }
      const changed = !!knownRevision.current && knownRevision.current !== connection.revision;
      if (changed) invalidateTronClassSnapshot(snapshotScope);
      knownRevision.current = connection.revision;
      if (rejectedRevision.current !== connection.revision) rejectedRevision.current = null;
      const remembered = readTronClassSnapshot(snapshotScope, connection);
      verifiedSnapshot = remembered ? checkedSnapshot(remembered) : null;
      if (!read || changed || expectedRevision !== connection.revision) {
        publish({ ...initialView, phase: 'ready', connection, snapshot: verifiedSnapshot,
          message: changed ? '連接的學校帳號已變更，請確認帳號後重新讀取校方待辦。'
            : verifiedSnapshot ? '顯示上次讀取的課務，可重新讀取以更新。' : '' });
        return;
      }
      publish({ ...initialView, phase: 'reading', connection, snapshot: verifiedSnapshot });
      const snapshot = await client.sync(undefined, controller.signal, expectedRevision);
      if (!active()) return;
      if (snapshot.revision !== expectedRevision) {
        throw new TronClassRequestError('TRONCLASS_BINDING_CHANGED', '連接已變更，請重新確認後再讀取。');
      }
      if (expired(connection)) {
        throw new TronClassRequestError('TRONCLASS_RECONNECT_REQUIRED', '校方連接已失效，請重新連接。');
      }
      let checked = checkedSnapshot(snapshot);
      const latest = readTronClassSnapshot(snapshotScope, connection);
      if (latest && Date.parse(latest.fetchedAt) >= Date.parse(checked.fetchedAt)) checked = checkedSnapshot(latest);
      else publishTronClassSnapshot(snapshotScope, expectedRevision, checked, 'all');
      publish({ ...initialView, phase: 'ready', connection, snapshot: checked });
    } catch (error) {
      if (!active()) return;
      const code = error instanceof TronClassRequestError ? error.code : '';
      if (code === 'TRONCLASS_RECONNECT_REQUIRED') {
        invalidateTronClassSnapshot(snapshotScope);
        rejectedRevision.current = connection?.revision ?? knownRevision.current;
        publish({ ...initialView, phase: 'disconnected', reconnect: true, message: '校方登入已失效，請重新連接玩課雲。' });
      } else if (code === 'TRONCLASS_BINDING_CHANGED') {
        invalidateTronClassSnapshot(snapshotScope);
        publish({ ...initialView, phase: 'error', message: '連接已變更，請重新確認後再讀取。' });
      } else if (code === 'SIGN_IN_REQUIRED' || code === 'SESSION_CHANGED') {
        invalidateTronClassSnapshot(snapshotScope);
        publish({ ...initialView, phase: 'error', message: '登入狀態已變更，請重新確認帳號。' });
        invalidated.current?.();
      } else if (code === 'TRONCLASS_SOURCE_MISMATCH' ||
        (error instanceof TronClassRequestError && (error.status === 401 || error.status === 403))) {
        invalidateTronClassSnapshot(snapshotScope);
        publish({ ...initialView, phase: 'error', message: tronClassErrorMessage(error) });
      } else {
        publish({ ...initialView, phase: read && connection?.connected ? 'ready' : 'error',
          connection: read ? connection : null, snapshot: read ? verifiedSnapshot : null,
          message: `${tronClassErrorMessage(error)}${read && verifiedSnapshot ? ' 目前顯示上次讀取的課務，請依下方時間核對。' : ''}` });
      }
    } finally {
      if (request.current === controller) request.current = null;
    }
  }, [client, publish, snapshotScope]);

  useEffect(() => {
    void load(false);
    const recheck = () => { if (document.visibilityState !== 'hidden') void load(false); };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        request.current?.abort();
        request.current = null;
        publish(initialView);
      } else recheck();
    };
    window.addEventListener('focus', recheck);
    window.addEventListener('pageshow', recheck);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', recheck);
      window.removeEventListener('pageshow', recheck);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [load, publish]);
  const expiresAt = view.connection?.expiresAt;
  useEffect(() => {
    if (!expiresAt) return;
    const remaining = Date.parse(expiresAt) - Date.now();
    if (!Number.isFinite(remaining)) return;
    const timer = window.setTimeout(() => {
      invalidateTronClassSnapshot(snapshotScope);
      request.current?.abort();
      request.current = null;
      publish({ ...initialView, phase: 'disconnected', reconnect: true,
        message: '校方連接已到期，請重新連接玩課雲。' });
    }, Math.max(0, remaining));
    return () => window.clearTimeout(timer);
  }, [expiresAt, publish, snapshotScope]);

  const busy = view.phase === 'checking' || view.phase === 'reading';
  return (
    <section className={styles.section} aria-label="靜宜玩課雲待辦" aria-busy={busy}>
      <div className={styles.heading}>
        <div><p className={styles.source}>校方課程</p><h2>靜宜玩課雲待辦</h2></div>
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
      {view.snapshot && <CourseworkResults key={view.snapshot.fetchedAt} snapshot={view.snapshot} />}
    </section>
  );
}

function CourseworkResults({ snapshot }: { snapshot: TronClassSnapshot }) {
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
      <HomeworkList title="已確認待交" items={pending} now={now} />
      {pending.length === 0 && <p className={styles.meta}>{incomplete
        ? '待辦仍需核對，請查看校方原始課程。'
        : overdue.length > 0 ? `另有 ${overdue.length} 份未交作業已過截止，請展開下方清單核對。`
          : '這次讀取的課程中，未發現已確認待交的作業。'}</p>}
      {unknown.length > 0 && <><p className={styles.meta}>下列作業的繳交狀態尚未確認，請開啟原作業核對。</p>
        <HomeworkList title="繳交狀態待確認" items={unknown} now={now} /></>}
      {overdue.length > 0 && <details className={styles.overdue}>
        <summary>已過截止 <span>{overdue.length}</span></summary>
        <p className={styles.meta}>以下作業依這次讀取的資料顯示未交，截止時間已過；是否仍可補交，請開啟校方原作業確認。</p>
        <HomeworkList title="截止已過的未交作業" items={overdue} now={now} />
      </details>}
      {submitted > 0 && <p className={styles.meta}>另有 {submitted} 份已繳交，未列入待辦。</p>}
      <p className={styles.meta}>涵蓋這次回傳的 {snapshot.courses.length} 門課程；作業要求與最新繳交狀態以校方頁面為準。</p>
    </div>
  );
}

function HomeworkList({ title, items, now }: { title: string; items: TronClassHomeworkItem[]; now: number }) {
  const [expanded, setExpanded] = useState(false);
  const sorted = [...items].sort((a, b) => compareTronClassHomework(a, b, now));
  const visible = expanded ? sorted : sorted.slice(0, 4);
  return <div className={styles.group}>
    <h3>{title} <span>{items.length}</span></h3>
    {items.length > 0 && <ul className={styles.list}>{visible.map(item => <li key={`${item.courseId}:${item.id}`}>
      <a className={styles.row} href={tronClassActivityHref(item.courseId, item.id)} target="_blank" rel="noopener noreferrer"
        aria-label={`查看原作業：${item.title}`}>
        <span className={styles.title}>{item.title}</span>
        <span className={styles.meta}>{item.courseName}</span>
        <span className={styles.meta}>{item.deadline
          ? `${Date.parse(item.deadline) <= now ? '已過截止 · ' : ''}截止 ${formatDate(item.deadline)}`
          : item.deadlineLabel || '截止時間待確認'}</span>
        <span className={styles.link}>查看原作業 ↗</span>
      </a>
    </li>)}</ul>}
    {items.length > 4 && <button className={styles.link} type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
      {expanded ? '收起作業' : `顯示其餘 ${items.length - 4} 份作業`}
    </button>}
  </div>;
}
