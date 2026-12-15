'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/components/AuthGuard';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { usePersonalImportScope, usePersonalImports } from '@/lib/usePersonalImports';
import { useClientNow } from '@/lib/useMaterialClientState';
import { useTronClassTimetable } from '@/lib/useTronClassTimetable';
import {
  loadPersonalTimetable,
  PERSONAL_TIMETABLE_CHANGE,
  TimetableLocalReadError,
  type StoredTimetable,
} from '@/lib/timetable/store';
import {
  applyTimetableCoursesToPlan,
  creditPlannerTimetableCourses,
  plannerCreditsLabel,
  restoreCreditPlan,
  type PlannedCourse,
} from '@/lib/creditPlanner';
import {
  CREDIT_PLAN_UNREADABLE,
  personalTimetablePlannerSources,
  readCreditPlanForWrite,
  replaceCreditPlanFromTimetable,
} from '@/lib/creditPlannerTimetable';
import styles from './academic.module.css';

const LOAD_ERROR = '目前無法讀取課表，請保留本機資料並重新讀取。';
const EMPTY_COPY = '目前沒有本學期課表';
const IMPORT_HREF = '/import?kind=timetable';

function noticeFrom(error: unknown): string {
  return error instanceof Error ? error.message : CREDIT_PLAN_UNREADABLE;
}

export function CreditPlannerTimetable({
  userId,
  schoolId,
  onPlanApplied,
}: {
  userId: string | null;
  schoolId: string;
  onPlanApplied?: () => void;
}) {
  const auth = useAuth();
  const importScope = usePersonalImportScope();
  const imported = usePersonalImports(importScope.scope, !importScope.loading);
  const now = useClientNow();
  const uid = userId ?? auth.user?.uid ?? null;
  const owner = importScope.scope.owner;
  const connectEnabled = useTronClassConnectEnabled();
  const nuni = useOptionalNuniSession();
  const session = nuni?.session && !nuni.loading && !nuni.error && !nuni.pendingLogout
    ? { accountId: nuni.session.platformAccountId, context: nuni.session.context }
    : null;
  const tronclass = useTronClassTimetable({
    session,
    schoolId,
    paused: !connectEnabled || !!nuni?.loading || !!nuni?.error,
    loginRevision: nuni?.session?.courseworkRevision,
  });
  const [timetable, setTimetable] = useState<StoredTimetable | null>(null);
  const [loadError, setLoadError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [notice, setNotice] = useState('');
  const [previousCourses, setPreviousCourses] = useState<PlannedCourse[] | null>(null);

  useEffect(() => {
    if (importScope.loading) return;
    let active = true;
    let generation = 0;
    const refresh = async () => {
      const request = ++generation;
      try {
        const next = await loadPersonalTimetable(uid, schoolId, owner);
        if (!active || request !== generation) return;
        setTimetable(next);
        setLoadError('');
        setLoaded(true);
      } catch (error) {
        if (!active || request !== generation) return;
        setTimetable(null);
        setLoaded(true);
        setLoadError(error instanceof TimetableLocalReadError ? error.message : LOAD_ERROR);
      }
    };
    const retry = () => { void refresh(); };
    void refresh();
    window.addEventListener(PERSONAL_TIMETABLE_CHANGE, retry);
    window.addEventListener('storage', retry);
    return () => {
      active = false;
      window.removeEventListener(PERSONAL_TIMETABLE_CHANGE, retry);
      window.removeEventListener('storage', retry);
    };
  }, [importScope.loading, uid, schoolId, owner]);

  const snapshot = tronclass.view.snapshot;
  const snapshotPending = !snapshot && (tronclass.view.phase === 'checking' || tronclass.view.phase === 'reading');
  const courses = useMemo(() => {
    if (now === null || !loaded || loadError) return [];
    return creditPlannerTimetableCourses(
      personalTimetablePlannerSources(
        timetable, imported.records, schoolId, snapshot, new Date(now),
      ),
      new Date(now),
    );
  }, [now, loaded, loadError, timetable, imported.records, schoolId, snapshot]);

  const reading = importScope.loading || now === null || !loaded || (snapshotPending && courses.length === 0);

  function applyFromTimetable() {
    try {
      const current = readCreditPlanForWrite(window.localStorage, uid, schoolId);
      const result = applyTimetableCoursesToPlan(current, courses);
      const saved = restoreCreditPlan(JSON.stringify(result.next));
      if (!result.added.length || !saved) {
        setNotice(result.skippedMissingCredits && !result.skippedDuplicate && !result.skippedManual
          ? '課表課程學分未填，沒有帶入規劃。'
          : '沒有可帶入的新課程。');
        return;
      }
      replaceCreditPlanFromTimetable(window.localStorage, uid, schoolId, current, saved);
      setPreviousCourses(current.courses);
      setNotice(`已帶入 ${result.added.length} 門課到個人規劃。`);
      onPlanApplied?.();
    } catch (error) {
      setNotice(noticeFrom(error));
    }
  }

  function undoBringIn() {
    if (!previousCourses) return;
    try {
      const current = readCreditPlanForWrite(window.localStorage, uid, schoolId);
      replaceCreditPlanFromTimetable(
        window.localStorage, uid, schoolId, current, { ...current, courses: previousCourses },
      );
      setPreviousCourses(null);
      setNotice('已還原帶入的課程。');
      onPlanApplied?.();
    } catch (error) {
      setNotice(noticeFrom(error));
    }
  }

  return (
    <section className={styles.section} aria-label="我的課表" aria-busy={reading || undefined}>
      <div className={styles.toolbar}>
        <div className={styles.sourceTitle}>
          <h2>本學期修課</h2>
          <span className={styles.sourceBadge}>我的課表</span>
        </div>
        <div className={styles.actions}>
          {courses.length > 0 && (
            <button type="button" className="btn primary" onClick={applyFromTimetable}>
              從課表帶入本學期修課學分
            </button>
          )}
          {previousCourses && (
            <button type="button" className="btn" onClick={undoBringIn}>還原帶入的課程</button>
          )}
        </div>
      </div>
      {reading && <p role="status">正在讀取課表…</p>}
      {!reading && loadError && <p role="alert">{loadError}</p>}
      {!reading && !loadError && courses.length === 0 && (
        <p role="status">
          {EMPTY_COPY}，請先
          <Link href={IMPORT_HREF}>匯入課表</Link>
          。
        </p>
      )}
      {!reading && !loadError && courses.length > 0 && (
        <table className={styles.table}>
          <caption className="srOnly">我的課表本學期課程</caption>
          <thead>
            <tr>
              <th scope="col">課程</th>
              <th scope="col">學期</th>
              <th scope="col">學分</th>
            </tr>
          </thead>
          <tbody>
            {courses.map((course) => (
              <tr key={`${course.name}-${course.semester}`}>
                <th scope="row">{course.name}</th>
                <td>{course.semester}</td>
                <td>{plannerCreditsLabel(course.credits)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
