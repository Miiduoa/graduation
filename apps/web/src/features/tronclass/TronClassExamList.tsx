'use client';

import { useEffect, useRef, useState } from 'react';
import type { TronClassCourseExams, TronClassExamScore } from '@campus/shared/src/tronClassCourseExams';
import { tcBuildExamViewUrl } from '@campus/shared/src/tronClassCourseLinks';
import { isTronClassActorRevoked } from '@campus/shared/src/tronClassIntegration';
import { tronClassErrorMessage, TronClassRequestError, type TronClassClient } from '@/lib/tronClassIntegrationClient';
import { SourceLink, tronClassTime } from './TronClassSource';
import styles from './tronclass.module.css';

function ExamScore({ client, courseId, exam, revision, onConnectionChanged }: {
  client: TronClassClient;
  courseId: number;
  exam: TronClassCourseExams['exams'][number];
  revision: string;
  onConnectionChanged: (reason?: unknown) => void;
}) {
  const [result, setResult] = useState<TronClassExamScore | 'loading' | null>(null);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function read() {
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

  const expanded = result !== null || !!error;
  const label = expanded ? '收起成績' : '查看成績';
  return <div>
    <button className={styles.textButton} aria-label={`${label}：${exam.title}`} aria-expanded={expanded}
      onClick={() => {
        if (!expanded) { void read(); return; }
        request.current?.abort();
        setResult(null);
        setError('');
      }}>{label}</button>
    {result === 'loading' && <p role="status" className={styles.muted}>正在讀取成績…</p>}
    {result && result !== 'loading' && <p role="status" className={styles.muted}>{
      result.state === 'published' ? `成績 ${result.score} 分`
        : result.state === 'unpublished' ? '校方尚未公布成績。' : '目前無法確認這份測驗的成績。'
    }</p>}
    {error && <div>
      <p role="alert" className={styles.error}>{error}</p>
      <button className={styles.textButton} onClick={() => void read()}>重新讀取成績</button>
    </div>}
  </div>;
}

export function TronClassExamList({ client, courseId, revision, onConnectionChanged }: {
  client: TronClassClient;
  courseId: number;
  revision: string;
  onConnectionChanged: (reason?: unknown) => void;
}) {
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
    {exams && exams.length > 0 && <ul className={styles.list} aria-label="測驗清單">
      {exams.map(exam => <li key={exam.id} className={styles.homeworkRow}>
        <div className={styles.itemContent}>
          <h4>{exam.title}</h4>
          <p className={styles.muted}>{[
            exam.startsAt && `開始 ${tronClassTime(exam.startsAt)}`,
            exam.endsAt && `截止 ${tronClassTime(exam.endsAt)}`,
          ].filter(Boolean).join(' · ') || '校方未提供測驗時間'}</p>
        </div>
        <div className={styles.examActions}>
          <ExamScore client={client} courseId={courseId} exam={exam} revision={revision} onConnectionChanged={onConnectionChanged} />
          <SourceLink href={tcBuildExamViewUrl(courseId, exam.id)} label={`到玩課雲開啟測驗：${exam.title}（另開分頁）`}>
            到玩課雲開啟測驗
          </SourceLink>
        </div>
      </li>)}
    </ul>}
  </section>;
}
