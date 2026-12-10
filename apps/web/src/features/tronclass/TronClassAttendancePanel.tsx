'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { isTronClassAttendanceConfirmed, type TronClassAttendanceSession, type TronClassAttendanceSnapshot } from '@campus/shared/src/tronClassAttendance';
import { isTronClassActorRevoked } from '@campus/shared/src/tronClassIntegration';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { TronClassRequestError, tronClassErrorMessage, type TronClassClient } from '@/lib/tronClassIntegrationClient';
import { tronClassTime } from './TronClassSource';
import styles from './TronClassAttendancePanel.module.css';

type Props = {
  client: Pick<TronClassClient, 'attendance' | 'checkInAttendance'>;
  revision: string;
  courseId: number;
  onConnectionChanged(reason?: unknown): void;
};
const statusLabels: Record<TronClassAttendanceSession['status'], string> = {
  present: '已出席', late: '遲到', absent: '缺席', excused: '請假',
  leave_early: '早退', pending: '等待簽到', unknown: '狀態待確認',
};
const refreshInterval = 30_000;
const rejectedCodes = new Set([
  'TRONCLASS_ATTENDANCE_REJECTED', 'TRONCLASS_ATTENDANCE_BLOCKED', 'TRONCLASS_ATTENDANCE_NOT_FOUND',
  'TRONCLASS_INVALID_INPUT', 'TRONCLASS_RATE_LIMITED',
]);
function deadlinePassed(session: TronClassAttendanceSession, now: number): boolean {
  return session.endsAt !== null && Date.parse(session.endsAt) <= now;
}
type RetryEligibility = Pick<TronClassAttendanceSession, 'id' | 'method' | 'endsAt'>;
function retryMatches(retry: RetryEligibility | null, session: TronClassAttendanceSession): boolean {
  return retry?.id === session.id && retry.method === session.method && retry.endsAt === session.endsAt;
}
type AttendanceAttempt = RetryEligibility & Pick<TronClassAttendanceSession, 'title' | 'startedAt'> & {
  phase: 'sending' | 'unknown' | 'rejected' | 'confirmed';
  retry: RetryEligibility | null;
  error: string;
};
type AttendanceAttempts = Record<number, AttendanceAttempt>;
function AttemptFeedback({ attempt }: { attempt?: AttendanceAttempt }) {
  return <>
    {attempt?.error ? <p role="alert" className={styles.error}>{attempt.error}</p> : null}
    {attempt?.phase === 'unknown' ? <p role="status">校方結果尚未確認，請重新查詢。</p> : null}
    {attempt?.phase === 'confirmed' ? <p role="status">簽到完成。</p> : null}
  </>;
}

export function TronClassAttendancePanel(props: Props) {
  return <AttendanceSession key={`${props.revision}:${props.courseId}`} {...props} />;
}

function AttendanceSession({ client, revision, courseId, onConnectionChanged }: Props) {
  const headingId = useId();
  const [snapshot, setSnapshot] = useState<TronClassAttendanceSnapshot | null>(null);
  const [codes, setCodes] = useState<Record<number, string>>({});
  const [phase, setPhase] = useState<'loading' | 'ready' | 'sending' | 'blocked'>('loading');
  const [reading, setReading] = useState(false);
  const [now, setNow] = useState(0);
  const [attempts, setAttempts] = useState<AttendanceAttempts>({});
  const [error, setError] = useState('');
  const attemptsRef = useRef<AttendanceAttempts>({});
  const snapshotRef = useRef<TronClassAttendanceSnapshot | null>(null);
  const request = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const locked = useRef(false);
  const operation = useRef<'read' | 'write' | null>(null);
  const foreground = useRef(false);
  const retired = useRef(false);
  const expiryTimer = useRef<number | null>(null);
  const clock = useRef<{ server: number; elapsed: number } | null>(null);
  const connectionChanged = useRef(onConnectionChanged);
  useLayoutEffect(() => {
    connectionChanged.current = onConnectionChanged;
  }, [onConnectionChanged]);
  const updateAttempts = useCallback((update: (previous: AttendanceAttempts) => AttendanceAttempts) => {
    const next = update(attemptsRef.current);
    attemptsRef.current = next;
    setAttempts(next);
  }, []);
  const clearRetries = useCallback(() => {
    updateAttempts((previous) => Object.fromEntries(Object.entries(previous)
      .map(([id, attempt]) => [id, { ...attempt, retry: null }])));
  }, [updateAttempts]);
  const revoked = useCallback((reason: unknown) => {
    if (reason instanceof TronClassRequestError &&
      (isTronClassActorRevoked(reason.code) || ['TRONCLASS_NOT_CONNECTED', 'TRONCLASS_COURSE_ACCESS_DENIED',
        'TRONCLASS_COURSE_NOT_FOUND'].includes(reason.code))) {
      retired.current = true;
      ++generation.current;
      request.current?.abort();
      locked.current = false;
      operation.current = null;
      snapshotRef.current = null;
      updateAttempts(() => ({}));
      setSnapshot(null);
      setCodes({});
      setReading(false);
      setPhase('blocked');
      setError(tronClassErrorMessage(reason));
      connectionChanged.current(reason);
      return true;
    }
    return false;
  }, [updateAttempts]);

  const sourceNow = useCallback(() => {
    const anchor = clock.current;
    return anchor ? anchor.server + Math.max(0, performance.now() - anchor.elapsed) : 0;
  }, []);
  const acceptSnapshot = useCallback((value: TronClassAttendanceSnapshot) => {
    // Server time plus monotonic elapsed time is independent of the device's wall clock.
    const at = Math.max(Date.parse(value.fetchedAt), sourceNow());
    clock.current = { server: at, elapsed: performance.now() };
    const previousSnapshot = snapshotRef.current;
    snapshotRef.current = value;
    setNow(at);
    setSnapshot(value);
    setCodes((previous) => Object.fromEntries(value.sessions
      .filter((session) => session.canCheckIn && session.isOpen && session.method === 'number' && !deadlinePassed(session, at))
      .map((session) => [session.id, retryMatches(previousSnapshot?.sessions.find((row) => row.id === session.id) ?? null, session)
        ? previous[session.id] ?? '' : ''])));
  }, [sourceNow]);

  const reconcileAttempts = useCallback((value: TronClassAttendanceSnapshot, manual: boolean, writingId?: number) => {
    updateAttempts((previous) => {
      const next = { ...previous };
      for (const attempt of Object.values(previous)) {
        if (attempt.id === writingId) continue;
        const own = value.sessions.find((session) => session.id === attempt.id);
        if (own && isTronClassAttendanceConfirmed(own.status)) {
          next[attempt.id] = { ...attempt, phase: 'confirmed', retry: null, error: '' };
        } else if (!own && attempt.phase === 'confirmed') {
          delete next[attempt.id];
        } else if (own && !own.isOpen && own.status !== 'unknown' && own.status !== 'pending' &&
          (attempt.phase !== 'rejected' || manual)) {
          delete next[attempt.id];
        } else if (attempt.phase === 'unknown' || attempt.phase === 'sending') {
          const eligible = own?.status === 'pending' && own.isOpen && own.canCheckIn &&
            (own.method === 'number' || own.method === 'self_registration') && !deadlinePassed(own, sourceNow());
          next[attempt.id] = { ...attempt, phase: 'unknown',
            ...(manual && eligible && own ? { method: own.method, endsAt: own.endsAt } : {}),
            error: manual && own ? '' : attempt.error,
            retry: eligible && own ? manual
              ? { id: own.id, method: own.method, endsAt: own.endsAt }
              : retryMatches(attempt.retry, own) ? attempt.retry : null
              : null };
        } else if (own && (manual || attempt.phase === 'confirmed')) {
          // A rejected attempt remains locked until this same row is read manually.
          delete next[attempt.id];
        }
      }
      return next;
    });
  }, [sourceNow, updateAttempts]);

  const refresh = useCallback(async (mode: 'initial' | 'manual' | 'automatic' = 'manual') => {
    if (mode === 'initial') {
      snapshotRef.current = null;
      clock.current = null;
      updateAttempts(() => ({}));
      setSnapshot(null);
      setCodes({});
      setError('');
      setNow(0);
      setPhase('loading');
    }
    if (locked.current || retired.current || !foreground.current) return;
    locked.current = true;
    operation.current = 'read';
    const run = ++generation.current;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setReading(true);
    if (mode === 'manual') {
      setPhase('loading');
      setError('');
      const attemptedIds = new Set(Object.values(attemptsRef.current)
        .filter((attempt) => attempt.phase !== 'confirmed').map((attempt) => attempt.id));
      setCodes((previous) => Object.fromEntries(Object.entries(previous)
        .filter(([id]) => !attemptedIds.has(Number(id)))));
      clearRetries();
    }
    try {
      const value = await client.attendance({ courseId, revision }, controller.signal);
      if (controller.signal.aborted || run !== generation.current) return;
      acceptSnapshot(value);
      reconcileAttempts(value, mode === 'manual');
      setError('');
      setPhase('ready');
    } catch (reason) {
      if (controller.signal.aborted || run !== generation.current) return;
      if (!revoked(reason)) {
        setError(tronClassErrorMessage(reason));
        setCodes({});
        clearRetries();
        setPhase('blocked');
      }
    } finally {
      if (!controller.signal.aborted && run === generation.current) {
        locked.current = false;
        operation.current = null;
        setReading(false);
      }
    }
  }, [acceptSnapshot, clearRetries, client, courseId, reconcileAttempts, revision, revoked, updateAttempts]);

  useEffect(() => {
    const generationRef = generation;
    const requestRef = request;
    const foregroundRef = foreground;
    locked.current = false;
    retired.current = false;
    foreground.current = document.visibilityState !== 'hidden';
    void refresh('initial');
    let timer: number | undefined;
    const startPolling = () => {
      if (timer === undefined && foreground.current)
        timer = window.setInterval(() => { if (foreground.current) void refresh('automatic'); }, refreshInterval);
    };
    startPolling();
    const updateVisibility = () => {
      foreground.current = document.visibilityState !== 'hidden';
      if (foreground.current) {
        startPolling();
        setNow(sourceNow());
        void refresh('automatic');
      } else {
        window.clearInterval(timer);
        timer = undefined;
        if (expiryTimer.current !== null) window.clearTimeout(expiryTimer.current);
        expiryTimer.current = null;
        setCodes({});
        clearRetries();
        if (operation.current === 'read') {
          ++generation.current;
          request.current?.abort();
          operation.current = null;
          locked.current = false;
          setReading(false);
        }
      }
    };
    document.addEventListener('visibilitychange', updateVisibility);
    window.addEventListener('focus', updateVisibility);
    return () => {
      foregroundRef.current = false;
      ++generationRef.current;
      requestRef.current?.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', updateVisibility);
      window.removeEventListener('focus', updateVisibility);
    };
  }, [clearRetries, refresh, sourceNow]);

  useEffect(() => {
    if (!foreground.current) return;
    const expiry = expiryTimer;
    const deadline = Math.min(...(snapshot?.sessions ?? [])
      .filter((session) => session.isOpen && session.endsAt !== null && Date.parse(session.endsAt) > now)
      .map((session) => Date.parse(session.endsAt!)));
    if (!Number.isFinite(deadline)) return;
    const timer = window.setTimeout(() => {
      const at = sourceNow();
      setNow(at);
      updateAttempts((previous) => Object.fromEntries(Object.entries(previous).map(([id, attempt]) =>
        [id, attempt.endsAt !== null && Date.parse(attempt.endsAt) <= at ? { ...attempt, retry: null } : attempt])));
      setCodes((previous) => Object.fromEntries(Object.entries(previous).filter(([id]) => {
        const session = snapshotRef.current?.sessions.find((row) => row.id === Number(id));
        return session && !deadlinePassed(session, at);
      })));
      if (foreground.current) void refresh('automatic');
    }, Math.min(Math.max(0, deadline - sourceNow()) + 1, 2_147_483_647));
    expiry.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (expiry.current === timer) expiry.current = null;
    };
  }, [now, refresh, snapshot, sourceNow, updateAttempts]);

  async function checkIn(session: TronClassAttendanceSession) {
    const attempt = attemptsRef.current[session.id];
    const retry = attempt?.phase === 'unknown' && retryMatches(attempt.retry, session) && retryMatches(attempt, session);
    const allowed = phase === 'ready' && (!attempt || attempt.phase === 'confirmed' || retry);
    if (locked.current || retired.current || !foreground.current || !allowed || !session.canCheckIn || !session.isOpen ||
      !['number', 'self_registration'].includes(session.method)) return;
    if (deadlinePassed(session, sourceNow())) {
      setNow(sourceNow());
      updateAttempts((previous) => attempt ? { ...previous, [session.id]: { ...attempt, retry: null } } : previous);
      setCodes((previous) => Object.fromEntries(Object.entries(previous).filter(([id]) => Number(id) !== session.id)));
      void refresh('automatic');
      return;
    }
    const numberCode = codes[session.id] ?? '';
    if (session.method === 'number' && !/^\d{4}$/.test(numberCode)) return;
    locked.current = true;
    operation.current = 'write';
    const sending: AttendanceAttempt = { id: session.id, title: session.title, method: session.method,
      startedAt: session.startedAt, endsAt: session.endsAt, phase: 'sending', retry: null, error: '' };
    updateAttempts((previous) => ({ ...previous, [session.id]: sending }));
    const run = ++generation.current;
    const controller = new AbortController();
    request.current = controller;
    setPhase('sending');
    setError('');
    setCodes((previous) => Object.fromEntries(Object.entries(previous).filter(([id]) => Number(id) !== session.id)));
    try {
      const result = await client.checkInAttendance({ courseId, revision, rollcallId: session.id,
        method: session.method as 'number' | 'self_registration',
        ...(session.method === 'number' ? { numberCode } : {}), confirmed: true }, controller.signal);
      if (controller.signal.aborted || run !== generation.current) return;
      const confirmed = result.outcome === 'confirmed' && result.snapshot?.sessions.some((row) =>
        row.id === session.id && isTronClassAttendanceConfirmed(row.status));
      if (result.snapshot) {
        acceptSnapshot(result.snapshot);
        // A write's readback can confirm other rows, but cannot grant them a retry.
        reconcileAttempts(result.snapshot, false, session.id);
      } else {
        snapshotRef.current = null;
        setSnapshot(null);
        setCodes({});
        clearRetries();
      }
      updateAttempts((previous) => ({ ...previous, [session.id]: { ...sending,
        phase: confirmed ? 'confirmed' : 'unknown' } }));
      setPhase(result.snapshot ? 'ready' : 'blocked');
    } catch (reason) {
      if (controller.signal.aborted || run !== generation.current) return;
      if (!revoked(reason)) {
        const rejected = reason instanceof TronClassRequestError && rejectedCodes.has(reason.code);
        if (!rejected) {
          clearRetries();
          setCodes({});
        }
        updateAttempts((previous) => ({ ...previous, [session.id]: { ...sending,
          phase: rejected ? 'rejected' : 'unknown', error: tronClassErrorMessage(reason) } }));
        setPhase(rejected ? 'ready' : 'blocked');
      }
    } finally {
      if (!controller.signal.aborted && run === generation.current) {
        locked.current = false;
        operation.current = null;
      }
    }
  }

  const busy = phase === 'loading' || phase === 'sending';
  const hasUnknown = Object.values(attempts).some((attempt) => attempt.phase === 'unknown');
  const missingAttempts = Object.values(attempts).filter((attempt) =>
    attempt.phase !== 'confirmed' && !snapshot?.sessions.some((session) => session.id === attempt.id));
  return <section className={styles.panel} aria-labelledby={headingId} aria-busy={busy || reading}>
    <div className={styles.heading}>
      <h3 id={headingId}>TronClass 點名</h3>
      <Button variant="outline" disabled={busy || reading} onClick={() => void refresh()}>
        {hasUnknown ? '重新確認點名結果' : '重新整理點名'}
      </Button>
    </div>
    {error ? <p role="alert" className={styles.error}>{error}</p> : null}
    {busy ? <p role="status">{phase === 'sending' ? '正在送出並確認簽到…' : '正在讀取點名…'}</p> : null}
    {snapshot?.sessions.length === 0 && missingAttempts.length === 0 ? <p role="status">今天沒有點名紀錄。</p> : null}
    {snapshot ? <ul className={styles.sessions} aria-label="TronClass 點名紀錄">
      {snapshot.sessions.map((session) => {
        const expired = deadlinePassed(session, now);
        const attempt = attempts[session.id];
        const retry = attempt?.phase === 'unknown' && retryMatches(attempt.retry, session) && retryMatches(attempt, session);
        const canCheckIn = phase === 'ready' && (!attempt || attempt.phase === 'confirmed' || retry) &&
          session.canCheckIn && session.isOpen && !expired &&
          (session.method === 'number' || session.method === 'self_registration');
        return <li key={session.id} className={styles.session}>
          <div className={styles.heading}>
            <h4>{session.title}</h4>
            <span className={session.status === 'present' ? styles.present : undefined}>
              {expired && session.status === 'pending' ? '簽到期限已到' : statusLabels[session.status]}
            </span>
          </div>
          {session.startedAt ? <p>{tronClassTime(session.startedAt)}</p> : null}
          {session.endsAt ? <p>{tronClassTime(session.endsAt)} 截止</p> : null}
          <AttemptFeedback attempt={attempt} />
          {canCheckIn ? <form className={styles.form} onSubmit={(event) => { event.preventDefault(); void checkIn(session); }}>
            {session.method === 'number' ? <Input label={`${session.title}的點名碼`} inputMode="numeric"
              autoComplete="off" pattern="[0-9]{4}" maxLength={4} placeholder="4 位數點名碼"
              value={codes[session.id] ?? ''} onChange={(event) => {
                const code = event.target.value.replace(/\D/g, '').slice(0, 4);
                setCodes((values) => ({ ...values, [session.id]: code }));
              }} /> : null}
            <Button type="submit" variant="primary"
              disabled={reading || (session.method === 'number' && !/^\d{4}$/.test(codes[session.id] ?? ''))}
              aria-label={`${retry ? '再次送出簽到' : '簽到'}：${session.title}`}>{retry ? '再次送出簽到' : '簽到'}</Button>
          </form> : session.blockedReason ? <p>{session.blockedReason}</p> : null}
        </li>;
      })}
    </ul> : null}
    {missingAttempts.length ? <ul className={styles.sessions} aria-label="本次簽到結果">
      {missingAttempts.map((attempt) => <li key={attempt.id} className={styles.session}>
        <h4>{attempt.title}</h4>
        {attempt.startedAt ? <p>{tronClassTime(attempt.startedAt)}</p> : null}
        <AttemptFeedback attempt={attempt} />
      </li>)}
    </ul> : null}
  </section>;
}
