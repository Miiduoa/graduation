'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { attendanceSubmissionIssue } from '@campus/shared/src/attendanceReliability';
import {
  activeSessionSetKey,
  normalizeActiveSessionIds,
  type ActiveAttendanceSessionSummary,
  type ActiveAttendanceSessionsResult,
} from '@campus/shared/src/attendanceStartContract';
import QRCode from 'qrcode';
import { useAuth } from './AuthGuard';
import { SchoolAccountRequired } from './SchoolAccountRequired';
import { SiteShell } from './SiteShell';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { SummaryCard } from './ui/Summary';
import { EntryGroup, EntryRow } from './ui/EntryRow';
import { StatusPill } from './ui/StatusPill';
import { StateCard } from './ui/StateCard';
import { AttendanceQrScanner } from './AttendanceQrScanner';
import { AttendanceQrPresentation } from './AttendanceQrPresentation';
import { AttendanceCorrectionPanel } from './AttendanceCorrectionPanel';
import { AttendanceSyncStatus } from './AttendanceSyncStatus';
import { watchAttendanceLive, type AttendanceLiveState } from '@/lib/watchAttendanceLive';
import type { SchoolSearchParams } from '@/lib/pageContext';
import { useBrowsingSchoolPageContext } from '@/lib/useBrowsingSchoolPageContext';
import { useCourseTodayMeeting } from '@/lib/useCourseTodayMeeting';
import {
  SESSION_FOCUS_MISSING,
  landOnSession,
  parseSessionFocusId,
  resolveSessionFocus,
  sessionFocusElementId,
} from './classroom/sessionDeepLink';
import {
  attendanceCsv,
  attendanceError,
  endCourseAttendance,
  joinCourseAttendance,
  loadAttendanceCode,
  loadAttendanceRecords,
  loadCourseAttendance,
  listActiveAttendanceSessions,
  startCourseAttendance,
  ACTIVE_SESSIONS_CHANGED,
  isActiveSessionsChanged,
  studentAttendanceHeading,
  studentCheckInSession,
  watchCourseMembership,
  type AttendanceRecord,
  type AttendanceSession,
  type CourseAttendance as AttendanceData,
} from '@/lib/courseAttendance';
import { AttendanceMissingNotices } from './AttendanceMissingNotices';
import service from '@/app/servicePages.module.css';
import styles from './course-attendance.module.css';

function taipeiParts(value: string | null) {
  const millis = value ? Date.parse(value) : NaN;
  if (!Number.isFinite(millis)) return null;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(millis));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return { day: `${get('month')}/${get('day')}`, time: `${get('hour')}:${get('minute')}` };
}

function date(value: string | null) {
  return value
    ? new Date(value).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })
    : '時間尚未確認';
}

function activeSessionOwner(session: ActiveAttendanceSessionSummary) {
  if (session.own) return '你開啟的點名';
  // 需要修復的場次伺服器不回傳教師，不能推測是誰開的。
  if (session.teacherId === null) return '開啟的教師不明';
  return session.teacherName ?? '其他教師開啟的點名';
}

function activeSessionLabel(session: ActiveAttendanceSessionSummary) {
  const time = session.startedAt ? date(session.startedAt) : '開始時間不明';
  return session.title ? `${session.title} · ${time}` : time;
}

/** 伺服器回傳、開場時會一併結束的完整進行中場次。 */
function ActiveSessionList({
  sessions,
  onEnd,
  endingId,
}: {
  sessions: ActiveAttendanceSessionSummary[];
  onEnd?: (session: ActiveAttendanceSessionSummary) => void;
  endingId?: string | null;
}) {
  return (
    <ol className={styles.activeSessionList} aria-label="進行中的點名">
      {sessions.map((session) => (
        <li key={session.id}>
          <span>
            <strong>{activeSessionOwner(session)}</strong>
            <span>{activeSessionLabel(session)}</span>
            {session.status === 'needs-repair' ? (
              <span className={service.errorNotice}>紀錄需要修復</span>
            ) : null}
          </span>
          {onEnd && session.own && session.status === 'ok' ? (
            <Button
              disabled={!!endingId}
              aria-label={`結束 ${activeSessionLabel(session)} 的點名`}
              onClick={() => onEnd(session)}
            >
              {endingId === session.id ? '結束中…' : '結束這場'}
            </Button>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

function Session({
  session,
  courseId,
  courseName,
  uid,
  canReadRoster,
  canStart,
  checkInEnabled,
  reload,
  focused = false,
}: {
  session: AttendanceSession;
  courseId: string;
  courseName: string;
  uid: string;
  canReadRoster: boolean;
  canStart: boolean;
  checkInEnabled: boolean;
  reload: () => Promise<void>;
  focused?: boolean;
}) {
  const [token, setToken] = useState('');
  const [pending, setPending] = useState(false);
  const [teacherCode, setTeacherCode] = useState('');
  const [qr, setQr] = useState('');
  const qrGeneration = useRef(0);
  const hideCode = useCallback(() => {
    qrGeneration.current += 1;
    setTeacherCode('');
    setQr('');
  }, []);
  const [records, setRecords] = useState<AttendanceRecord[] | null>(null);
  const [rosterQuery, setRosterQuery] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const live = useRef(true);
  const [confirmedAt, setConfirmedAt] = useState<string | null>(null);
  // R071–R074: ending a session is confirmed first; the receipt only follows the server reply.
  const [endStep, setEndStep] = useState<'idle' | 'confirm' | 'ending' | 'done' | 'failed'>('idle');
  const [endChecked, setEndChecked] = useState(false);
  const [endFailure, setEndFailure] = useState('');
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const confirmed = session.ownStatus === 'absent' || session.ownStatus === 'excused'
    ? null : session.ownRecord?.checkedInAt ?? confirmedAt;
  const receiptStatusLine = !confirmed
    ? ''
    : session.ownRecord?.source === 'manual'
      ? `${session.ownStatus === 'late' ? '教師已補登遲到' : '教師已補登出席'} · 核定 ${date(session.ownRecord.correctedAt ?? confirmed)}`
      : `${session.ownStatus === 'late' ? '已記錄遲到' : '已簽到'} · ${date(confirmed)}`;
  useEffect(() => {
    if (!session.ownRecord) setConfirmedAt(null);
  }, [session.ownRecord]);
  const [clock, setClock] = useState<number | null>(null);
  const deadline = session.qrExpiresAt ? Date.parse(session.qrExpiresAt) : NaN;
  const remainingSeconds = Number.isFinite(deadline) && clock !== null
    ? Math.max(0, Math.ceil((deadline - clock) / 1000))
    : null;
  const expired = session.active && remainingSeconds === 0;
  const visibleRecords = records?.filter((row) =>
    [row.displayName, row.studentId, row.uid].some((value) =>
      value.toLocaleLowerCase().includes(rosterQuery.trim().toLocaleLowerCase()),
    ),
  ) ?? [];

  useEffect(() => {
    if (!session.active || (!canStart && !checkInEnabled)) return;
    const tick = () => setClock(Date.now());
    const initial = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 1000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [session.active, canStart, checkInEnabled]);

  useEffect(() => {
    // Invalidate pending reads too: returning from the background must not reveal a late QR.
    const visibility = () => { if (document.visibilityState !== 'visible') hideCode(); };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', hideCode);
    window.addEventListener('offline', hideCode);
    return () => {
      qrGeneration.current += 1;
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', hideCode);
      window.removeEventListener('offline', hideCode);
    };
  }, [hideCode, session.active, canStart]);

  useEffect(() => {
    if (!teacherCode) return;
    const ttl = Number.isFinite(deadline) ? Math.max(0, deadline - Date.now()) : 0;
    const timer = window.setTimeout(hideCode, ttl);
    return () => window.clearTimeout(timer);
  }, [teacherCode, deadline, hideCode]);

  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (reason) {
      if (live.current) {
        setError(attendanceError(reason));
        setRecords(null);
        setTeacherCode('');
        setQr('');
      }
    } finally {
      lock.current = false;
      if (live.current) setBusy(false);
    }
  }
  async function showCode() {
    const request = ++qrGeneration.current;
    const code = await loadAttendanceCode(courseId, session.id);
    if (!Number.isFinite(deadline) || deadline <= Date.now()) {
      throw Object.assign(new Error('簽到期限已結束'), { code: 'functions/deadline-exceeded' });
    }
    if (!live.current || request !== qrGeneration.current || navigator.onLine === false) return;
    const image = await QRCode.toDataURL(
      JSON.stringify({ groupId: courseId, sessionId: session.id, qrToken: code }),
      { width: 768, margin: 4, errorCorrectionLevel: 'M' },
    );
    if (live.current && request === qrGeneration.current && Boolean(navigator.onLine) &&
        document.visibilityState === 'visible' && Date.now() < deadline) {
      setTeacherCode(code);
      setQr(image);
    }
  }
  const endRows = [
    { label: '課程', value: courseName },
    { label: '開場時間', value: date(session.startedAt) },
  ];
  function askToEnd() {
    setEndChecked(false);
    setEndFailure('');
    setEndStep('confirm');
  }
  async function endSession() {
    if (lock.current || !endChecked) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    setEndStep('ending');
    try {
      await endCourseAttendance(courseId, session.id);
      if (!live.current) return;
      hideCode();
      setEndStep('done');
      await reload();
    } catch (reason) {
      if (live.current) {
        setEndFailure(attendanceError(reason));
        setEndStep('failed');
      }
    } finally {
      lock.current = false;
      if (live.current) setBusy(false);
    }
  }
  async function checkEnd() {
    await reload();
    if (live.current) setEndStep('idle');
  }
  async function openRoster() {
    await run(async () => {
      const next = await loadAttendanceRecords(courseId, session.id);
      if (live.current) setRecords(next);
    });
  }
  function download() {
    if (!records || visibleRecords.length === 0) return;
    const url = URL.createObjectURL(
      new Blob([attendanceCsv(visibleRecords)], { type: 'text/csv;charset=utf-8' }),
    );
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `attendance-${session.id}.csv`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <article
      id={sessionFocusElementId(session.id)}
      className={styles.session}
      data-session-focused={focused ? 'true' : undefined}
      tabIndex={focused ? -1 : undefined}
      aria-current={focused ? 'true' : undefined}
    >
      <div className={styles.sessionHeading}>
        <div>
          <p className={styles.label}>{studentAttendanceHeading(courseName, session.active)}</p>
          <h3>{date(session.startedAt)}</h3>
          <span className={session.active ? styles.activeTag : styles.endedTag}>
            {session.active ? (expired ? '簽到期限已到' : '點名進行中') : '已結束'}
          </span>
        </div>
        {canReadRoster && (
          <p className={styles.count}>
            <strong>{session.attendeeCount}</strong> 人已簽到
          </p>
        )}
      </div>
      {session.active && (
        <p className={styles.detail}>
          簽到期限：{date(session.qrExpiresAt)}
          {remainingSeconds !== null && !expired && (canStart || checkInEnabled)
            ? ` · 剩餘 ${Math.floor(remainingSeconds / 60)} 分 ${String(remainingSeconds % 60).padStart(2, '0')} 秒`
            : null}
          {expired ? ' · 期限已過，請由老師重新開啟' : null}
        </p>
      )}
      {confirmed && !canReadRoster && (
        <SummaryCard
          title={session.ownRecord?.source === 'manual' ? '教師已補登出席' : '簽到完成'}
          headingLevel={4}
          className={styles.receipt}
          items={[
            { label: '場次', value: taipeiParts(session.startedAt)?.day ?? '—' },
            { label: '簽到時間', value: taipeiParts(session.ownRecord?.correctedAt ?? confirmed)?.time ?? '—' },
            { label: '出席狀態', value: session.ownStatus === 'late' ? '已記錄遲到' : '已出席' },
          ]}
        >
          <p role="status" className={styles.srOnly}>
            {receiptStatusLine}
          </p>
          <EntryGroup label="出席">
            <EntryRow name="回到課程" href={`/course/${encodeURIComponent(courseId)}`} />
            <EntryRow name="出席紀錄" href="#attendance-history" />
          </EntryGroup>
        </SummaryCard>
      )}
      {confirmed && canReadRoster && (
        <p role="status" className={styles.confirmed}>
          {receiptStatusLine}
        </p>
      )}
      {!canReadRoster &&
        !confirmed &&
        (session.ownStatus === 'absent' ? (
          <p role="status" className={styles.detail}>
            教師已登記本次缺席。如需更正，請聯絡授課教師。
          </p>
        ) : session.ownStatus === 'excused' ? (
          <p role="status" className={styles.detail}>
            <span className={styles.srOnly}>本次課堂已登記請假。</span>
            <StatusPill label="已登記請假" tone="neutral" />{' '}
            <Link href="/requests" className={styles.inlineLink}>查看請假進度</Link>
          </p>
        ) : session.active && checkInEnabled ? (
          <form
            className={styles.form}
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                let result;
                setPending(true);
                try {
                  result = await joinCourseAttendance(courseId, session.id, token);
                } catch (reason) {
                  if (!live.current) return;
                  const issue = attendanceSubmissionIssue(reason);
                  setPending(issue.pending);
                  if (issue.rescan) setToken('');
                  setError(issue.message);
                  return;
                }
                if (!live.current) return;
                setPending(false);
                setConfirmedAt(result.checkedInAt);
                setToken('');
                await reload();
              });
            }}
          >
            {pending && <p role="status" className={styles.detail}>待確認 · 尚未收到簽到收據</p>}
            <h4 className={styles.codeHeading}>輸入點名碼</h4>
            <AttendanceQrScanner
              groupId={courseId}
              sessionId={session.id}
              disabled={busy || expired}
              onToken={(value) => { setToken(value); setPending(false); setError(''); }}
            />
            <Input
              id={`code-${session.id}`}
              label="教師提供的簽到碼"
              placeholder="請輸入教師提供的簽到碼"
              value={token}
              onChange={(event) => { setToken(event.target.value); setPending(false); }}
              required
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={512}
              disabled={busy}
            />
            <Button type="submit" variant="primary" size="action" className={styles.submit} disabled={busy || !token.trim()}>
              {busy ? '確認中…' : pending ? '再確認簽到' : '確認簽到'}
            </Button>
          </form>
        ) : (
          <p className={styles.detail}>
            <StatusPill label="尚未簽到" tone="warning" />{' '}
            <Link
              href={`/appeals?course=${encodeURIComponent(courseName)}&category=attendance&sessionId=${encodeURIComponent(session.id)}${session.startedAt ? `&sessionDate=${encodeURIComponent(session.startedAt)}` : ''}`}
              className={styles.inlineLink}
            >
              提出出席申訴
            </Link>
          </p>
        ))}
      <div className={styles.actions}>
        {canStart && session.active && (
          <Button variant="outline" disabled={busy} onClick={() => void run(showCode)}>
            顯示簽到碼
          </Button>
        )}
        {canReadRoster && (
          <Button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const next = await loadAttendanceRecords(courseId, session.id);
                if (live.current) setRecords(next);
              })
            }
          >
            {records ? '更新簽到名單' : '查看簽到名單'}
          </Button>
        )}
        {canStart && session.active && session.teacherId === uid && endStep === 'idle' && (
          <Button variant="danger" disabled={busy} onClick={askToEnd}>
            結束點名
          </Button>
        )}
      </div>
      {canStart && session.teacherId === uid && expired && endStep === 'idle' && (
        <StateCard
          kind="info"
          headingLevel={3}
          title="本次簽到碼已到期"
          rows={[
            { label: '課程', value: courseName },
            { label: '開場時間', value: date(session.startedAt) },
            { label: '簽到碼狀態', value: '已超過 10 分鐘有效期' },
          ]}
          primaryAction={
            canReadRoster
              ? { label: '查看本場名冊', onClick: () => void openRoster(), disabled: busy }
              : undefined
          }
          secondaryAction={{ label: '結束本場點名', onClick: askToEnd, disabled: busy }}
        />
      )}
      {(endStep === 'confirm' || endStep === 'ending') && (
        <StateCard
          kind={endStep === 'ending' ? 'pending' : 'confirm'}
          headingLevel={3}
          title="確認結束本次點名"
          rows={endRows}
          primaryAction={{
            label: endStep === 'ending' ? '結束中…' : '結束點名',
            onClick: () => void endSession(),
            disabled: !endChecked || endStep === 'ending',
          }}
          secondaryAction={{
            label: '返回修改',
            onClick: () => setEndStep('idle'),
            disabled: endStep === 'ending',
          }}
        >
          <label className={styles.confirmCheck}>
            <input
              type="checkbox"
              checked={endChecked}
              disabled={endStep === 'ending'}
              onChange={(event) => setEndChecked(event.target.checked)}
            />
            我已核對內容
          </label>
        </StateCard>
      )}
      {endStep === 'done' && (
        <StateCard
          kind="done"
          headingLevel={3}
          title="本次點名已結束"
          rows={[...endRows, { label: '處理狀態', value: '本次點名已結束' }]}
          primaryAction={
            canReadRoster
              ? { label: '核對名冊', onClick: () => void openRoster(), disabled: busy }
              : undefined
          }
          secondaryAction={{ label: '關閉', onClick: () => setEndStep('idle') }}
        />
      )}
      {endStep === 'failed' && (
        <StateCard
          kind="error"
          headingLevel={3}
          title="結束本次點名未完成"
          message={endFailure}
          rows={[...endRows, { label: '處理狀態', value: '尚未確認結束' }]}
          primaryAction={{ label: '查詢目前狀態', onClick: () => void checkEnd() }}
          secondaryAction={{ label: '返回修改', onClick: askToEnd }}
        />
      )}
      {canStart && (
        <AttendanceCorrectionPanel
          courseId={courseId}
          sessionId={session.id}
          active={session.active}
          onUpdated={async () => {
            await reload();
            const latest = await loadAttendanceRecords(courseId, session.id);
            if (live.current) {
              setRecords(latest);
              setRosterQuery('');
            }
          }}
        />
      )}
      {teacherCode && session.active && !expired && (
        <div className={styles.codePanel}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr} width={260} height={260} alt="本次課堂簽到 QR Code" />
          <div>
            <p>請向這堂課的學生出示。</p>
            <code>{teacherCode}</code>
            <Button
              variant="outline"
              onClick={() =>
                void run(async () => {
                  await navigator.clipboard.writeText(teacherCode);
                  if (live.current) setNotice('簽到碼已複製。');
                })
              }
            >
              複製簽到碼
            </Button>
            <AttendanceQrPresentation
              image={qr} courseName={courseName} expiresAt={session.qrExpiresAt}
              remainingSeconds={remainingSeconds} attendeeCount={session.attendeeCount}
              onHideCode={hideCode}
            />
            <Button type="button" variant="outline" onClick={hideCode}>隱藏簽到碼</Button>
            <p className={styles.detail}>簽到碼過期後，請結束本次點名，再開啟新的點名。</p>
          </div>
        </div>
      )}
      {records && (
        <div className={styles.roster}>
          <div className={styles.sessionHeading}>
            <h4>已確認的簽到紀錄</h4>
            <Button disabled={!visibleRecords.length} onClick={download}>
              匯出目前名單
            </Button>
          </div>
          {records.length > 0 && (
            <div className={styles.rosterSearch}>
              <label htmlFor={`roster-search-${session.id}`}>搜尋簽到學生</label>
              <input
                id={`roster-search-${session.id}`}
                type="search"
                value={rosterQuery}
                onChange={(event) => setRosterQuery(event.target.value)}
                placeholder="輸入姓名、學號或帳號"
                autoComplete="off"
              />
              <span>{visibleRecords.length} / {records.length} 筆</span>
            </div>
          )}
          {records.length ? (
            <>
              <p className={styles.detail}>
                顯示最近 {records.length} 筆紀錄，最多 200 筆。未簽到不會自動計為缺席。
              </p>
              <ul>
                {visibleRecords.map((row) => (
                  <li key={row.uid}>
                    <span>
                      <strong>{row.displayName || row.studentId || row.uid}</strong>
                      {row.displayName && <small>{row.studentId || row.uid}</small>}
                      <small>
                        {row.status === 'late' ? '遲到' : '出席'}
                        {row.source === 'manual'
                          ? ' · 教師補登'
                          : row.source === 'qr'
                            ? ' · QR 簽到'
                            : ' · 已核實'}
                      </small>
                    </span>
                    <time>
                      {row.source === 'manual' ? '教師核定：' : '紀錄時間：'}
                      {date(row.source === 'manual' ? row.correctedAt ?? row.checkedInAt : row.checkedInAt)}
                    </time>
                  </li>
                ))}
              </ul>
              {visibleRecords.length === 0 && (
                <p className={styles.detail}>沒有符合搜尋條件的學生。</p>
              )}
            </>
          ) : (
            <p>目前還沒有人簽到。</p>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className={service.errorNotice}>
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className={styles.confirmed}>
          {notice}
        </p>
      )}
    </article>
  );
}

function Workspace({
  courseId,
  uid,
  focusSessionId,
}: {
  courseId: string;
  uid: string;
  focusSessionId: string | null;
}) {
  const [data, setData] = useState<AttendanceData | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [notice, setNotice] = useState('');
  // R067–R069, R614, R615: start receipt, start failure and replacing another active session.
  const [startResult, setStartResult] = useState<
    | { kind: 'done'; sessionId: string; active: boolean }
    | { kind: 'failed'; message: string }
    | { kind: 'changed' }
    | null
  >(null);
  // 伺服器回傳的完整進行中場次（含點名頁看不到的舊版或較早場次）。教師確認的是這一整組；
  // 確認後畫面上的進行中場次有變就作廢，需重新取得並確認。
  const [review, setReview] = useState<
    | { kind: 'confirm'; sessions: ActiveAttendanceSessionSummary[]; visibleKey: string }
    | { kind: 'blocked'; summary: ActiveAttendanceSessionsResult }
    | null
  >(null);
  const [endingId, setEndingId] = useState<string | null>(null);
  const activeKeyRef = useRef('');
  // 重送沿用同一組識別碼與確認過的場次；新的確認一定換新識別碼。
  const pendingStart = useRef<{ requestId: string; expected: string[] } | null>(null);
  const generation = useRef(0);
  const mounted = useRef(true);
  const startLock = useRef(false);
  const [accessAttempt, setAccessAttempt] = useState(0);
  const [liveAttempt, setLiveAttempt] = useState(0);
  const [accessGeneration, setAccessGeneration] = useState(0);
  const [liveState, setLiveState] = useState<AttendanceLiveState>('connecting');
  const [historyFilter, setHistoryFilter] = useState<'all' | 'active' | 'ended'>('all');
  const permission = useRef<string | null>(null);
  const permissionVersion = useRef(0);
  const focusedOnce = useRef('');
  const reload = useCallback(async () => {
    if (!permission.current) return;
    const request = ++generation.current;
    setLoading(true);
    setError('');
    try {
      const next = await loadCourseAttendance(courseId, uid);
      if (request === generation.current && mounted.current) setData(next);
    } catch {
      if (request === generation.current && mounted.current) {
        setData(null);
        setLiveState('connecting');
        setError('無法讀取點名紀錄。請確認連線與課程資格後重試。');
      }
    } finally {
      if (request === generation.current && mounted.current) setLoading(false);
    }
  }, [courseId, uid]);
  useEffect(() => {
    mounted.current = true;
    let previous: string | null | undefined;
    const stop = watchCourseMembership(courseId, uid, (role) => {
      if (!mounted.current || role === previous) return;
      previous = role;
      permission.current = role;
      permissionVersion.current += 1;
      setAccessGeneration((value) => value + 1);
      generation.current += 1;
      setData(null);
      setLiveState('connecting');
      setNotice('');
      if (role) void reload();
      else {
        setLoading(false);
        setError('無法確認目前的課程資格。連線恢復後會重新確認；若資格已變更，請聯絡授課教師。');
      }
    });
    return () => {
      mounted.current = false;
      generation.current += 1;
      stop();
    };
  }, [courseId, uid, reload, accessAttempt]);
  const canListen = data !== null;
  const rosterAccess = data?.canReadRoster ?? false;
  useEffect(() => {
    if (!canListen) return;
    let active = true;
    const access = permissionVersion.current;
    const stop = watchAttendanceLive({
      courseId, uid, canReadRoster: rosterAccess,
      onState: (state) => {
        if (active && mounted.current && permission.current && access === permissionVersion.current) setLiveState(state);
      },
      onSessions: (sessions) => {
        if (!active || !mounted.current || !permission.current || access !== permissionVersion.current) return;
        // 訂閱已收到更新時，較早開始的手動查詢不能把畫面退回舊場次。
        generation.current += 1;
        setLoading(false);
        setData((previous) => previous ? { ...previous, sessions } : previous);
      },
    });
    return () => { active = false; stop(); };
  }, [courseId, uid, canListen, rosterAccess, liveAttempt, accessGeneration]);
  async function start(expectedActive: readonly string[]) {
    if (startLock.current || !permission.current || liveState !== 'live') return;
    const access = permissionVersion.current;
    const expected = normalizeActiveSessionIds(expectedActive);
    startLock.current = true;
    setStarting(true);
    setError('');
    setNotice('');
    setStartResult(null);
    if (
      !pendingStart.current ||
      activeSessionSetKey(pendingStart.current.expected) !== activeSessionSetKey(expected)
    ) {
      pendingStart.current = { requestId: crypto.randomUUID(), expected };
    }
    const attempt = pendingStart.current;
    try {
      const result = await startCourseAttendance(courseId, attempt.requestId, attempt.expected);
      if (!mounted.current || access !== permissionVersion.current) return;
      pendingStart.current = null;
      setStartResult({ kind: 'done', sessionId: result.sessionId, active: result.active });
      await reload();
    } catch (reason) {
      // 伺服器比對場次不一致時沒有寫入，這組識別碼不再沿用；其他失敗保留給重送，避免開出兩場。
      if (isActiveSessionsChanged(reason)) {
        if (pendingStart.current === attempt) pendingStart.current = null;
        if (mounted.current && access === permissionVersion.current) {
          setStartResult({ kind: 'changed' });
          void reload();
        }
      } else if (mounted.current && access === permissionVersion.current)
        setStartResult({ kind: 'failed', message: attendanceError(reason) });
    } finally {
      startLock.current = false;
      if (mounted.current) {
        setStarting(false);
        // The replace confirmation stays up (as 處理中) until the server answers.
        setReview(null);
      }
    }
  }
  /** 開場前先向伺服器取得完整進行中場次；沒有就直接開始，有就列出整組讓教師確認。 */
  async function reviewActive() {
    if (startLock.current || !permission.current || liveState !== 'live') return;
    const access = permissionVersion.current;
    startLock.current = true;
    setStarting(true);
    setError('');
    setNotice('');
    setStartResult(null);
    setReview(null);
    let summary: ActiveAttendanceSessionsResult;
    try {
      summary = await listActiveAttendanceSessions(courseId);
    } catch (reason) {
      startLock.current = false;
      if (mounted.current) setStarting(false);
      if (mounted.current && access === permissionVersion.current)
        setStartResult({ kind: 'failed', message: attendanceError(reason) });
      return;
    }
    startLock.current = false;
    if (!mounted.current) return;
    setStarting(false);
    if (access !== permissionVersion.current) return;
    if (summary.blocked) setReview({ kind: 'blocked', summary });
    else if (summary.sessions.length === 0) void start([]);
    else setReview({ kind: 'confirm', sessions: summary.sessions, visibleKey: activeKeyRef.current });
  }
  /** 無法自動結束時，教師可以逐一結束自己開啟的場次，再重新開啟點名。 */
  async function endFromReview(session: ActiveAttendanceSessionSummary) {
    if (endingId || startLock.current) return;
    const access = permissionVersion.current;
    setEndingId(session.id);
    setError('');
    try {
      await endCourseAttendance(courseId, session.id);
      const summary = await listActiveAttendanceSessions(courseId);
      if (!mounted.current || access !== permissionVersion.current) return;
      if (summary.blocked) setReview({ kind: 'blocked', summary });
      else {
        setReview(null);
        setNotice('已結束這場點名，可以重新開啟點名');
      }
    } catch (reason) {
      if (mounted.current && access === permissionVersion.current) setError(attendanceError(reason));
    } finally {
      if (mounted.current) setEndingId(null);
    }
  }
  const sessionFocus = resolveSessionFocus(
    (data?.sessions ?? []).map((session) => session.id),
    focusSessionId,
  );
  const effectiveHistoryFilter =
    focusSessionId && sessionFocus.found ? 'all' : historyFilter;
  useEffect(() => {
    if (!focusSessionId || !sessionFocus.found) return;
    if (focusedOnce.current === focusSessionId) return;
    const frame = window.requestAnimationFrame(() => {
      if (landOnSession(focusSessionId)) focusedOnce.current = focusSessionId;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focusSessionId, sessionFocus.found, data?.sessions]);
  const visibleSessions = data?.sessions.filter(
    (session) =>
      (data.canReadRoster ||
        !session.active ||
        session.id === studentCheckInSession(data.sessions)?.id) &&
      (effectiveHistoryFilter === 'all' ||
        (effectiveHistoryFilter === 'active' ? session.active : !session.active)) &&
      (!focusSessionId ||
        session.id === focusSessionId ||
        !data.sessions.some((row) => row.id === focusSessionId)),
  ) ?? [];
  const meeting = useCourseTodayMeeting(courseId, data?.courseName ?? '');
  const ownActive = data?.sessions.find((session) => session.active && session.teacherId === uid);
  const otherActive = data?.sessions.find((session) => session.active && session.teacherId !== uid);
  const activeIds = normalizeActiveSessionIds(
    (data?.sessions ?? []).filter((session) => session.active).map((session) => session.id),
  );
  const activeKey = activeSessionSetKey(activeIds);
  useEffect(() => {
    activeKeyRef.current = activeKey;
  }, [activeKey]);
  const reviewVisibleKey = review?.kind === 'confirm' ? review.visibleKey : null;
  useEffect(() => {
    if (reviewVisibleKey === null || reviewVisibleKey === activeKey || startLock.current) return;
    // 確認後進行中場次有變：作廢這次確認，不讓舊確認結束另一個場次。
    setReview(null);
    setStartResult({ kind: 'changed' });
  }, [activeKey, reviewVisibleKey]);
  const viewerRole = data?.canStart ? 'teacher' : 'student';
  return (
    <>
      <div className={styles.workspaceHeading}>
        <div>
          <h2>{data?.courseName ?? '課堂出席'}</h2>
        </div>
        <Button
          disabled={loading || starting}
          onClick={() => {
            setLiveAttempt((attempt) => attempt + 1);
            if (permission.current) void reload();
            else setAccessAttempt((attempt) => attempt + 1);
          }}
        >
          {loading ? '讀取中…' : '更新紀錄'}
        </Button>
      </div>
      {error && (
        <p role="alert" className={service.errorNotice}>
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className={styles.confirmed}>
          {notice}
        </p>
      )}
      {loading && !data && (
        <p role="status" className={service.loading}>
          讀取點名紀錄…
        </p>
      )}
      {data && <AttendanceSyncStatus state={liveState} teacher={data.canReadRoster} />}
      {data && !loading && sessionFocus.missing ? (
        <p role="status" className={service.errorNotice}>
          {SESSION_FOCUS_MISSING}
        </p>
      ) : null}
      {data && liveState === 'live' && (
        <>
          <AttendanceMissingNotices
            courseId={courseId}
            courseName={data.courseName}
            viewerRole={viewerRole}
            sessions={data.sessions}
            meeting={meeting}
          />
          {data.canStart && (
            <section className={styles.startPanel} aria-labelledby="attendance-start-heading">
              <div>
                <h2 id="attendance-start-heading">開啟這堂課的點名</h2>
              </div>
              <Button
                variant="primary"
                disabled={starting || loading || !!ownActive}
                aria-describedby={otherActive && !ownActive ? 'attendance-replace-hint' : undefined}
                onClick={() => void reviewActive()}
              >
                {starting ? '開啟中…' : '開啟點名'}
              </Button>
              {otherActive && !ownActive ? (
                <span id="attendance-replace-hint" hidden>
                  這堂課已有進行中的點名，開啟新場次會先結束舊場。
                </span>
              ) : null}
            </section>
          )}
          {data.canStart && (
            <div className={styles.startStates}>
              {ownActive && startResult?.kind !== 'done' ? (
                <StateCard
                  kind="info"
                  title="已有你開啟的點名"
                  rows={[
                    { label: '課程', value: data.courseName },
                    { label: '進行中場次', value: date(ownActive.startedAt) },
                  ]}
                  primaryAction={{
                    label: '回到進行中的點名',
                    onClick: () => landOnSession(ownActive.id),
                  }}
                />
              ) : null}
              {review?.kind === 'confirm' ? (
                <StateCard
                  kind={starting ? 'pending' : 'confirm'}
                  title="確認結束舊場並開始點名"
                  rows={[
                    { label: '課程', value: data.courseName },
                    { label: '將結束的點名', value: `${review.sessions.length} 場` },
                  ]}
                  primaryAction={{
                    label: starting ? '開啟中…' : `結束 ${review.sessions.length} 場並開始`,
                    onClick: () => void start(review.sessions.map((session) => session.id)),
                    disabled: starting,
                  }}
                  secondaryAction={{
                    label: '取消',
                    onClick: () => setReview(null),
                    disabled: starting,
                  }}
                >
                  <ActiveSessionList sessions={review.sessions} />
                </StateCard>
              ) : null}
              {review?.kind === 'blocked' ? (
                <StateCard
                  kind="error"
                  title={
                    review.summary.blocked === 'too-many'
                      ? `進行中的點名超過 ${review.summary.limit} 場`
                      : '有進行中的點名紀錄需要修復'
                  }
                  message={
                    review.summary.blocked === 'too-many'
                      ? '請先逐一結束後再開啟點名。'
                      : '請聯絡管理員修復標示的場次後再開啟點名。'
                  }
                  rows={[
                    { label: '課程', value: data.courseName },
                    {
                      label: '進行中的點名',
                      value: `${review.summary.complete ? '' : '至少 '}${review.summary.total} 場`,
                    },
                    { label: '處理狀態', value: '尚未開始，原場次未變更' },
                  ]}
                  primaryAction={{
                    label: '重新查詢',
                    onClick: () => void reviewActive(),
                    disabled: starting || !!endingId,
                  }}
                  secondaryAction={{
                    label: '關閉',
                    onClick: () => setReview(null),
                    disabled: !!endingId,
                  }}
                >
                  <ActiveSessionList
                    sessions={review.summary.sessions}
                    onEnd={(session) => void endFromReview(session)}
                    endingId={endingId}
                  />
                </StateCard>
              ) : null}
              {startResult?.kind === 'changed' ? (
                <StateCard
                  kind="error"
                  title={ACTIVE_SESSIONS_CHANGED}
                  rows={[
                    { label: '課程', value: data.courseName },
                    { label: '處理狀態', value: '尚未開始，原場次未變更' },
                  ]}
                  primaryAction={{
                    label: '重新確認',
                    onClick: () => void reviewActive(),
                    disabled: loading || starting || !!ownActive,
                  }}
                />
              ) : null}
              {startResult?.kind === 'failed' ? (
                <StateCard
                  kind="error"
                  title="開始課堂點名未完成"
                  message={startResult.message}
                  rows={[
                    { label: '課程', value: data.courseName },
                    { label: '處理狀態', value: '尚未確認開始' },
                  ]}
                  primaryAction={{
                    label: '查詢目前狀態',
                    onClick: () => {
                      setStartResult(null);
                      void reload();
                    },
                    disabled: loading,
                  }}
                />
              ) : null}
              {startResult?.kind === 'done' ? (
                <StateCard
                  kind="done"
                  title={startResult.active ? '點名已開始' : '本次點名已結束'}
                  rows={[
                    { label: '課程', value: data.courseName },
                    {
                      label: '處理狀態',
                      value: startResult.active ? '點名已開始' : '本次點名已結束',
                    },
                  ]}
                  primaryAction={
                    startResult.active
                      ? {
                          label: '前往本次點名',
                          onClick: () => landOnSession(startResult.sessionId),
                        }
                      : undefined
                  }
                  secondaryAction={{ label: '關閉', onClick: () => setStartResult(null) }}
                />
              ) : null}
            </div>
          )}
          <div className={styles.historyHeading}>
            <div>
              <h2 id="attendance-history" className={styles.history}>點名紀錄</h2>
            </div>
            <div className={styles.filters} role="group" aria-label="篩選點名紀錄">
              {([
                ['all', '全部'],
                ['active', '進行中'],
                ['ended', '已結束'],
              ] as const).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={effectiveHistoryFilter === value}
                  onClick={() => setHistoryFilter(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {visibleSessions.length ? (
            visibleSessions.map((session) => (
              <Session
                key={`${session.id}:${data.canStart}:${data.canReadRoster}`}
                session={session}
                courseId={courseId}
                courseName={data.courseName}
                uid={uid}
                canStart={data.canStart}
                canReadRoster={data.canReadRoster}
                checkInEnabled={studentCheckInSession(data.sessions)?.id === session.id}
                reload={reload}
                focused={session.id === focusSessionId}
              />
            ))
          ) : (
            <div className={styles.empty}>
              <h3>{data.sessions.length ? '沒有符合條件的點名' : '還沒有點名紀錄'}</h3>
            </div>
          )}
        </>
      )}
    </>
  );
}
export function CourseAttendance({
  courseId,
  audience = 'student',
  searchParams,
}: {
  courseId: string;
  audience?: 'student' | 'teacher';
  searchParams?: SchoolSearchParams;
}) {
  const { user, loading } = useAuth();
  const query = useSearchParams();
  const fromProps = searchParams && typeof searchParams === 'object' && 'sessionId' in searchParams
    ? (searchParams as { sessionId?: string | string[] }).sessionId
    : null;
  const focusSessionId =
    parseSessionFocusId(query?.get('sessionId')) ||
    parseSessionFocusId(Array.isArray(fromProps) ? fromProps[0] : fromProps);
  const { schoolSearch } = useBrowsingSchoolPageContext(searchParams);
  const path = `${audience === 'teacher' ? '/teacher' : ''}/course/${encodeURIComponent(courseId)}`;
  const attendanceQuery = (() => {
    const params = new URLSearchParams(
      schoolSearch.startsWith('?') ? schoolSearch.slice(1) : schoolSearch,
    );
    if (focusSessionId) params.set('sessionId', focusSessionId);
    const text = params.toString();
    return text ? `?${text}` : '';
  })();
  return (
    <SiteShell title={audience === 'teacher' ? '點名管理' : '課堂點名'}>
      <nav className={styles.navigation} aria-label="課程導覽">
        <Link href={`${path}${schoolSearch}`}>
          <span aria-hidden="true">←</span>
          {audience === 'teacher' ? '回課程工作台' : '回課程內容'}
        </Link>
      </nav>
      <div className={styles.workspace}>
        {loading ? (
          <p role="status" className={service.loading}>
            確認登入狀態…
          </p>
        ) : user ? (
          <Workspace
            key={`${user.uid}:${courseId}:${focusSessionId ?? ''}`}
            uid={user.uid}
            courseId={courseId}
            focusSessionId={focusSessionId}
          />
        ) : (
          <SchoolAccountRequired
            returnUrl={`${path}/attendance${attendanceQuery}`}
          />
        )}
      </div>
    </SiteShell>
  );
}
