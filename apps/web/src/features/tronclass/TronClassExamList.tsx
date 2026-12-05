'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { TronClassCourseExams, TronClassExamScore } from '@campus/shared/src/tronClassCourseExams';
import type { TronClassCourseRole } from '@campus/shared/src/tronClassCourseRole';
import { tcBuildExamViewUrl } from '@campus/shared/src/tronClassCourseLinks';
import { isTronClassActorRevoked } from '@campus/shared/src/tronClassIntegration';
import { tronClassErrorMessage, TronClassRequestError, type TronClassClient } from '@/lib/tronClassIntegrationClient';
import { SourceLink, tronClassTime } from './TronClassSource';
import { useTronClassSchoolReturn } from './useTronClassSchoolReturn';
import styles from './tronclass.module.css';

function ExamActions({ client, courseId, exam, revision, courseRole, waitForReturn, onConnectionChanged }: {
  waitForReturn: ReturnType<typeof useTronClassSchoolReturn>;
  client: TronClassClient;
  courseId: number;
  exam: TronClassCourseExams['exams'][number];
  revision: string;
  courseRole?: TronClassCourseRole;
  onConnectionChanged: (reason?: unknown) => void;
}) {
  const [result, setResult] = useState<TronClassExamScore | 'loading' | null>(null);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const cancelReturn = useRef<(() => void) | null>(null);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      cancelReturn.current?.();
      request.current?.abort();
    };
  }, []);

  async function read() {
    if (!mounted.current || courseRole === 'teacher') return;
    cancelReturn.current?.();
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setResult('loading');
    setError('');
    try {
      const score = await client.examScore({ courseId, examId: exam.id, revision }, controller.signal);
      if (!controller.signal.aborted) setResult(score);
    } catch (reason) {
      if (controller.signal.aborted) return;
      setResult(null);
      if (reason instanceof TronClassRequestError && isTronClassActorRevoked(reason.code)) onConnectionChanged(reason);
      else setError(tronClassErrorMessage(reason));
    }
  }

  const openLabel = exam.availability === 'closed' || exam.availability === 'upcoming'
    ? '查看校方測驗資訊' : '到玩課雲開啟測驗';
  const expanded = result !== null || !!error;
  const label = expanded ? '收起紀錄' : courseRole === 'student' ? '查交卷紀錄與成績' : '確認本人紀錄';
  return <div className={styles.examActions}>
    <SourceLink href={tcBuildExamViewUrl(courseId, exam.id)} label={`${openLabel}：${exam.title}（另開分頁）`}
      onOpen={() => {
        if (!mounted.current) return;
        cancelReturn.current?.();
        request.current?.abort();
        setResult(null);
        setError('');
        if (courseRole === 'student') cancelReturn.current = waitForReturn(() => void read());
      }}>
      {openLabel}
    </SourceLink>
    {courseRole !== 'teacher' && <div>
      <button className={styles.textButton} aria-label={`${label}：${exam.title}`} aria-expanded={expanded}
        onClick={() => {
          if (!expanded) { void read(); return; }
          request.current?.abort();
          setResult(null);
          setError('');
        }}>{label}</button>
      {result === 'loading' && <p role="status" className={styles.muted}>{courseRole === 'student'
        ? '正在讀取成績…' : '正在確認學生身分與紀錄…'}</p>}
      {result && result !== 'loading' && <p role="status" className={styles.muted}>{
        result.state === 'published' ? `成績 ${result.score} 分`
          : result.state === 'unpublished' ? '校方尚未公布成績。' : '目前無法確認這份測驗的成績。'
      }</p>}
      {error && <div>
        <p role="alert" className={styles.error}>{error}</p>
        <button className={styles.textButton} onClick={() => void read()}>{courseRole === 'student'
          ? '重新讀取成績' : '重新確認本人紀錄'}</button>
      </div>}
      {result && result !== 'loading' && <p role="status" className={styles.muted}>
        {result.submission?.state === 'submitted'
          ? `校方已記錄本人交卷${result.submission.submittedAt ? ` · ${tronClassTime(result.submission.submittedAt)}` : ''}`
          : '目前無法確認本人交卷紀錄。'}
      </p>}
    </div>}
  </div>;
}

export function TronClassExamList({ client, courseId, revision, courseRole, onConnectionChanged }: {
  client: TronClassClient;
  courseId: number;
  revision: string;
  courseRole?: TronClassCourseRole;
  onConnectionChanged: (reason?: unknown) => void;
}) {
  const waitForReturn = useTronClassSchoolReturn();
  const [exams, setExams] = useState<TronClassCourseExams['exams'] | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const connectionChanged = useRef(onConnectionChanged);
  useEffect(() => { connectionChanged.current = onConnectionChanged; }, [onConnectionChanged]);
  useEffect(() => {
    const controller = new AbortController();
    void client.exams({ courseId, revision }, controller.signal).then(value => {
      if (controller.signal.aborted) return;
      setExams(value.exams);
    }).catch((reason: unknown) => {
      if (controller.signal.aborted) return;
      if (reason instanceof TronClassRequestError && isTronClassActorRevoked(reason.code)) {
        connectionChanged.current(reason);
      } else setError(tronClassErrorMessage(reason));
    });
    return () => controller.abort();
  }, [client, courseId, revision, attempt]);

  const loading = !error && exams === null;
  return <section aria-labelledby="tronclass-exams-heading">
    <div className={styles.heading}>
      <h3 id="tronclass-exams-heading">課程測驗</h3>
      <button className={styles.textButton} disabled={loading} onClick={() => {
        setExams(null);
        setError('');
        setAttempt(value => value + 1);
      }}>重新讀取測驗</button>
    </div>
    {loading && <p role="status" className={styles.muted}>正在讀取測驗…</p>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {exams?.length === 0 && <p className={styles.empty}>目前沒有可查看的測驗。</p>}
    {courseRole === 'student' && exams && exams.length > 0 && <p className={styles.muted}>在玩課雲作答後，回到本頁會自動核對該筆交卷紀錄。</p>}
    {exams && exams.length > 0 && <ul className={styles.list} aria-label="測驗清單">
      {exams.map(exam => <li key={exam.id} className={styles.homeworkRow}>
        <div className={styles.itemContent}>
          <h4>{exam.title}</h4>
          {((exam.kind && exam.kind !== 'unknown') || (exam.availability && exam.availability !== 'unknown')) && (
            <p className={styles.muted}>{[
              exam.kind === 'practice' && '練習',
              exam.kind === 'exam' && '正式測驗',
              exam.availability === 'upcoming' && '尚未開始',
              exam.availability === 'started' && '已開始',
              exam.availability === 'closed' && '已結束',
            ].filter(Boolean).join(' · ')}</p>
          )}
          <p className={styles.muted}>{[
            exam.startsAt && `開始 ${tronClassTime(exam.startsAt)}`,
            exam.endsAt && `截止 ${tronClassTime(exam.endsAt)}`,
          ].filter(Boolean).join(' · ') || '校方未提供測驗時間'}</p>
        </div>
        <ExamActions key={`${revision}:${courseId}:${exam.id}:${courseRole ?? 'unknown'}`}
          client={client} courseId={courseId} exam={exam} revision={revision} courseRole={courseRole}
          waitForReturn={waitForReturn} onConnectionChanged={onConnectionChanged} />
      </li>)}
    </ul>}
  </section>;
}
