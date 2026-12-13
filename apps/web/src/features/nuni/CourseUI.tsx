'use client';

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
} from 'react';
import { createNuniClasses, NuniError, nuniErrorMessage } from '@campus/shared/src/nuni';
import { browserRequest, browserUpload, useNuniSession } from './Session';
import { SummaryList } from '@/components/ui/Summary';
import styles from './NuniApp.module.css';

type BeginCourseRequest = () => () => void;
const CourseAccess = createContext<BeginCourseRequest | null>(null);
export function CourseAccessBoundary({
  children,
  beginRequest,
}: {
  children: ReactNode;
  beginRequest: BeginCourseRequest;
}) {
  return <CourseAccess.Provider value={beginRequest}>{children}</CourseAccess.Provider>;
}

export function useClasses(beginRequest?: BeginCourseRequest) {
  const { session, refresh } = useNuniSession();
  const inheritedRequest = useContext(CourseAccess);
  return createNuniClasses(
    async (path, input, query) => {
      if (!session) return Promise.reject(new NuniError(401, 'SIGN_IN_REQUIRED'));
      const onAccessDenied = (beginRequest ?? inheritedRequest)?.();
      try {
        return await (query
          ? browserRequest(path, session.context, input, undefined, query)
          : browserRequest(path, session.context, input));
      } catch (error) {
        if (error instanceof NuniError && (error.status === 401 || error.code === 'SESSION_CHANGED'))
          void refresh();
        if (error instanceof NuniError && [403, 404].includes(error.status)) onAccessDenied?.();
        throw error;
      }
    },
    session?.platformAccountId,
    async (path, body, contentType) => {
      if (!session) return Promise.reject(new NuniError(401, 'SIGN_IN_REQUIRED'));
      const copy = new ArrayBuffer(body.byteLength);
      new Uint8Array(copy).set(body);
      return browserUpload(path, session.context, new Blob([copy]), contentType);
    },
  );
}

export type MutationFormIntent = 'primary' | 'secondary';

/** Review step shown before the first send (e.g. 確認發布文字測驗). */
export type MutationFormReview = {
  title: string;
  /** Summary rows built from the filled form. */
  rows: (data: FormData) => { label: string; value: string }[];
  /** Extra acknowledgement shown above 「我已核對內容」, e.g. 我了解結束後學生無法新增或更新回答. */
  acknowledgement?: string;
  backLabel?: string;
};

export function MutationForm({
  label,
  secondaryLabel,
  children,
  submit,
  success,
  submitDisabled,
  states,
  review,
  failureTitle,
}: {
  label: string;
  /** Adds a review + 「我已核對內容」 step before the first send. Retries skip it. */
  review?: MutationFormReview;
  /** Heading for a failed or unconfirmed write, e.g. 發布文字測驗未完成. */
  failureTitle?: string;
  /** Optional continuous-review action; only offered when not retrying an uncertain submit. */
  secondaryLabel?: string;
  children: ReactNode;
  submit: (data: FormData, key: string, intent: MutationFormIntent) => Promise<void>;
  success?: string;
  submitDisabled?: boolean;
  /**
   * Named write states (R065/R066, R617/R618): a receipt title shown only after the
   * server answered, and a not-done title that says the draft was kept.
   */
  states?: { done: string; failed: string };
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [reviewing, setReviewing] = useState<FormData | null>(null);
  const [checked, setChecked] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const attempt = useRef<{ data: FormData; key: string; intent: MutationFormIntent } | null>(null);
  const running = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running.current || submitDisabled) return;
    const form = event.currentTarget;
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const intent: MutationFormIntent =
      attempt.current?.intent ??
      (submitter?.value === 'secondary' ? 'secondary' : 'primary');
    if (review && !attempt.current) {
      setError('');
      setDone(false);
      setChecked(false);
      setReviewing(new FormData(form));
      return;
    }
    if (!attempt.current)
      attempt.current = { data: new FormData(form), key: crypto.randomUUID(), intent };
    await run(form);
  }
  async function confirmReview() {
    const form = formRef.current;
    if (!form || !reviewing || !checked || running.current) return;
    attempt.current = { data: reviewing, key: crypto.randomUUID(), intent: 'primary' };
    await run(form);
    if (mounted.current) setReviewing(null);
  }
  async function run(form: HTMLFormElement) {
    if (!attempt.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    setDone(false);
    try {
      await submit(attempt.current.data, attempt.current.key, attempt.current.intent);
      if (!mounted.current) return;
      attempt.current = null;
      setUncertain(false);
      setDone(true);
      form.reset();
    } catch (failure) {
      if (!mounted.current) return;
      const unknown =
        !(failure instanceof NuniError) ||
        failure.status >= 500 ||
        failure.code === 'SESSION_CHANGED';
      setUncertain(unknown);
      if (!unknown) attempt.current = null;
      setError(nuniErrorMessage(failure));
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  const inReview = !!reviewing && !error;
  return (
    <form className={styles.form} onSubmit={onSubmit} ref={formRef}>
      <fieldset disabled={busy || uncertain} hidden={inReview}>
        {children}
      </fieldset>
      {error && states && (
        <div className={styles.writeState} data-state={uncertain ? 'unknown' : 'failed'}>
          <h4>{uncertain ? '確認送出結果' : states.failed}</h4>
          <SummaryList
            items={[
              {
                label: '處理狀態',
                value: uncertain ? '結果尚未確認' : '資料未確認儲存，已保留本次填寫內容。',
                tone: uncertain ? 'warning' : 'danger',
              },
            ]}
          />
        </div>
      )}
      {inReview && review && reviewing && (
        <section className={styles.review} aria-label={review.title}>
          <h4>{review.title}</h4>
          <dl>
            {review.rows(reviewing).map((row) => (
              <div key={row.label}>
                <dt>{row.label}</dt>
                <dd>{row.value || '—'}</dd>
              </div>
            ))}
          </dl>
          {review.acknowledgement && (
            <p className={styles.muted}>{review.acknowledgement}</p>
          )}
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={checked}
              disabled={busy}
              onChange={(event) => setChecked(event.target.checked)}
            />
            <span>我已核對內容</span>
          </label>
          <div className={styles.actions}>
            <button
              className={styles.button}
              type="button"
              disabled={busy || !checked || submitDisabled}
              onClick={() => void confirmReview()}
            >
              {busy ? '處理中…' : label}
            </button>
            <button
              className={`${styles.button} ${styles.secondary}`}
              type="button"
              disabled={busy}
              onClick={() => setReviewing(null)}
            >
              {review.backLabel ?? '返回修改'}
            </button>
          </div>
        </section>
      )}
      {error && (
        <div role="alert">
          {failureTitle && <h4>{failureTitle}</h4>}
          <p>
            {error}
            {uncertain && ' 重試會確認同一筆送出結果，不會另建一筆。'}
          </p>
          {uncertain && !states && <p>資料未確認儲存，已保留本次填寫內容。</p>}
        </div>
      )}
      {done && states && (
        <div role="status" className={styles.writeState} data-state="done">
          <h4>{states.done}</h4>
          <SummaryList items={[{ label: '處理狀態', value: states.done }]} />
        </div>
      )}
      {done && success && (
        <p role="status" className={styles.receipt}>
          {success}
        </p>
      )}
      <div className={styles.actions} hidden={inReview}>
        <button className={styles.button} disabled={busy || submitDisabled} type="submit" value="primary">
          {busy ? '處理中…' : uncertain ? '確認送出結果' : review ? '確認內容' : label}
        </button>
        {secondaryLabel && !uncertain ? (
          <button
            className={`${styles.button} ${styles.secondary}`}
            disabled={busy || submitDisabled}
            type="submit"
            value="secondary"
          >
            {busy ? '處理中…' : secondaryLabel}
          </button>
        ) : null}
      </div>
    </form>
  );
}
