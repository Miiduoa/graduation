import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text, TextInput, View } from 'react-native';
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
const time = (value: string) => new Date(value).toLocaleString('zh-TW', {
  timeZone: 'Asia/Taipei', hour12: false,
});

export function TronClassAttendancePanel(props: Props) {
  return <AttendanceSession key={`${props.revision}:${props.courseId}`} {...props} />;
}

function AttendanceSession({ client, revision, courseId, onConnectionChanged }: Props) {
  useThemeVersion();
  const [snapshot, setSnapshot] = useState<TronClassAttendanceSnapshot | null>(null);
  const [codes, setCodes] = useState<Record<number, string>>({});
  const [phase, setPhase] = useState<'loading' | 'ready' | 'sending' | 'unknown'>('loading');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const request = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const locked = useRef(false);
  const connectionChanged = useRef(onConnectionChanged);
  useLayoutEffect(() => {
    connectionChanged.current = onConnectionChanged;
  }, [onConnectionChanged]);
  const revoked = useCallback((reason: unknown) => {
    if (tronClassConnectionLost(reason)) {
      setSnapshot(null);
      setCodes({});
      connectionChanged.current(reason);
      return true;
    }
    return false;
  }, []);

  const refresh = useCallback(async () => {
    if (locked.current) return;
    locked.current = true;
    const run = ++generation.current;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPhase('loading');
    setError('');
    setNotice('');
    setSnapshot(null);
    setCodes({});
    try {
      const value = await client.attendance({ courseId, revision }, controller.signal);
      if (controller.signal.aborted || run !== generation.current) return;
      setSnapshot(value);
    } catch (reason) {
      if (controller.signal.aborted || run !== generation.current) return;
      if (!revoked(reason)) setError(nativeTronClassError(reason));
    } finally {
      if (!controller.signal.aborted && run === generation.current) {
        locked.current = false;
        setPhase('ready');
      }
    }
  }, [client, courseId, revision, revoked]);

  useEffect(() => {
    const generationRef = generation;
    const requestRef = request;
    locked.current = false;
    void refresh();
    return () => { ++generationRef.current; requestRef.current?.abort(); };
  }, [refresh]);

  async function checkIn(session: TronClassAttendanceSession) {
    if (locked.current || phase !== 'ready' || !session.canCheckIn || !session.isOpen ||
      !['number', 'self_registration'].includes(session.method)) return;
    const numberCode = codes[session.id] ?? '';
    if (session.method === 'number' && !/^\d{4}$/.test(numberCode)) return;
    locked.current = true;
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
      setSnapshot(result.snapshot);
      setPhase(confirmed ? 'ready' : 'unknown');
      setNotice(confirmed ? '簽到完成。' : '校方結果尚未確認，請重新查詢。');
    } catch (reason) {
      if (controller.signal.aborted || run !== generation.current) return;
      if (!revoked(reason)) {
        setError(nativeTronClassError(reason));
        setNotice('校方結果尚未確認，請重新查詢。');
        setPhase('unknown');
      }
    } finally {
      if (!controller.signal.aborted && run === generation.current) locked.current = false;
    }
  }

  const busy = phase === 'loading' || phase === 'sending';
  const body = { color: aiTokens.text, lineHeight: 23, marginBottom: 12 };
  return <AICard title="TronClass 點名">
    <AIButton label={phase === 'unknown' ? '重新確認點名結果' : '重新整理點名'} variant="ghost"
      disabled={busy} onPress={() => void refresh()} />
    {error ? <Text accessibilityRole="alert" style={{ ...body, color: aiTokens.danger }}>{error}</Text> : null}
    {notice ? <Text accessibilityLiveRegion="polite" style={body}>{notice}</Text> : null}
    {busy ? <View style={{ paddingVertical: 16 }}>
      <ActivityIndicator accessibilityLabel={phase === 'sending' ? '正在送出並確認簽到' : '正在讀取點名'} />
      <Text style={body}>{phase === 'sending' ? '正在送出並確認簽到…' : '正在讀取點名…'}</Text>
    </View> : null}
    {snapshot?.sessions.length === 0 ? <Text style={body}>今天沒有點名紀錄。</Text> : null}
    {snapshot?.sessions.map((session) => {
      const canCheckIn = phase === 'ready' && session.canCheckIn && session.isOpen &&
        (session.method === 'number' || session.method === 'self_registration');
      return <View key={session.id} style={{ paddingVertical: 18, borderTopWidth: 1, borderTopColor: aiTokens.border }}>
        <Text accessibilityRole="header" style={{ ...body, fontWeight: '600', fontSize: 17 }}>{session.title}</Text>
        <Text style={body}>{statusLabels[session.status]}</Text>
        {session.startedAt ? <Text style={body}>{time(session.startedAt)}</Text> : null}
        {session.isOpen && session.endsAt ? <Text style={body}>{time(session.endsAt)} 截止</Text> : null}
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
          <AIButton label={`簽到：${session.title}`}
            disabled={session.method === 'number' && !/^\d{4}$/.test(codes[session.id] ?? '')}
            onPress={() => void checkIn(session)} />
        </View> : session.blockedReason ? <Text style={body}>{session.blockedReason}</Text> : null}
      </View>;
    })}
  </AICard>;
}
