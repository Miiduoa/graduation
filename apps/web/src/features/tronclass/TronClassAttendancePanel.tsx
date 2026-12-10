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

export function TronClassAttendancePanel(props: Props) {
  return <AttendanceSession key={`${props.revision}:${props.courseId}`} {...props} />;
}

function AttendanceSession({ client, revision, courseId, onConnectionChanged }: Props) {
  const headingId = useId();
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
    if (reason instanceof TronClassRequestError &&
      (isTronClassActorRevoked(reason.code) || reason.code === 'TRONCLASS_NOT_CONNECTED')) {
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
      if (!revoked(reason)) setError(tronClassErrorMessage(reason));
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
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a verified course selection starts its independent attendance read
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
        setError(tronClassErrorMessage(reason));
        setNotice('校方結果尚未確認，請重新查詢。');
        setPhase('unknown');
      }
    } finally {
      if (!controller.signal.aborted && run === generation.current) locked.current = false;
    }
  }

  const busy = phase === 'loading' || phase === 'sending';
  return <section className={styles.panel} aria-labelledby={headingId} aria-busy={busy}>
    <div className={styles.heading}>
      <h3 id={headingId}>TronClass 點名</h3>
      <Button variant="outline" disabled={busy} onClick={() => void refresh()}>
        {phase === 'unknown' ? '重新確認點名結果' : '重新整理點名'}
      </Button>
    </div>
    {error ? <p role="alert" className={styles.error}>{error}</p> : null}
    {notice ? <p role="status">{notice}</p> : null}
    {busy ? <p role="status">{phase === 'sending' ? '正在送出並確認簽到…' : '正在讀取點名…'}</p> : null}
    {snapshot?.sessions.length === 0 ? <p role="status">今天沒有點名紀錄。</p> : null}
    {snapshot ? <ul className={styles.sessions} aria-label="TronClass 點名紀錄">
      {snapshot.sessions.map((session) => {
        const canCheckIn = phase === 'ready' && session.canCheckIn && session.isOpen &&
          (session.method === 'number' || session.method === 'self_registration');
        return <li key={session.id} className={styles.session}>
          <div className={styles.heading}>
            <h4>{session.title}</h4>
            <span className={session.status === 'present' ? styles.present : undefined}>
              {statusLabels[session.status]}
            </span>
          </div>
          {session.startedAt ? <p>{tronClassTime(session.startedAt)}</p> : null}
          {session.isOpen && session.endsAt ? <p>{tronClassTime(session.endsAt)} 截止</p> : null}
          {canCheckIn ? <form className={styles.form} onSubmit={(event) => { event.preventDefault(); void checkIn(session); }}>
            {session.method === 'number' ? <Input label={`${session.title}的點名碼`} inputMode="numeric"
              autoComplete="off" pattern="[0-9]{4}" maxLength={4} placeholder="4 位數點名碼"
              value={codes[session.id] ?? ''} onChange={(event) => {
                const code = event.target.value.replace(/\D/g, '').slice(0, 4);
                setCodes((values) => ({ ...values, [session.id]: code }));
              }} /> : null}
            <Button type="submit" variant="primary"
              disabled={session.method === 'number' && !/^\d{4}$/.test(codes[session.id] ?? '')}
              aria-label={`簽到：${session.title}`}>簽到</Button>
          </form> : session.blockedReason ? <p>{session.blockedReason}</p> : null}
        </li>;
      })}
    </ul> : null}
  </section>;
}
