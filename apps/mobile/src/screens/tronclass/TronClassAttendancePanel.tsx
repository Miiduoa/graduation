import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Text, TextInput, View } from 'react-native';
import { NavigationContext } from '@react-navigation/native';
import { NuniError } from '@campus/shared/src/nuni';
import { isTronClassAttendanceConfirmed, type TronClassAttendanceSession, type TronClassAttendanceSnapshot } from '@campus/shared/src/tronClassAttendance';
import { AIButton, AICard, aiTokens } from '../../ui/aiFirst';
import { useThemeVersion } from '../../ui/useThemeStyleSheet';
import { theme } from '../../ui/theme';
import { nativeTronClassError, tronClassConnectionLost, type NativeTronClassClient } from '../../services/tronClassIntegration';
import {
  readNativeTronClassAttendanceAttempts, rememberNativeTronClassAttendanceAttempts,
  type AttendanceRetry as RetryEligibility, type AttendanceAttemptSession as AttemptSession,
  type AttendanceAttempt as RollcallAttempt, type AttendanceAttempts as Attempts,
} from '../../services/tronClassAttendanceAttempts';

type Props = {
  client: Pick<NativeTronClassClient, 'owner' | 'attendance' | 'checkInAttendance'>;
  revision: string;
  courseId: number;
  onConnectionChanged(reason: unknown): void;
  onWriteBusy?(busy: boolean): void;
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
const unknownNotice = '校方結果尚未確認，請重新查詢。';
function retryMatches(retry: RetryEligibility | null, session: RetryEligibility): boolean {
  return retry?.id === session.id && retry.method === session.method && retry.endsAt === session.endsAt;
}
function attemptSession(session: TronClassAttendanceSession): AttemptSession {
  return { id: session.id, title: session.title, method: session.method,
    startedAt: session.startedAt, endsAt: session.endsAt };
}
function reconcileAttempts(
  attempts: Attempts, snapshot: TronClassAttendanceSnapshot, manual: boolean, now: number, skipId?: number,
): Attempts {
  const next: Attempts = {};
  for (const [key, attempt] of Object.entries(attempts)) {
    const id = Number(key);
    if (id === skipId) { next[id] = attempt; continue; }
    const own = snapshot.sessions.find((session) => session.id === id);
    if (!own) {
      if (attempt.state !== 'confirmed') next[id] = { ...attempt, retry: null };
      continue;
    }
    if (isTronClassAttendanceConfirmed(own.status)) {
      next[id] = { ...attempt, state: 'confirmed', retry: null, error: '', notice: '簽到完成。' };
      continue;
    }
    // A newer authoritative record may contain a teacher's correction.
    if (attempt.state === 'confirmed') continue;
    if (attempt.state === 'rejected') {
      if (!manual) next[id] = { ...attempt, retry: null };
      continue;
    }
    if (!own.isOpen && own.status !== 'unknown' && own.status !== 'pending') continue;
    const eligible = (manual || retryMatches(attempt.session, own)) && own.status === 'pending' && own.isOpen &&
      own.canCheckIn && !deadlinePassed(own, now);
    next[id] = { ...attempt, session: manual && eligible ? attemptSession(own) : attempt.session,
      error: manual ? '' : attempt.error, notice: unknownNotice,
      retry: eligible ? manual ? { id, method: own.method, endsAt: own.endsAt }
        : retryMatches(attempt.retry, own) ? attempt.retry : null : null };
  }
  return next;
}
const time = (value: string) => new Date(value).toLocaleString('zh-TW', {
  timeZone: 'Asia/Taipei', hour12: false,
});

export function TronClassAttendancePanel(props: Props) {
  return <AttendanceSession key={`${props.client.owner}:${props.revision}:${props.courseId}`} {...props} />;
}

function AttendanceSession({ client, revision, courseId, onConnectionChanged, onWriteBusy }: Props) {
  useThemeVersion();
  const navigation = React.useContext(NavigationContext);
  const [snapshot, setSnapshot] = useState<TronClassAttendanceSnapshot | null>(null);
  const snapshotRef = useRef<TronClassAttendanceSnapshot | null>(null);
  const [codes, setCodes] = useState<Record<number, string>>({});
  const [phase, setPhase] = useState<'loading' | 'ready' | 'sending' | 'blocked'>('loading');
  const [reading, setReading] = useState(false);
  const [now, setNow] = useState(0);
  const [attempts, setAttempts] = useState<Attempts>(() => Object.fromEntries(
    Object.entries(readNativeTronClassAttendanceAttempts({ owner: client.owner, revision, courseId }))
      .map(([id, attempt]) => [id, { ...attempt, notice: attempt.state === 'unknown' ? unknownNotice : attempt.notice }]),
  ));
  const attemptsRef = useRef<Attempts>(attempts);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const locked = useRef(false);
  const operation = useRef<'read' | 'write' | null>(null);
  const foreground = useRef(false);
  const retired = useRef(false);
  const expiryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clock = useRef<{ server: number; elapsed: number } | null>(null);
  const connectionChanged = useRef(onConnectionChanged);
  const writeBusy = useRef(onWriteBusy);
  useLayoutEffect(() => {
    connectionChanged.current = onConnectionChanged;
    writeBusy.current = onWriteBusy;
  }, [onConnectionChanged, onWriteBusy]);
  const updateAttempts = useCallback((update: (previous: Attempts) => Attempts) => {
    const next = update(attemptsRef.current);
    attemptsRef.current = next;
    rememberNativeTronClassAttendanceAttempts({ owner: client.owner, revision, courseId }, next);
    setAttempts(next);
  }, [client.owner, courseId, revision]);
  const clearRetries = useCallback(() => {
    updateAttempts((previous) => Object.fromEntries(Object.entries(previous)
      .map(([id, attempt]) => [id, { ...attempt, retry: null }])));
  }, [updateAttempts]);
  const revoked = useCallback((reason: unknown) => {
    if (tronClassConnectionLost(reason) || (reason instanceof NuniError &&
      ['TRONCLASS_COURSE_ACCESS_DENIED', 'TRONCLASS_COURSE_NOT_FOUND'].includes(reason.code))) {
      retired.current = true;
      ++generation.current;
      request.current?.abort();
      locked.current = false;
      operation.current = null;
      writeBusy.current?.(false);
      updateAttempts(() => ({}));
      snapshotRef.current = null;
      setSnapshot(null);
      setCodes({});
      setReading(false);
      setPhase('blocked');
      setError(nativeTronClassError(reason));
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
    setNow(at);
    const previousSnapshot = snapshotRef.current;
    const attemptsAtRead = attemptsRef.current;
    snapshotRef.current = value;
    setSnapshot(value);
    setCodes((previous) => Object.fromEntries(value.sessions
      .filter((session) => session.canCheckIn && session.isOpen && session.method === 'number' && !deadlinePassed(session, at))
      .map((session) => {
        const prior = previousSnapshot?.sessions.find((row) => row.id === session.id);
        const attempt = attemptsAtRead[session.id];
        const sameVersion = prior && retryMatches(prior, session);
        const allowed = !attempt || attempt.state === 'confirmed' ||
          (attempt.state === 'unknown' && retryMatches(attempt.retry, session));
        return [session.id, sameVersion && allowed ? previous[session.id] ?? '' : ''];
      })));
  }, [sourceNow]);

  const refresh = useCallback(async (mode: 'initial' | 'manual' | 'automatic' = 'manual') => {
    if (locked.current || retired.current || !foreground.current) return;
    locked.current = true;
    operation.current = 'read';
    const run = ++generation.current;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setReading(true);
    if (mode === 'initial') {
      snapshotRef.current = null;
      setSnapshot(null);
      setCodes({});
      clearRetries();
      setError('');
      setPhase('loading');
    }
    if (mode === 'manual') {
      setPhase('loading');
      setError('');
      const attemptsBeforeRead = attemptsRef.current;
      setCodes((previous) => Object.fromEntries(Object.entries(previous)
        .map(([id, code]) => [id, attemptsBeforeRead[Number(id)]?.state === 'unknown' ? '' : code])));
      clearRetries();
    }
    try {
      const value = await client.attendance({ courseId, revision }, controller.signal);
      if (controller.signal.aborted || run !== generation.current) return;
      acceptSnapshot(value);
      updateAttempts((previous) => reconcileAttempts(previous, value, mode === 'manual', sourceNow()));
      setError('');
      setPhase('ready');
    } catch (reason) {
      if (controller.signal.aborted || run !== generation.current) return;
      if (!revoked(reason)) {
        setError(nativeTronClassError(reason));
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
  }, [acceptSnapshot, clearRetries, client, courseId, revision, revoked, sourceNow, updateAttempts]);

  useEffect(() => {
    const generationRef = generation;
    const requestRef = request;
    const foregroundRef = foreground;
    const writeBusyRef = writeBusy;
    let appActive = AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
    let routeActive = navigation?.isFocused?.() !== false;
    locked.current = false;
    retired.current = false;
    foreground.current = appActive && routeActive;
    if (foreground.current) void refresh('initial');
    let timer: ReturnType<typeof setInterval> | undefined;
    const startPolling = () => {
      if (timer === undefined && foreground.current)
        timer = setInterval(() => { if (foreground.current) void refresh('automatic'); }, refreshInterval);
    };
    startPolling();
    const updateVisibility = () => {
      foreground.current = appActive && routeActive;
      if (foreground.current) {
        startPolling();
        setNow(sourceNow());
        void refresh('automatic');
      } else {
        clearInterval(timer);
        timer = undefined;
        if (expiryTimer.current !== null) clearTimeout(expiryTimer.current);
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
    const subscription = AppState.addEventListener('change', (state) => {
      appActive = state === 'active';
      updateVisibility();
    });
    const onFocus = navigation?.addListener('focus', () => { routeActive = true; updateVisibility(); });
    const onBlur = navigation?.addListener('blur', () => { routeActive = false; updateVisibility(); });
    return () => {
      foregroundRef.current = false;
      ++generationRef.current;
      requestRef.current?.abort();
      writeBusyRef.current?.(false);
      clearInterval(timer);
      subscription.remove();
      onFocus?.();
      onBlur?.();
    };
  }, [clearRetries, navigation, refresh, sourceNow]);

  useEffect(() => {
    if (!foreground.current) return;
    const expiry = expiryTimer;
    const deadline = Math.min(...(snapshot?.sessions ?? [])
      .filter((session) => session.isOpen && session.endsAt !== null && Date.parse(session.endsAt) > now)
      .map((session) => Date.parse(session.endsAt!)));
    if (!Number.isFinite(deadline)) return;
    const timer = setTimeout(() => {
      const at = sourceNow();
      setNow(at);
      updateAttempts((previous) => Object.fromEntries(Object.entries(previous).map(([id, attempt]) =>
        [id, attempt.retry?.endsAt !== null && attempt.retry?.endsAt !== undefined && Date.parse(attempt.retry.endsAt) <= at
          ? { ...attempt, retry: null } : attempt])));
      setCodes((previous) => Object.fromEntries((snapshotRef.current?.sessions ?? [])
        .filter((session) => session.canCheckIn && session.isOpen && !deadlinePassed(session, at))
        .map((session) => [session.id, previous[session.id] ?? ''])));
      if (foreground.current) void refresh('automatic');
    }, Math.min(Math.max(0, deadline - sourceNow()) + 1, 2_147_483_647));
    expiry.current = timer;
    return () => {
      clearTimeout(timer);
      if (expiry.current === timer) expiry.current = null;
    };
  }, [now, refresh, snapshot, sourceNow, updateAttempts]);

  async function checkIn(session: TronClassAttendanceSession) {
    const attempt = attemptsRef.current[session.id];
    const allowed = phase === 'ready' && (!attempt || attempt.state === 'confirmed' ||
      (attempt.state === 'unknown' && retryMatches(attempt.retry, session) && retryMatches(attempt.session, session)));
    if (locked.current || retired.current || !foreground.current || !allowed || !session.canCheckIn || !session.isOpen ||
      !['number', 'self_registration'].includes(session.method)) return;
    if (deadlinePassed(session, sourceNow())) {
      setNow(sourceNow());
      updateAttempts((previous) => previous[session.id]
        ? { ...previous, [session.id]: { ...previous[session.id], retry: null } } : previous);
      setCodes((previous) => ({ ...previous, [session.id]: '' }));
      void refresh('automatic');
      return;
    }
    const numberCode = codes[session.id] ?? '';
    if (session.method === 'number' && !/^\d{4}$/.test(numberCode)) return;
    locked.current = true;
    operation.current = 'write';
    writeBusy.current?.(true);
    const submitted: RollcallAttempt = { session: attemptSession(session), state: 'unknown', retry: null,
      error: '', notice: '' };
    updateAttempts((previous) => ({ ...previous, [session.id]: submitted }));
    const run = ++generation.current;
    const controller = new AbortController();
    request.current = controller;
    setPhase('sending');
    setError('');
    setCodes((previous) => ({ ...previous, [session.id]: '' }));
    try {
      const result = await client.checkInAttendance({ courseId, revision, rollcallId: session.id,
        method: session.method as 'number' | 'self_registration',
        ...(session.method === 'number' ? { numberCode } : {}), confirmed: true }, controller.signal);
      if (controller.signal.aborted || run !== generation.current) return;
      const confirmed = result.outcome === 'confirmed' && result.snapshot?.sessions.some((row) =>
        row.id === session.id && isTronClassAttendanceConfirmed(row.status));
      if (result.snapshot) acceptSnapshot(result.snapshot);
      else {
        snapshotRef.current = null;
        setSnapshot(null);
        setCodes({});
        clearRetries();
      }
      updateAttempts((previous) => ({
        ...(result.snapshot ? reconcileAttempts(previous, result.snapshot, false, sourceNow(), session.id) : previous),
        [session.id]: { ...submitted, state: confirmed ? 'confirmed' : 'unknown',
          notice: confirmed ? '簽到完成。' : unknownNotice },
      }));
      setPhase(result.snapshot ? 'ready' : 'blocked');
    } catch (reason) {
      if (controller.signal.aborted || run !== generation.current) return;
      if (!revoked(reason)) {
        const rejected = reason instanceof NuniError && rejectedCodes.has(reason.code);
        if (!rejected) {
          setCodes({});
          clearRetries();
        }
        updateAttempts((previous) => ({ ...previous, [session.id]: {
          ...submitted, state: rejected ? 'rejected' : 'unknown', error: nativeTronClassError(reason),
          notice: rejected ? '' : unknownNotice,
        } }));
        setPhase(rejected ? 'ready' : 'blocked');
      }
    } finally {
      if (!controller.signal.aborted && run === generation.current) {
        locked.current = false;
        operation.current = null;
        writeBusy.current?.(false);
      }
    }
  }

  const busy = phase === 'loading' || phase === 'sending';
  const hasUnknown = Object.values(attempts).some((attempt) => attempt.state === 'unknown');
  const missingAttempts = Object.values(attempts).filter((attempt) => attempt.state !== 'confirmed' &&
    !snapshot?.sessions.some((session) => session.id === attempt.session.id));
  const body = { color: aiTokens.text, fontSize: 16, lineHeight: 26, marginBottom: 12 };
  return <AICard title="TronClass 點名">
    <AIButton label={hasUnknown ? '重新確認點名結果' : '重新整理點名'} variant="ghost"
      disabled={busy || reading} onPress={() => void refresh()} />
    {error ? <Text accessibilityRole="alert" style={{ ...body, color: aiTokens.danger }}>{error}</Text> : null}
    {busy ? <View style={{ paddingVertical: 16 }}>
      <ActivityIndicator accessibilityLabel={phase === 'sending' ? '正在送出並確認簽到' : '正在讀取點名'} />
      <Text style={body}>{phase === 'sending' ? '正在送出並確認簽到…' : '正在讀取點名…'}</Text>
    </View> : null}
    {snapshot?.sessions.length === 0 && missingAttempts.length === 0 ? <Text style={body}>今天沒有點名紀錄。</Text> : null}
    {snapshot?.sessions.map((session) => {
      const expired = deadlinePassed(session, now);
      const attempt = attempts[session.id];
      const retry = attempt?.state === 'unknown' && retryMatches(attempt.retry, session) && retryMatches(attempt.session, session);
      const canCheckIn = phase === 'ready' && (!attempt || attempt.state === 'confirmed' || retry) &&
        session.canCheckIn && session.isOpen && !expired &&
        (session.method === 'number' || session.method === 'self_registration');
      const statusTone = isTronClassAttendanceConfirmed(session.status) ? 'success'
        : expired || session.status === 'absent' ? 'danger' : 'warning';
      return <View key={session.id} testID={`tronclass-rollcall-${session.id}`}
        style={{ paddingVertical: 18, borderTopWidth: 1, borderTopColor: aiTokens.border }}>
        <Text accessibilityRole="header" style={{ ...body, fontWeight: '600', fontSize: 17 }}>{session.title}</Text>
        <Text style={{ alignSelf: 'flex-start', paddingHorizontal: 12, paddingVertical: 4,
          marginBottom: 12, borderRadius: theme.radius.full, fontSize: 13, lineHeight: 22,
          backgroundColor: theme.colors[`${statusTone}Soft`], color: theme.colors[statusTone] }}>
          {expired && session.status === 'pending' ? '簽到期限已到' : statusLabels[session.status]}
        </Text>
        {session.startedAt ? <Text style={body}>{time(session.startedAt)}</Text> : null}
        {session.endsAt ? <Text style={body}>{time(session.endsAt)} 截止</Text> : null}
        {attempt?.error ? <Text accessibilityRole="alert" style={{ ...body, color: aiTokens.danger }}>{attempt.error}</Text> : null}
        {attempt?.notice ? <Text accessibilityLiveRegion="polite" style={body}>{attempt.notice}</Text> : null}
        {canCheckIn ? <View>
          {session.method === 'number' ? <>
            <Text style={body}>四位數點名碼</Text>
            <TextInput accessibilityLabel={`${session.title}的點名碼`} keyboardType="number-pad" maxLength={4}
              autoComplete="off" autoCorrect={false} placeholder="4 位數點名碼" placeholderTextColor={aiTokens.muted}
              value={codes[session.id] ?? ''} onChangeText={(value) => {
                const code = value.replace(/\D/g, '').slice(0, 4);
                setCodes((values) => ({ ...values, [session.id]: code }));
              }} onSubmitEditing={() => void checkIn(session)}
              style={{ minHeight: 48, borderWidth: 1, borderColor: aiTokens.border, borderRadius: 10,
                padding: 12, color: aiTokens.text, marginBottom: 12 }} />
          </> : null}
          <AIButton label={retry ? '再次送出簽到' : '簽到'}
            accessibilityLabel={`${retry ? '再次送出簽到' : '簽到'}：${session.title}`}
            style={{ minHeight: 48 }}
            disabled={reading || (session.method === 'number' && !/^\d{4}$/.test(codes[session.id] ?? ''))}
            onPress={() => void checkIn(session)} />
        </View> : session.blockedReason ? <Text style={body}>{session.blockedReason}</Text> : null}
      </View>;
    })}
    {missingAttempts.map((attempt) => <View key={attempt.session.id} testID={`tronclass-rollcall-${attempt.session.id}`}
      style={{ paddingVertical: 18, borderTopWidth: 1, borderTopColor: aiTokens.border }}>
      <Text accessibilityRole="header" style={{ ...body, fontWeight: '600', fontSize: 17 }}>{attempt.session.title}</Text>
      {attempt.session.startedAt ? <Text style={body}>{time(attempt.session.startedAt)}</Text> : null}
      {attempt.error ? <Text accessibilityRole="alert" style={{ ...body, color: aiTokens.danger }}>{attempt.error}</Text> : null}
      {attempt.notice ? <Text accessibilityLiveRegion="polite" style={body}>{attempt.notice}</Text> : null}
    </View>)}
  </AICard>;
}
