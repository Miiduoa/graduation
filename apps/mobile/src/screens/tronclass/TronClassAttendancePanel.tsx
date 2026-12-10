import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Text, TextInput, View } from 'react-native';
import { NavigationContext } from '@react-navigation/native';
import { NuniError } from '@campus/shared/src/nuni';
import { isTronClassAttendanceConfirmed, type TronClassAttendanceSession, type TronClassAttendanceSnapshot } from '@campus/shared/src/tronClassAttendance';
import { AIButton, AICard, aiTokens } from '../../ui/aiFirst';
import { useThemeVersion } from '../../ui/useThemeStyleSheet';
import { nativeTronClassError, tronClassConnectionLost, type NativeTronClassClient } from '../../services/tronClassIntegration';

type Props = {
  client: Pick<NativeTronClassClient, 'attendance' | 'checkInAttendance'>;
  revision: string;
  courseId: number;
  onConnectionChanged(reason: unknown): void;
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
const time = (value: string) => new Date(value).toLocaleString('zh-TW', {
  timeZone: 'Asia/Taipei', hour12: false,
});

export function TronClassAttendancePanel(props: Props) {
  return <AttendanceSession key={`${props.revision}:${props.courseId}`} {...props} />;
}

function AttendanceSession({ client, revision, courseId, onConnectionChanged }: Props) {
  useThemeVersion();
  const navigation = React.useContext(NavigationContext);
  const [snapshot, setSnapshot] = useState<TronClassAttendanceSnapshot | null>(null);
  const [codes, setCodes] = useState<Record<number, string>>({});
  const [phase, setPhase] = useState<'loading' | 'ready' | 'sending' | 'unknown' | 'blocked'>('loading');
  const [reading, setReading] = useState(false);
  const [now, setNow] = useState(0);
  const [retryRollcall, setRetryRollcall] = useState<RetryEligibility | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const request = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const locked = useRef(false);
  const operation = useRef<'read' | 'write' | null>(null);
  const foreground = useRef(false);
  const retired = useRef(false);
  const pendingRollcall = useRef<number | null>(null);
  const requiresManualRefresh = useRef(false);
  const expiryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clock = useRef<{ server: number; elapsed: number } | null>(null);
  const connectionChanged = useRef(onConnectionChanged);
  useLayoutEffect(() => {
    connectionChanged.current = onConnectionChanged;
  }, [onConnectionChanged]);
  const revoked = useCallback((reason: unknown) => {
    if (tronClassConnectionLost(reason) || (reason instanceof NuniError &&
      ['TRONCLASS_COURSE_ACCESS_DENIED', 'TRONCLASS_COURSE_NOT_FOUND'].includes(reason.code))) {
      retired.current = true;
      ++generation.current;
      request.current?.abort();
      locked.current = false;
      operation.current = null;
      pendingRollcall.current = null;
      requiresManualRefresh.current = false;
      setSnapshot(null);
      setCodes({});
      setRetryRollcall(null);
      setNotice('');
      setReading(false);
      setPhase('blocked');
      setError(nativeTronClassError(reason));
      connectionChanged.current(reason);
      return true;
    }
    return false;
  }, []);

  const sourceNow = useCallback(() => {
    const anchor = clock.current;
    return anchor ? anchor.server + Math.max(0, performance.now() - anchor.elapsed) : 0;
  }, []);
  const acceptSnapshot = useCallback((value: TronClassAttendanceSnapshot) => {
    // Server time plus monotonic elapsed time is independent of the device's wall clock.
    const at = Math.max(Date.parse(value.fetchedAt), sourceNow());
    clock.current = { server: at, elapsed: performance.now() };
    setNow(at);
    setSnapshot(value);
    setCodes((previous) => Object.fromEntries(value.sessions
      .filter((session) => session.canCheckIn && session.isOpen && session.method === 'number' && !deadlinePassed(session, at))
      .map((session) => [session.id, previous[session.id] ?? ''])));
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
      setSnapshot(null);
      setCodes({});
      setRetryRollcall(null);
      setPhase('loading');
    }
    if (mode === 'manual') {
      setPhase('loading');
      setError('');
      if (pendingRollcall.current === null) setNotice('');
      else {
        setCodes({});
        setRetryRollcall(null);
      }
    }
    try {
      const value = await client.attendance({ courseId, revision }, controller.signal);
      if (controller.signal.aborted || run !== generation.current) return;
      acceptSnapshot(value);
      if (mode === 'manual') requiresManualRefresh.current = false;
      if (!requiresManualRefresh.current) setError('');
      const pending = pendingRollcall.current;
      const own = value.sessions.find((session) => session.id === pending);
      if (own && isTronClassAttendanceConfirmed(own.status)) {
        pendingRollcall.current = null;
        setRetryRollcall(null);
        setNotice('簽到完成。');
        setPhase('ready');
      } else if (own && !own.isOpen && own.status !== 'unknown' && own.status !== 'pending') {
        pendingRollcall.current = null;
        setRetryRollcall(null);
        setNotice('');
        setPhase('ready');
      } else if (pending !== null) {
        const eligible = own?.status === 'pending' && own.isOpen && own.canCheckIn && !deadlinePassed(own, sourceNow());
        setRetryRollcall((previous) => {
          if (!eligible || !own) return null;
          if (mode === 'manual') return { id: own.id, method: own.method, endsAt: own.endsAt };
          return retryMatches(previous, own) ? previous : null;
        });
        setNotice('校方結果尚未確認，請重新查詢。');
        setPhase('unknown');
      } else setPhase(requiresManualRefresh.current ? 'blocked' : 'ready');
    } catch (reason) {
      if (controller.signal.aborted || run !== generation.current) return;
      if (!revoked(reason)) {
        setError(nativeTronClassError(reason));
        setCodes({});
        setRetryRollcall(null);
        setPhase(pendingRollcall.current === null ? 'blocked' : 'unknown');
      }
    } finally {
      if (!controller.signal.aborted && run === generation.current) {
        locked.current = false;
        operation.current = null;
        setReading(false);
      }
    }
  }, [acceptSnapshot, client, courseId, revision, revoked, sourceNow]);

  useEffect(() => {
    const generationRef = generation;
    const requestRef = request;
    const foregroundRef = foreground;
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
        setRetryRollcall(null);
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
      clearInterval(timer);
      subscription.remove();
      onFocus?.();
      onBlur?.();
    };
  }, [navigation, refresh, sourceNow]);

  useEffect(() => {
    if (!foreground.current) return;
    const expiry = expiryTimer;
    const deadline = Math.min(...(snapshot?.sessions ?? [])
      .filter((session) => session.isOpen && session.endsAt !== null && Date.parse(session.endsAt) > now)
      .map((session) => Date.parse(session.endsAt!)));
    if (!Number.isFinite(deadline)) return;
    const timer = setTimeout(() => {
      setNow(sourceNow());
      setRetryRollcall(null);
      setCodes({});
      if (foreground.current) void refresh('automatic');
    }, Math.min(Math.max(0, deadline - sourceNow()) + 1, 2_147_483_647));
    expiry.current = timer;
    return () => {
      clearTimeout(timer);
      if (expiry.current === timer) expiry.current = null;
    };
  }, [now, refresh, snapshot, sourceNow]);

  async function checkIn(session: TronClassAttendanceSession) {
    const allowed = phase === 'ready' || (phase === 'unknown' && retryMatches(retryRollcall, session));
    if (locked.current || retired.current || !foreground.current || !allowed || !session.canCheckIn || !session.isOpen ||
      !['number', 'self_registration'].includes(session.method)) return;
    if (deadlinePassed(session, sourceNow())) {
      setNow(sourceNow());
      setRetryRollcall(null);
      void refresh('automatic');
      return;
    }
    const numberCode = codes[session.id] ?? '';
    if (session.method === 'number' && !/^\d{4}$/.test(numberCode)) return;
    locked.current = true;
    operation.current = 'write';
    pendingRollcall.current = session.id;
    setRetryRollcall(null);
    const run = ++generation.current;
    const controller = new AbortController();
    request.current = controller;
    setPhase('sending');
    setError('');
    setNotice('');
    setCodes({});
    try {
      const result = await client.checkInAttendance({ courseId, revision, rollcallId: session.id,
        method: session.method as 'number' | 'self_registration',
        ...(session.method === 'number' ? { numberCode } : {}), confirmed: true }, controller.signal);
      if (controller.signal.aborted || run !== generation.current) return;
      const confirmed = result.outcome === 'confirmed' && result.snapshot?.sessions.some((row) =>
        row.id === session.id && isTronClassAttendanceConfirmed(row.status));
      if (result.snapshot) acceptSnapshot(result.snapshot);
      else setSnapshot(null);
      if (confirmed) pendingRollcall.current = null;
      setPhase(confirmed ? 'ready' : 'unknown');
      setNotice(confirmed ? '簽到完成。' : '校方結果尚未確認，請重新查詢。');
    } catch (reason) {
      if (controller.signal.aborted || run !== generation.current) return;
      if (!revoked(reason)) {
        setError(nativeTronClassError(reason));
        const rejected = reason instanceof NuniError && rejectedCodes.has(reason.code);
        if (rejected) pendingRollcall.current = null;
        requiresManualRefresh.current = rejected;
        setNotice(rejected ? '' : '校方結果尚未確認，請重新查詢。');
        setPhase(rejected ? 'blocked' : 'unknown');
      }
    } finally {
      if (!controller.signal.aborted && run === generation.current) {
        locked.current = false;
        operation.current = null;
      }
    }
  }

  const busy = phase === 'loading' || phase === 'sending';
  const body = { color: aiTokens.text, lineHeight: 23, marginBottom: 12 };
  return <AICard title="TronClass 點名">
    <AIButton label={phase === 'unknown' ? '重新確認點名結果' : '重新整理點名'} variant="ghost"
      disabled={busy || reading} onPress={() => void refresh()} />
    {error ? <Text accessibilityRole="alert" style={{ ...body, color: aiTokens.danger }}>{error}</Text> : null}
    {notice ? <Text accessibilityLiveRegion="polite" style={body}>{notice}</Text> : null}
    {busy ? <View style={{ paddingVertical: 16 }}>
      <ActivityIndicator accessibilityLabel={phase === 'sending' ? '正在送出並確認簽到' : '正在讀取點名'} />
      <Text style={body}>{phase === 'sending' ? '正在送出並確認簽到…' : '正在讀取點名…'}</Text>
    </View> : null}
    {snapshot?.sessions.length === 0 ? <Text style={body}>今天沒有點名紀錄。</Text> : null}
    {snapshot?.sessions.map((session) => {
      const expired = deadlinePassed(session, now);
      const retry = phase === 'unknown' && retryMatches(retryRollcall, session);
      const canCheckIn = (phase === 'ready' || retry) && session.canCheckIn && session.isOpen && !expired &&
        (session.method === 'number' || session.method === 'self_registration');
      return <View key={session.id} style={{ paddingVertical: 18, borderTopWidth: 1, borderTopColor: aiTokens.border }}>
        <Text accessibilityRole="header" style={{ ...body, fontWeight: '600', fontSize: 17 }}>{session.title}</Text>
        <Text style={body}>{expired && session.status === 'pending' ? '簽到期限已到' : statusLabels[session.status]}</Text>
        {session.startedAt ? <Text style={body}>{time(session.startedAt)}</Text> : null}
        {session.endsAt ? <Text style={body}>{time(session.endsAt)} 截止</Text> : null}
        {canCheckIn ? <View>
          {session.method === 'number' ? <>
            <Text style={body}>點名碼</Text>
            <TextInput accessibilityLabel={`${session.title}的點名碼`} keyboardType="number-pad" maxLength={4}
              autoComplete="off" autoCorrect={false} placeholder="4 位數點名碼" placeholderTextColor={aiTokens.muted}
              value={codes[session.id] ?? ''} onChangeText={(value) => {
                const code = value.replace(/\D/g, '').slice(0, 4);
                setCodes((values) => ({ ...values, [session.id]: code }));
              }} onSubmitEditing={() => void checkIn(session)}
              style={{ minHeight: 48, borderWidth: 1, borderColor: aiTokens.border, borderRadius: 10,
                padding: 12, color: aiTokens.text, marginBottom: 12 }} />
          </> : null}
          <AIButton label={`${retry ? '再次送出簽到' : '簽到'}：${session.title}`}
            disabled={reading || (session.method === 'number' && !/^\d{4}$/.test(codes[session.id] ?? ''))}
            onPress={() => void checkIn(session)} />
        </View> : session.blockedReason ? <Text style={body}>{session.blockedReason}</Text> : null}
      </View>;
    })}
  </AICard>;
}
