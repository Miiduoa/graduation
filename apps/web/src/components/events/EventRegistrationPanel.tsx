'use client';

import Link from 'next/link';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { CampusIcon } from '@/components/CampusIcon';
import { SignInPrompt } from '@/components/TronClassSignedIn';
import { EventRegistrationDialog } from './EventRegistrationDialog';
import {
  campusEventIntentsStorageKey,
  finalizeCampusEventIntent,
  prepareCampusEventIntent,
  readPendingCampusEventIntent,
  submitCampusEventIntent,
  type CampusEventRegistrationIntent,
} from '@/lib/campusEventIntents';
import {
  campusEventRegistrationCallableSupported,
  loadEventRegistrationStates,
  type EventRegistrationState,
} from '@/lib/campusEventRegistration';
import type { CampusEvent } from '@/lib/campusEvents';
import { useSignInOptions } from '@/lib/signInOptions';
import {
  buildCampusEventLoginHref,
  campusEventAvailabilityCopy,
  campusEventRegistrationCountLabel,
  campusEventSourceLabel,
  formatCampusEventDateTime,
  userFacingCampusEventError,
} from './eventPresentation';
import {
  schoolEventMembershipCurrent,
  useSchoolEventMembership,
  type SchoolEventMembership,
} from './useSchoolEventMembership';
import { EventRegistrationTicket } from './EventRegistrationTicket';
import styles from './events.module.css';

type RegistrationView =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; state: EventRegistrationState }
  | { status: 'error'; message: string }
  | { status: 'informational' };

type MutationView =
  | { status: 'reading' }
  | { status: 'idle' }
  | { status: 'pending'; intent: CampusEventRegistrationIntent }
  | { status: 'submitting'; intent: CampusEventRegistrationIntent }
  | { status: 'unknown'; intent: CampusEventRegistrationIntent; message: string }
  | { status: 'blocked'; message: string }
  | { status: 'read-error'; message: string }
  | { status: 'done'; message: string; state: EventRegistrationState };

/** Login school form currently supports Providence (`pu`) only when studentId is enabled. */
const PROVIDENCE_SCHOOL_ID = 'pu';

function GuestRegistrationNotice({
  returnPath,
  selectedSchoolId,
}: {
  returnPath: string;
  selectedSchoolId: string;
}) {
  const options = useSignInOptions();
  // 靜宜的 TronClass 登入就是學校帳號；學號登入沒開時仍可報名。
  const school = useSignInOptions(selectedSchoolId, true, 'school');
  const campus = school.campusAccountLogin;
  const loginHref = buildCampusEventLoginHref(returnPath);

  if (options.loading || school.loading) {
    return (
      <p className={styles.notice} role="status">
        正在確認學校登入方式…
      </p>
    );
  }
  if (options.error) {
    return (
      <section className={styles.panel} role="alert">
        <h3>暫時無法確認學校登入方式</h3>
        <p>暫時無法取得登入方式，請稍後再試。</p>
        <button type="button" className="btn" onClick={options.retry}>
          重新確認
        </button>
        <Link className="btn" href={loginHref}>
          查看學校登入說明
        </Link>
      </section>
    );
  }

  if (!options.studentId && !campus) {
    if (!options.google) {
      return (
        <section className={styles.panel} role="status">
          <h3>學校登入尚未開放</h3>
          <p>
            報名需要有效的 TronClass 帳號。目前無法連線 TronClass，你仍可查看活動資訊。
          </p>
          <Link className="btn" href={loginHref}>
            查看學校登入說明
          </Link>
        </section>
      );
    }
    return (
      <section className={styles.panel} role="status">
        <h3>報名需要 TronClass 帳號</h3>
        <p>
          目前只開放 Google 平台登入，學校登入尚未開放，因此暫時無法報名。你仍可查看活動資訊。
        </p>
        <Link className="btn" href={loginHref}>
          查看學校登入說明
        </Link>
      </section>
    );
  }

  if (selectedSchoolId !== PROVIDENCE_SCHOOL_ID) {
    return (
      <section className={styles.panel} role="status">
        <h3>這所學校尚未開放登入</h3>
        <p>
          目前的學校登入只支援靜宜大學。你仍可瀏覽活動，報名需使用該校的有效 TronClass 帳號。
        </p>
        <Link className="btn" href={loginHref}>
          查看學校登入說明
        </Link>
      </section>
    );
  }

  return (
    <section className={styles.panel}>
      <h3>報名需要 TronClass 帳號</h3>
      <p>瀏覽活動不需登入。若要報名，請先連線與目前瀏覽學校相符的 TronClass 帳號。</p>
      <Link className="btn primary" href={loginHref}>
        連線 TronClass 後回到此活動
      </Link>
    </section>
  );
}

function MembershipNotice({
  membership,
  returnPath,
  selectedSchoolId,
}: {
  membership: SchoolEventMembership;
  returnPath: string;
  selectedSchoolId: string;
}) {
  if (membership.status === 'auth-loading' || membership.status === 'membership-loading') {
    return (
      <p className={styles.notice} role="status">
        正在確認 TronClass 帳號資格…
      </p>
    );
  }
  if (membership.status === 'guest') {
    return (
      <SignInPrompt headingLevel={3}>
        <GuestRegistrationNotice returnPath={returnPath} selectedSchoolId={selectedSchoolId} />
      </SignInPrompt>
    );
  }
  if (membership.status === 'stale') {
    return (
      <section className={styles.panel} role="status">
        <h3>學校資格尚未確認</h3>
        <p>暫時無法確認報名資格。請稍後再試，或重新連線 TronClass。</p>
        <Link className="btn" href={buildCampusEventLoginHref(returnPath)}>
          重新連線 TronClass
        </Link>
      </section>
    );
  }
  if (membership.status === 'permission') {
    return (
      <section className={styles.panel} role="status">
        <h3>目前帳號無法報名這所學校的活動</h3>
        <p>目前帳號無法確認此報名。請確認你的學校資格，或重新連線 TronClass。</p>
        <Link className="btn" href={buildCampusEventLoginHref(returnPath)}>
          重新連線 TronClass
        </Link>
      </section>
    );
  }
  if (membership.status === 'mismatch') {
    return (
      <section className={styles.panel} role="status">
        <h3>瀏覽學校與帳號學校不一致</h3>
        <p>
          請切換到帳號所屬的學校後再報名。
        </p>
      </section>
    );
  }
  return (
    <section className={styles.panel} role="alert">
      <h3>暫時無法確認學校資格</h3>
      <p>請重新載入頁面，或稍後再試。</p>
    </section>
  );
}

function InformationalRegistrationPanel({ event }: { event: CampusEvent }) {
  const titleId = useId();
  if (event.source === 'school-events' && event.registrationUrl) {
    return (
      <section className={styles.panel} aria-labelledby={titleId}>
        <h3 id={titleId}>官方活動報名</h3>
        <p>報名與結果查詢請至學校網站完成。</p>
        <a className="btn primary" href={event.registrationUrl} target="_blank" rel="noopener noreferrer">
          前往官方活動報名<span className={styles.srOnly}>（另開新視窗）</span>
        </a>
      </section>
    );
  }
  return (
    <section className={styles.panel} aria-labelledby={titleId}>
      <h3 id={titleId}>{event.registrationDeadline ? '尚無可開啟的報名入口' : '僅供瀏覽'}</h3>
      <p>
        這筆「{campusEventSourceLabel(event.source)}
        」目前只提供活動資訊。報名方式請查看主辦單位公告。
      </p>
    </section>
  );
}

function AuthorizedRegistrationPanel({
  event,
  uid,
  schoolId,
  isAuthorized,
  authorizationEpoch,
}: {
  event: CampusEvent;
  uid: string;
  schoolId: string;
  isAuthorized: () => boolean;
  authorizationEpoch: number;
}) {
  const [view, setView] = useState<RegistrationView>({ status: 'loading' });
  const [mutation, setMutation] = useState<MutationView>({ status: 'reading' });
  const [review, setReview] = useState<{
    action: 'register' | 'cancel';
    event: CampusEvent;
    state: EventRegistrationState;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const mounted = useRef(false);
  const mutationPhase = useRef<'idle' | 'submitting'>('idle');
  const preparing = useRef(false);
  const titleId = useId();
  const homeEpoch = useRef(authorizationEpoch);
  const ledgerKey = campusEventIntentsStorageKey({ uid, schoolId });

  const scopeAlive = useCallback(() => {
    return mounted.current && homeEpoch.current === authorizationEpoch;
  }, [authorizationEpoch]);

  const current = useCallback(() => {
    return scopeAlive() && isAuthorized();
  }, [scopeAlive, isAuthorized]);

  const loadState = useCallback(() => {
    const scope = { uid, schoolId };
    const request = ++generation.current;
    return loadEventRegistrationStates(scope, [event.id], current).then(
      ([state]) => {
        if (!current() || request !== generation.current) return;
        // Ordinary status reads never clear a pending mutation receipt.
        setView({ status: 'ready', state });
      },
      (error) => {
        if (!current() || request !== generation.current) return;
        setView({
          status: 'error',
          message: userFacingCampusEventError(error, '暫時無法確認報名狀態，請稍後重試。'),
        });
      },
    );
  }, [uid, schoolId, event.id, current]);

  function refreshRegistration() {
    setView({ status: 'loading' });
    setReview(null);
    setMutation((value) => value.status === 'done' ? { status: 'idle' } : value);
    void loadState();
  }

  const restorePending = useCallback(
    async (options?: { force?: boolean }) => {
      const scope = { uid, schoolId };
      const request = generation.current;
      try {
        const pending = await readPendingCampusEventIntent(scope, event.id, () => current());
        if (!scopeAlive() || request !== generation.current) return;
        setMutation((currentMutation) => {
          // Storage refresh must not replace an in-flight submit with an older snapshot.
          if (!options?.force && mutationPhase.current === 'submitting') {
            return currentMutation;
          }
          if (
            !options?.force &&
            currentMutation.status === 'submitting' &&
            pending &&
            pending.requestId === currentMutation.intent.requestId
          ) {
            return currentMutation;
          }
          if (pending) {
            if (
              currentMutation.status === 'submitting' &&
              pending.requestId !== currentMutation.intent.requestId
            ) {
              // Newer/replaced ledger entry wins; drop obsolete in-flight UI.
              mutationPhase.current = 'idle';
              return { status: 'pending', intent: pending };
            }
            return { status: 'pending', intent: pending };
          }
          if (currentMutation.status === 'done' || currentMutation.status === 'blocked') {
            return currentMutation;
          }
          if (currentMutation.status === 'submitting') {
            return currentMutation;
          }
          return { status: 'idle' };
        });
      } catch (error) {
        if (!mounted.current || request !== generation.current) return;
        if (mutationPhase.current === 'submitting' && !options?.force) return;
        setMutation({
          status: 'read-error',
          message: userFacingCampusEventError(
            error,
            '這份待確認的報名暫時讀不到，原始資料仍保留。請勿清除瀏覽器資料。',
          ),
        });
      }
    },
    [uid, schoolId, event.id, current, scopeAlive],
  );

  useEffect(() => {
    mounted.current = true;
    homeEpoch.current = authorizationEpoch;
    return () => {
      mounted.current = false;
      generation.current += 1;
      mutationPhase.current = 'idle';
    };
  }, [authorizationEpoch]);

  useEffect(() => {
    mutationPhase.current = 'idle';
    void loadState();
    void restorePending({ force: true });
  }, [uid, schoolId, event.id, event.source, authorizationEpoch, loadState, restorePending]);

  useEffect(() => {
    const onStorage = (storageEvent: StorageEvent) => {
      if (storageEvent.key !== ledgerKey && storageEvent.key !== null) return;
      if (!preparing.current && mutationPhase.current === 'idle') {
        setReview(null);
        setView({ status: 'loading' });
        setMutation({ status: 'reading' });
        void loadState();
      }
      void restorePending();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [ledgerKey, loadState, restorePending]);

  async function refreshAfterStaleFinalize(scope: { uid: string; schoolId: string }) {
    const pending = await readPendingCampusEventIntent(scope, event.id, () => current());
    if (!mounted.current || !current()) return;
    if (pending) {
      setMutation({ status: 'pending', intent: pending });
    } else {
      setMutation({ status: 'idle' });
    }
    try {
      const [state] = await loadEventRegistrationStates(scope, [event.id], () => current());
      if (!mounted.current || !current()) return;
      setView({ status: 'ready', state });
    } catch {
      if (!mounted.current || !current()) return;
      // Keep neutral pending/idle; avoid applying the obsolete mutation reply.
    }
  }

  async function runMutation(intent: CampusEventRegistrationIntent) {
    if (busy || !current()) return;
    const scope = { uid, schoolId };
    const request = generation.current;
    setBusy(true);
    mutationPhase.current = 'submitting';
    setMutation({ status: 'submitting', intent });
    try {
      if (!current()) throw new Error('Event registration session changed');
      const result = await submitCampusEventIntent(scope, intent, () => current());
      if (!mounted.current || request !== generation.current) return;
      if (!current()) throw new Error('Event registration session changed');
      let finalized = false;
      try {
        finalized = await finalizeCampusEventIntent(scope, intent, result, () => current());
      } catch (cleanupError) {
        if (!mounted.current || request !== generation.current) return;
        mutationPhase.current = 'idle';
        setView({ status: 'ready', state: result.state });
        setMutation({
          status: 'unknown',
          intent,
          message: userFacingCampusEventError(
            cleanupError,
            '報名已確認，但此裝置的紀錄尚未更新，請重試',
          ),
        });
        return;
      }
      if (!mounted.current || request !== generation.current) return;
      if (!finalized) {
        mutationPhase.current = 'idle';
        // Matching pending already gone/replaced — never apply the old reply as current UI.
        await refreshAfterStaleFinalize(scope);
        return;
      }
      mutationPhase.current = 'idle';
      setView({ status: 'ready', state: result.state });
      setMutation({
        status: 'done',
        state: result.state,
        message:
          result.state.status === 'registered'
            ? intent.action === 'register' ? '報名已確認。' : '目前仍為已報名。'
            : result.state.status === 'cancelled'
              ? intent.action === 'cancel' ? '取消報名已確認。' : '這次待確認的報名已對應到目前狀態：已取消報名。'
              : '目前沒有報名紀錄。',
      });
    } catch (error) {
      if (!mounted.current || request !== generation.current) return;
      mutationPhase.current = 'idle';
      setMutation({
        status: 'unknown',
        intent,
        message: userFacingCampusEventError(
          error,
          '還不能確認這次操作結果。請用「繼續確認」重送同一筆待確認的報名，不要另開新的報名。',
        ),
      });
    } finally {
      if (mounted.current && request === generation.current) setBusy(false);
    }
  }

  async function recoverExistingPending() {
    const scope = { uid, schoolId };
    try {
      const pending = await readPendingCampusEventIntent(scope, event.id, () => current());
      if (!mounted.current || !current()) return false;
      if (pending) {
        setMutation({ status: 'pending', intent: pending });
        return true;
      }
    } catch {
      // Fall through to blocked messaging.
    }
    return false;
  }

  async function confirmAction() {
    if (!review || !activeReview || preparing.current || !current()) return;
    const { action } = review;
    preparing.current = true;
    setReview(null);
    const scope = { uid, schoolId };
    const request = generation.current;
    setBusy(true);
    try {
      const intent = await prepareCampusEventIntent(
        scope,
        { eventId: event.id, action },
        () => current(),
      );
      if (!mounted.current || request !== generation.current || !current()) {
        if (mounted.current && request === generation.current) setBusy(false);
        return;
      }
      setMutation({ status: 'pending', intent });
      await runMutation(intent);
    } catch (error) {
      if (!mounted.current || request !== generation.current) return;
      if (await recoverExistingPending()) {
        setBusy(false);
        return;
      }
      setMutation({
        status: 'blocked',
        message: userFacingCampusEventError(
          error,
          '這次操作尚未送出，請重試。',
        ),
      });
      setBusy(false);
    } finally {
      preparing.current = false;
    }
  }

  const state = view.status === 'ready' ? view.state : null;
  const pendingIntent =
    mutation.status === 'pending' ||
    mutation.status === 'submitting' ||
    mutation.status === 'unknown'
      ? mutation.intent
      : null;
  const ledgerReady = mutation.status !== 'reading' && mutation.status !== 'read-error';
  // Auth loss unmounts this keyed panel; avoid ref-backed current() during render.
  const canRegister = ledgerReady && !pendingIntent && !busy && state?.canRegister === true;
  const canCancel = ledgerReady && !pendingIntent && !busy && state?.canCancel === true;
  const activeReview = review && review.event === event && review.state === state &&
    (review.action === 'register' ? canRegister : canCancel);
  const showTicket =
    view.status === 'ready' &&
    view.state.status === 'registered' &&
    ledgerReady &&
    !pendingIntent &&
    !busy;

  const showCancellation = state?.status === 'cancelled' && ledgerReady && !pendingIntent && !busy;
  return (
    <section className={styles.panel} aria-labelledby={titleId}>
      <h3 id={titleId}>{showTicket ? '活動報名票根' : showCancellation ? '活動報名已取消' : '報名狀態'}</h3>
      {view.status === 'loading' && !state ? (
        <p className={styles.notice} role="status">
          正在向伺服器確認報名狀態…
        </p>
      ) : null}
      {view.status === 'error' ? (
        <div role="alert">
          <p>{view.message}</p>
          <button type="button" className="btn" onClick={refreshRegistration} disabled={busy}>
            重新確認報名狀態
          </button>
        </div>
      ) : null}
      {showTicket && <EventRegistrationTicket event={event} />}
      {showCancellation && (
        <>
          <dl className={styles.facts}>
            <div><dt>活動</dt><dd>{event.title}</dd></div>
            <div><dt>報名狀態</dt><dd>已取消</dd></div>
          </dl>
          <a className="btn" href="#event-information">重新查看活動</a>
        </>
      )}
      {state ? (
        <div className={styles.registrationMeta}>
          {!showTicket && !showCancellation && !pendingIntent && ledgerReady && !busy && (
            <div className={styles.statusRow}>
              <CampusIcon name="calendar" size={24} />
              <strong>{campusEventAvailabilityCopy(state)}</strong>
            </div>
          )}
          {campusEventRegistrationCountLabel(state) ? (
            <p>{campusEventRegistrationCountLabel(state)}</p>
          ) : (
            <p className={styles.notice}>本系統報名人數尚無法確認。</p>
          )}
          {state.availability === 'unavailable' && !pendingIntent ? (
            showTicket || showCancellation ? <p className={styles.notice}>目前未開放線上報名。</p> : null
          ) : null}
          {state.opensAt ? <p>報名開始：{formatCampusEventDateTime(state.opensAt)}</p> : null}
          {state.closesAt && state.closesAt !== event.registrationDeadline
            ? <p>報名截止：{formatCampusEventDateTime(state.closesAt)}</p> : null}
          {state.cancellationClosesAt ? (
            <p>{showTicket && !state.canCancel ? '目前無法取消，取消截止' : '取消截止'}：{formatCampusEventDateTime(state.cancellationClosesAt)}</p>
          ) : null}
        </div>
      ) : null}

      {mutation.status === 'done' ? (
        <p className={styles.notice} role="status">
          {mutation.message}
        </p>
      ) : null}

      {mutation.status === 'blocked' ? (
        <p className={styles.notice} role="alert">
          {mutation.message}
        </p>
      ) : null}

      {mutation.status === 'reading' ? (
        <p className={styles.notice} role="status">
          正在讀取待確認的報名紀錄…
        </p>
      ) : null}

      {mutation.status === 'read-error' ? (
        <div role="alert">
          <h4>無法讀取報名結果</h4>
          <p>{mutation.message}</p>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => {
              setMutation({ status: 'reading' });
              void restorePending({ force: true });
            }}
          >
            重新讀取報名紀錄
          </button>
        </div>
      ) : null}

      {pendingIntent ? (
        <section className={styles.recovery} role="status">
          <h4>
            {pendingIntent.action === 'register' ? '報名結果待確認' : '取消結果待確認'}
          </h4>
          <p>
            {mutation.status === 'submitting'
              ? '正在確認這次操作，請勿重複送出。'
              : mutation.status === 'unknown'
                ? mutation.message
                : '已找到原操作，請接續確認。'}
          </p>
          <dl className={styles.facts}>
            <div><dt>活動</dt><dd>{event.title}</dd></div>
            <div><dt>原操作</dt><dd>{pendingIntent.action === 'register' ? '報名' : '取消報名'}</dd></div>
            <div><dt>建立時間</dt><dd>{formatCampusEventDateTime(pendingIntent.createdAt)}</dd></div>
          </dl>
          <button
            type="button"
            className="btn primary"
            disabled={busy || mutation.status === 'submitting'}
            onClick={() => void runMutation(pendingIntent)}
          >
            {pendingIntent.action === 'register' ? '繼續確認這次報名' : '繼續確認這次取消'}
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy || mutation.status === 'submitting'}
            onClick={refreshRegistration}
          >
            更新報名狀態
          </button>
        </section>
      ) : mutation.status !== 'reading' && mutation.status !== 'read-error' ? (
        <div className={styles.actions}>
          {state?.canRegister && (
            <button type="button" className="btn primary" disabled={!canRegister}
              onClick={() => setReview({ action: 'register', event, state })}>
              我要報名
            </button>
          )}
          {state?.canCancel && (
            <button type="button" className="btn" disabled={!canCancel}
              onClick={() => setReview({ action: 'cancel', event, state })}>
              取消報名
            </button>
          )}
          <button type="button" className="btn" disabled={busy} onClick={refreshRegistration}>
            更新報名狀態
          </button>
        </div>
      ) : null}

      {activeReview && review && (
        <EventRegistrationDialog
          event={event}
          action={review.action}
          state={review.state}
          onDismiss={() => setReview(null)}
          onConfirm={() => void confirmAction()}
        />
      )}
    </section>
  );
}

export function EventRegistrationPanel({
  event,
  returnPath,
}: {
  event: CampusEvent;
  returnPath: string;
}) {
  const { membership, authorizationEpoch, isAuthorized } = useSchoolEventMembership(event.schoolId);
  const callable = campusEventRegistrationCallableSupported(event.source);

  // Information-only sources stay usable even when the school auth watcher fails.
  if (!callable) {
    return <InformationalRegistrationPanel event={event} />;
  }

  const scopeReady =
    membership.status === 'ready' && schoolEventMembershipCurrent(membership, event.schoolId);

  if (!scopeReady) {
    return (
      <MembershipNotice
        membership={membership}
        returnPath={returnPath}
        selectedSchoolId={event.schoolId}
      />
    );
  }

  return (
    <AuthorizedRegistrationPanel
      key={`${membership.uid}:${membership.schoolId}:${event.id}:${event.source}:${authorizationEpoch}`}
      event={event}
      uid={membership.uid}
      schoolId={membership.schoolId}
      isAuthorized={isAuthorized}
      authorizationEpoch={authorizationEpoch}
    />
  );
}
