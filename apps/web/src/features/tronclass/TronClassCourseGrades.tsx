'use client';

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { TronClassCourseGradesResult } from '@campus/shared/src/tronClassCourseGrades';
import type { TronClassCourseRole } from '@campus/shared/src/tronClassCourseRole';
import { isTronClassActorRevoked } from '@campus/shared/src/tronClassIntegration';
import { tronClassErrorMessage, TronClassRequestError, type TronClassClient } from '@/lib/tronClassIntegrationClient';
import { tronClassTime } from './TronClassSource';
import styles from './tronclass.module.css';
import gradeStyles from './TronClassCourseGrades.module.css';

type GradeClient = Pick<TronClassClient, 'courseGrades'>;
type ReadScope = {
  client: GradeClient;
  courseId: number;
  coursePeriod?: 'ended';
  revision: string;
  refreshKey: number;
  attempt: number;
  allowed: boolean;
};
type ReadState = { scope: ReadScope } &
  ({ phase: 'ready'; value: TronClassCourseGradesResult } | { phase: 'error'; message: string });

function gradeLabel(value: TronClassCourseGradesResult['totalScore']) {
  if (value.state === 'published') return `${value.score} 分`;
  return value.state === 'unpublished' ? '尚未公布' : '目前無法確認';
}

/** Private grade values stay within the current client, course and binding. */
export function TronClassCourseGrades({ client, courseId, revision, courseRole, coursePeriod, onConnectionChanged, refreshKey = 0 }: {
  client: GradeClient;
  courseId: number;
  coursePeriod?: 'ended';
  revision: string;
  courseRole?: TronClassCourseRole;
  onConnectionChanged: (reason?: unknown) => void;
  refreshKey?: number;
}) {
  const heading = useId();
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<ReadState | null>(null);
  const connectionChanged = useRef(onConnectionChanged);
  useLayoutEffect(() => { connectionChanged.current = onConnectionChanged; }, [onConnectionChanged]);
  const allowed = courseRole === 'student' && Number.isSafeInteger(courseId) && courseId > 0 && /^[a-f0-9]{32}$/.test(revision);
  const scope = useMemo(() => ({ client, courseId, revision, coursePeriod, refreshKey, attempt, allowed }),
    [client, courseId, revision, coursePeriod, refreshKey, attempt, allowed]);
  const currentRead = allowed && read?.scope === scope ? read : null;
  useEffect(() => {
    if (!scope.allowed) return;
    const controller = new AbortController();
    void scope.client.courseGrades({ courseId: scope.courseId, revision: scope.revision, ...(scope.coursePeriod ? { coursePeriod: scope.coursePeriod } : {}) }, controller.signal).then(value => {
      if (!controller.signal.aborted) setRead({ scope, phase: 'ready', value });
    }).catch((reason: unknown) => {
      if (controller.signal.aborted) return;
      setRead({ scope, phase: 'error', message: tronClassErrorMessage(reason) });
      if (reason instanceof TronClassRequestError &&
        (isTronClassActorRevoked(reason.code) || reason.code === 'TRONCLASS_COURSE_NOT_FOUND')) {
        // A confirmed course removal retires the parent coursework view, just as exams do.
        connectionChanged.current(reason);
      }
    });
    return () => controller.abort();
  }, [scope]);

  if (!allowed) return null;
  const loading = !currentRead;
  return <section aria-labelledby={heading} className={gradeStyles.panel}>
    <div className={styles.heading}>
      <h3 id={heading}>本人成績</h3>
      <button className={styles.textButton} aria-label="重新讀取課程成績" disabled={loading}
        onClick={() => setAttempt(value => value + 1)}>重新整理</button>
    </div>
    {loading && <p role="status">正在讀取本人成績…</p>}
    {currentRead?.phase === 'error' && <p className={styles.error} role="alert">{currentRead.message}</p>}
    {currentRead?.phase === 'ready' && <>
      <dl className={gradeStyles.grades} aria-label="校方公布的本人成績">
        <div><dt>課程總成績</dt><dd>{gradeLabel(currentRead.value.totalScore)}</dd></div>
        <div><dt>原始成績</dt><dd>{gradeLabel(currentRead.value.rawScore)}</dd></div>
      </dl>
      <p className={styles.sourceStamp}>校方資料讀取於 {tronClassTime(currentRead.value.fetchedAt)}</p>
    </>}
  </section>;
}
