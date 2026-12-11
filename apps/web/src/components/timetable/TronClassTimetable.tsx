'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { isTronClassActorRevoked } from '@campus/shared/src/tronClassIntegration';
import type { TronClassCourseIndex } from '@campus/shared/src/tronClassCourseIndex';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { invalidateTronClassSnapshot } from '@/lib/tronClassSnapshotContinuity';
import { createTronClassClient, tronClassErrorMessage, TronClassRequestError } from '@/lib/tronClassIntegrationClient';
import { useTronClassCoursework } from '@/lib/useTronClassCoursework';
import styles from '@/components/today/TodaySchoolCoursework.module.css';

type DirectoryState =
  | { phase: 'loading' }
  | { phase: 'error'; message: string }
  | { phase: 'ready'; index: TronClassCourseIndex };

/** The caller keys this list to a platform session and freshly checked binding revision. */
export function TronClassCourseList({ accountId, context, revision }: { accountId: string; context: string; revision: string }) {
  const [state, setState] = useState<DirectoryState>({ phase: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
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
  }, [accountId, attempt, context, revision]);

  return <section className={styles.section} aria-label="玩課雲課表" aria-busy={state.phase === 'loading'}>
    <div className={styles.heading}>
      <h2>玩課雲課表</h2>
      <Link className={styles.link} href="/tronclass?campus=pu">查看課程內容</Link>
    </div>
    {state.phase === 'loading' && <p role="status">正在載入課表…</p>}
    {state.phase === 'error' && <>
      <p role="alert">{state.message}</p>
      <button className={styles.button} onClick={() => { setState({ phase: 'loading' }); setAttempt(value => value + 1); }}>重試載入課表</button>
    </>}
    {state.phase === 'ready' && <>
      {(state.index.partial || state.index.errors.length > 0) &&
        <p className={styles.notice} role="status">部分課程尚未載入，可前往玩課雲核對。</p>}
      {state.index.courses.length > 0 ? <ul className={styles.list}>
        {state.index.courses.map(course => <li key={course.id}>
          <a className={styles.row} href={course.href} target="_blank" rel="noopener noreferrer">
            <span className={styles.title}>{course.name}</span>{' '}
            <span>{course.scheduleText || '玩課雲未提供上課時間'}</span>{' '}
            {course.teachers.length > 0 && <span className={styles.meta}>{course.teachers.join('、')}</span>}
          </a>
        </li>)}
      </ul> : !state.index.partial && !state.index.errors.length && <p>玩課雲目前沒有進行中或即將開始的課程。</p>}
    </>}
  </section>;
}

export function TronClassTimetable({ connectWhenDisconnected = true }: { connectWhenDisconnected?: boolean } = {}) {
  const enabled = useTronClassConnectEnabled();
  const nuni = useOptionalNuniSession();
  const school = useOptionalSelectedSchool();
  const schoolId = school?.catalogStatus === 'ready' && !school.loading ? school.selectedSchoolId : null;
  const session = nuni?.session && !nuni.error && !nuni.loading && !nuni.pendingLogout
    ? { accountId: nuni.session.platformAccountId, context: nuni.session.context } : null;
  const { view, load } = useTronClassCoursework({
    session, schoolId: schoolId ?? null, paused: !enabled,
    onSessionInvalidated: () => { void nuni?.refresh(); },
  });
  if (view.phase === 'disabled') return null;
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
