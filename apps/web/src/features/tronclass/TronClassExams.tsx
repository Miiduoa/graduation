'use client';

import {
  compareTronClassExams,
  tronClassExamKindLabel,
  tronClassExamResultLabel,
  tronClassExamWindowLabel,
} from '@campus/shared/src/tronClassCourseExams';
import { isTronClassActorRevoked } from '@campus/shared/src/tronClassIntegration';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  tronClassErrorMessage,
  TronClassRequestError,
  type TronClassClient,
} from '@/lib/tronClassIntegrationClient';
import type { TronClassCourseRole } from '@campus/shared/src/tronClassCourseRole';
import type { TronClassCourseExams, TronClassExamItem } from '@/lib/tronClassIntegrationTypes';
import { SourceLink, tronClassTime } from './TronClassSource';
import styles from './tronclass.module.css';

function period(item: TronClassExamItem): string {
  if (item.opensAt && item.closesAt) return `${tronClassTime(item.opensAt)} 至 ${tronClassTime(item.closesAt)}`;
  if (item.closesAt) return `${tronClassTime(item.closesAt)} 截止`;
  if (item.opensAt) return `${tronClassTime(item.opensAt)} 開始`;
  return '未提供作答時間';
}

/**
 * Read-only: exam windows, the student's own attempt state and published score.
 * Answering always happens on TronClass; nuni never starts or submits an attempt.
 */
export function TronClassExams({ client, revision, courseId, courseRole, query, onConnectionChanged }: {
  client: TronClassClient;
  revision: string;
  courseId: number;
  /** Display only: the server decides whether personal results are returned. */
  courseRole?: TronClassCourseRole;
  query: string;
  onConnectionChanged: (reason?: unknown) => void;
}) {
  const [value, setValue] = useState<TronClassCourseExams | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const changed = useRef(onConnectionChanged);
  useEffect(() => { changed.current = onConnectionChanged; }, [onConnectionChanged]);

  const load = useCallback(async () => {
    const request = ++generation.current;
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setLoading(true);
    setError('');
    try {
      const result = await client.exams(courseId, current.signal, revision);
      if (request !== generation.current) return;
      setValue(result);
    } catch (reason) {
      if (request !== generation.current || current.signal.aborted) return;
      if (reason instanceof TronClassRequestError &&
        (isTronClassActorRevoked(reason.code) || reason.code === 'TRONCLASS_BINDING_CHANGED')) {
        // The page's verified binding is gone; never keep its private rows on screen.
        setValue(null);
        changed.current(reason);
      } else if (reason instanceof TronClassRequestError && reason.code === 'TRONCLASS_COURSE_NOT_FOUND') {
        // A verified course removal invalidates private exam rows and the parent
        // coursework view. Re-read status/directory, never replay credentials.
        setValue(null);
        changed.current(reason);
      } else setError(tronClassErrorMessage(reason));
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, [client, courseId, revision]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- opening the tab starts this course's exam read
    void load();
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps -- a request counter, not a rendered node
      ++generation.current;
      controller.current?.abort();
    };
  }, [load]);

  // An older directory without a role keeps the answer link; a confirmed non-student only views.
  const canAnswer = !courseRole || courseRole === 'student';
  const needle = query.trim().toLocaleLowerCase();
  const exams = (value?.exams ?? [])
    .filter((item) => item.title.toLocaleLowerCase().includes(needle))
    .sort(compareTronClassExams);

  return (
    <div className={styles.exams}>
      <div className={styles.examsHeader}>
        <p className={styles.sortHint}>
          這裡整理測驗時間、你的作答紀錄與已公布成績。作答請在 TronClass 進行，nuni 不會代為開始或送出測驗。
        </p>
        <button className={styles.textButton} disabled={loading} onClick={() => void load()}>重新讀取測驗</button>
      </div>
      {courseRole && courseRole !== 'student' && <p className={styles.notice} role="status">
        玩課雲沒有確認你是這門課的學生，所以只列出測驗時間，不顯示作答紀錄與成績。
      </p>}
      {loading && <p role="status" className={styles.muted}>正在讀取這門課的測驗…</p>}
      {error && <p className={styles.error} role="alert">{error}</p>}
      {error && value && <p className={styles.notice} role="status">
        這次讀取未完成，以下保留 {tronClassTime(value.fetchedAt)} 取得的資料。
      </p>}
      {value && <>
        <div aria-live="polite" className={styles.resultCount}>
          {exams.length} 筆{needle ? '符合搜尋條件' : ''} · 讀取於 {tronClassTime(value.fetchedAt)}
        </div>
        {value.partial && <p className={styles.notice} role="status">部分成績這次沒有讀到，請重新讀取或到 TronClass 查看。</p>}
        {exams.length === 0 && !loading && <p className={styles.empty}>
          {needle ? '沒有符合搜尋條件的測驗。' : '這門課目前沒有測驗。'}
        </p>}
        <ul className={styles.list} aria-label="測驗清單">
          {exams.map((item) => (
            <li className={styles.homeworkRow} key={item.id}>
              <div className={styles.itemContent}>
                <p className={styles.eyebrow}>{tronClassExamKindLabel(item)}</p>
                <h3>{item.title}</h3>
                <p className={styles.muted}>{period(item)}</p>
                <p className={styles.muted}>{tronClassExamResultLabel(item)}</p>
              </div>
              <div className={styles.rowActions}>
                <span className={item.window === 'open' ? styles.submitted : styles.state}>{tronClassExamWindowLabel(item)}</span>
                <SourceLink href={item.href}>
                  {canAnswer && item.window === 'open' && item.attempted !== true ? '到 TronClass 作答' : '在 TronClass 查看'}
                </SourceLink>
              </div>
            </li>
          ))}
        </ul>
      </>}
    </div>
  );
}
