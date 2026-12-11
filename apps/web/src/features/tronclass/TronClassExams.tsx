'use client';

import {
  compareTronClassExams,
  tronClassExamKindLabel,
  tronClassExamResultLabel,
  tronClassExamWindowLabel,
} from '@campus/shared/src/tronClassCourseExams';
import { isTronClassActorRevoked } from '@campus/shared/src/tronClassIntegration';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
export function TronClassExams({ client, revision, courseId, courseRole, coursePeriod, query, onConnectionChanged }: {
  client: TronClassClient;
  revision: string;
  courseId: number;
  coursePeriod?: 'ended';
  /** Display only: the server decides whether personal results are returned. */
  courseRole?: TronClassCourseRole;
  query: string;
  onConnectionChanged: (reason?: unknown) => void;
}) {
  const scope = useMemo(() => ({ client, courseId, revision, courseRole, coursePeriod }), [client, courseId, revision, courseRole, coursePeriod]);
  const [read, setRead] = useState<{
    scope: typeof scope;
    value: TronClassCourseExams | null;
    loading: boolean;
    error: string;
  } | null>(null);
  const activeRead = read?.scope === scope ? read : null;
  const value = activeRead?.value ?? null;
  const loading = activeRead?.loading ?? true;
  const error = activeRead?.error ?? '';
  // Cached rows remain readable, but their school links are not current until a successful read.
  const schoolLinksDisabled = loading || Boolean(error);
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const changed = useRef(onConnectionChanged);
  useLayoutEffect(() => { changed.current = onConnectionChanged; }, [onConnectionChanged]);

  const load = useCallback(async () => {
    const request = ++generation.current;
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setRead(previous => ({
      scope, value: previous?.scope === scope ? previous.value : null, loading: true, error: '',
    }));
    try {
      const result = await scope.client.exams(scope.courseId, current.signal, scope.revision, scope.coursePeriod);
      if (request !== generation.current || current.signal.aborted) return;
      // A successful transport response must still match the requested course and
      // binding. Do not render or retain private rows from a mismatched response.
      if (result.revision !== scope.revision) {
        throw new TronClassRequestError('TRONCLASS_BINDING_CHANGED', 'TronClass 連線已變更，請重新讀取後再操作。', 409, scope.revision);
      }
      if (result.courseId !== scope.courseId || result.exams.some(item => item.courseId !== scope.courseId)) {
        setRead({ scope, value: null, loading: false, error: '測驗資料與目前課程或連線不一致，請重新讀取。' });
        return;
      }
      setRead({ scope, value: result, loading: false, error: '' });
    } catch (reason) {
      if (request !== generation.current || current.signal.aborted) return;
      if (reason instanceof TronClassRequestError &&
        (reason.code === 'TRONCLASS_EXAM_SCOPE_MISMATCH' || reason.code === 'INVALID_RESPONSE')) {
        // An unvalidated response cannot establish that cached private rows still belong to this scope.
        setRead({ scope, value: null, loading: false, error: tronClassErrorMessage(reason) });
      } else if (reason instanceof TronClassRequestError &&
        (isTronClassActorRevoked(reason.code) || reason.code === 'TRONCLASS_BINDING_CHANGED' ||
          reason.code === 'TRONCLASS_COURSE_NOT_FOUND')) {
        // Retire private rows and re-read the workspace status; never replay credentials.
        setRead({ scope, value: null, loading: false, error: '' });
        changed.current(reason);
      } else if (reason instanceof TronClassRequestError && (reason.status === 401 || reason.status === 403)) {
        // An unclassified access denial cannot confirm that previous private rows
        // remain readable. Clear only this tab; do not assume the binding is revoked.
        setRead({ scope, value: null, loading: false, error: tronClassErrorMessage(reason) });
      } else {
        setRead(previous => ({
          scope, value: previous?.scope === scope ? previous.value : null,
          loading: false, error: tronClassErrorMessage(reason),
        }));
      }
    }
  }, [scope]);

  // Invalidate the old read at commit time, before a late response can notify
  // the new account's callback. Rendering also rejects values from other scopes.
  useLayoutEffect(() => () => {
    ++generation.current;
    controller.current?.abort();
  }, [scope]);

  useEffect(() => {
    // Opening the tab starts this course's exam read.
    void load();
  }, [load]);

  // An older directory without a role keeps the answer link; a confirmed non-student only views.
  const canShowPersonalResults = !courseRole || courseRole === 'student';
  const canAnswer = !coursePeriod && canShowPersonalResults;
  const needle = query.trim().toLocaleLowerCase();
  const exams = (value?.exams ?? [])
    .filter((item) => item.title.toLocaleLowerCase().includes(needle))
    .sort(compareTronClassExams);

  return (
    <div className={styles.exams}>
      <div className={styles.examsHeader}>
        <button className={styles.textButton} disabled={loading} onClick={() => void load()}>重新讀取測驗</button>
      </div>
      {courseRole && courseRole !== 'student' && <p className={styles.notice} role="status">
        玩課雲沒有確認你是這門課的學生，所以只列出測驗時間，不顯示作答紀錄與成績。
      </p>}
      {loading && <p role="status" className={styles.muted}>正在讀取這門課的測驗…</p>}
      {error && <p className={styles.error} role="alert">{error}</p>}
      {error && value && <p className={styles.notice} role="status">
        這次讀取未完成，以下保留 {tronClassTime(value.fetchedAt)} 取得的資料。重新讀取成功後才能開啟校方測驗。
      </p>}
      {value && <>
        <div aria-live="polite" className={styles.resultCount}>
          {exams.length} 筆{needle ? '符合搜尋條件' : ''} · 讀取於 {tronClassTime(value.fetchedAt)}
        </div>
        {canShowPersonalResults && value.partial && <p className={styles.notice} role="status">部分成績這次沒有讀到，請重新讀取或到 TronClass 查看。</p>}
        {exams.length === 0 && !loading && <p className={styles.empty}>
          {needle ? '沒有符合搜尋條件的測驗。' : '這門課目前沒有測驗。'}
        </p>}
        <ul className={styles.list} aria-label="測驗清單">
          {exams.map((item) => {
            const answerOnSchool = canAnswer && item.window === 'open' && item.attempted !== true;
            return (
              <li className={styles.homeworkRow} key={item.id}>
                <div className={styles.itemContent}>
                  <p className={styles.eyebrow}>{tronClassExamKindLabel(item)}</p>
                  <h3>{item.title}</h3>
                  <p className={styles.muted}>{period(item)}</p>
                  {canShowPersonalResults && <p className={styles.muted}>{tronClassExamResultLabel(item)}</p>}
                  {canShowPersonalResults && item.attempted === true && item.receipts !== undefined && (
                    item.receipts?.length ? <details className={styles.examReceipts}>
                      <summary>校方交卷紀錄（{item.receipts.length} 筆）</summary>
                      <ul>{item.receipts.map(receipt => <li key={receipt.id}>
                        <time dateTime={receipt.submittedAt}>{tronClassTime(receipt.submittedAt)}</time>
                        <span>{receipt.method === 'time-limit' ? '時間到自動交卷' : '校方已確認交卷'}</span>
                        <span>編號 {receipt.id}</span>
                      </li>)}</ul>
                    </details> : <p className={styles.muted}>{item.receipts === null ? '交卷回條尚未核對' : '尚無已確認交卷回條'}</p>
                  )}
                </div>
                <div className={styles.rowActions}>
                  <span className={item.window === 'open' ? styles.submitted : styles.state}>{tronClassExamWindowLabel(item)}</span>
                  {schoolLinksDisabled ? (
                    <span className={styles.muted}>待重新讀取</span>
                  ) : (
                    <SourceLink
                      href={item.href}
                      label={
                        answerOnSchool
                          ? '到 TronClass 作答，nuni 不會代為開始或送出測驗'
                          : undefined
                      }
                    >
                      {answerOnSchool ? '到 TronClass 作答' : '在 TronClass 查看'}
                    </SourceLink>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </>}
    </div>
  );
}
