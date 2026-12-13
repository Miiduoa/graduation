'use client';
import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { SummaryList } from '@/components/ui';
import { ClubScanner } from './ClubScanner';
import { callClubPortal } from './clubPortalService';
import { ReviewConfirm, WriteResult } from '@/components/ui/ConfirmedWrite';
import { StatusPill } from '@/components/ui/StatusPill';
import { StatusView } from '@/components/ui/StatusView';

type Confirm = null | { kind: 'remove'; entry: string; index: number } | { kind: 'clear'; count: number };
type Outcome =
  | null
  | { kind: 'queued'; code: string }
  | { kind: 'storeFailed'; code: string }
  | { kind: 'synced'; count: number; message: string }
  | { kind: 'partial'; confirmed: number; failed: number }
  | { kind: 'sendFailed'; failed: number }
  | { kind: 'removed' }
  | { kind: 'removeFailed' }
  | { kind: 'cleared'; count: number }
  | { kind: 'clearFailed' };
export function ClubCheckIn({
  uid,
  schoolId,
  groupId,
  eventId,
  myCode,
  suffix,
  officer,
  acceptingCheckIns = true,
  onConfirmed,
}: {
  uid: string;
  schoolId: string;
  groupId: string;
  eventId: string;
  myCode?: string;
  suffix?: string;
  officer: boolean;
  acceptingCheckIns?: boolean;
  onConfirmed: () => void;
}) {
  const [qr, setQr] = useState(''),
    [expanded, setExpanded] = useState(false),
    [code, setCode] = useState(''),
    [queue, setQueue] = useState<string[]>([]),
    [failures, setFailures] = useState<Record<string, string>>({}),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false),
    [loadedKey, setLoadedKey] = useState<string | null>(null),
    [loadAttempt, setLoadAttempt] = useState(0),
    [confirm, setConfirm] = useState<Confirm>(null),
    [outcome, setOutcome] = useState<Outcome>(null),
    [hydrateFailed, setHydrateFailed] = useState(false);
  const ready = useRef<string | null>(null);
  const sending = useRef(false);
  const key = JSON.stringify(['club-check-in', uid, schoolId, groupId, eventId]);
  useEffect(() => {
    let current = true;
    if (myCode)
      void QRCode.toDataURL(myCode).then((url) => {
        if (current) setQr(url);
      });
    return () => {
      current = false;
    };
  }, [myCode]);
  useEffect(() => {
    ready.current = null;
    setLoadedKey(null);
    setQueue([]);
    setFailures({});
    setMessage('');
    setHydrateFailed(false);
    try {
      const saved = JSON.parse(localStorage.getItem(key) || '[]');
      if (!Array.isArray(saved)) throw new Error('Invalid queue');
      const entries = saved.filter((s) => typeof s === 'string');
      ready.current = key;
      setLoadedKey(key);
      setQueue(entries);
      if (officer && navigator.onLine && entries.length) void send(entries);
    } catch {
      setHydrateFailed(true);
      setMessage('無法讀取暫存，請重新讀取後再操作');
    }
  }, [key, loadAttempt]);
  function save(next: string[]) {
    if (ready.current !== key) return;
    localStorage.setItem(key, JSON.stringify(next));
    setQueue(next);
  }
  async function send(entries: string[]) {
    if (ready.current !== key || sending.current) return;
    sending.current = true;
    setBusy(true);
    let remaining = entries;
    let confirmedMessage = '';
    let confirmedCount = 0;
    try {
      const failed: Record<string, string> = {};
      for (const checkInCode of entries) {
        let result;
        try {
          result = await callClubPortal(uid, schoolId, {
            action: 'checkIn',
            groupId,
            eventId,
            checkInCode,
          });
        } catch (err) {
          failed[checkInCode] = err instanceof Error ? err.message : '尚未送出，請重試';
          setFailures({ ...failed });
          continue;
        }
        confirmedMessage = result.message || '簽到已由伺服器確認';
        confirmedCount += 1;
        remaining = remaining.filter((entry) => entry !== checkInCode);
        save(remaining);
      }
      setFailures(failed);
      const failedCount = Object.keys(failed).length;
      setOutcome(
        failedCount && confirmedCount
          ? { kind: 'partial', confirmed: confirmedCount, failed: failedCount }
          : failedCount
            ? { kind: 'sendFailed', failed: failedCount }
            : confirmedCount
              ? { kind: 'synced', count: confirmedCount, message: confirmedMessage }
              : null,
      );
      if (confirmedMessage) onConfirmed();
    } catch {
      setOutcome({ kind: 'sendFailed', failed: remaining.length });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    const sync = () => {
      if (queue.length) void send(queue);
    };
    window.addEventListener('online', sync);
    return () => window.removeEventListener('online', sync);
  });
  return (
    <div>
      {myCode && acceptingCheckIns && (
        <>
          <button className="btn" onClick={() => setExpanded(!expanded)}>
            我的簽到碼
          </button>
          {expanded && (
            <div>
              {qr && <img src={qr} width={256} height={256} alt="我的活動簽到 QR" />}
              <p style={{ fontSize: 34, fontFamily: 'monospace' }}>{suffix || '未提供學號'}</p>
            </div>
          )}
        </>
      )}
      {officer && (
        <details>
          <summary>{acceptingCheckIns ? '開始簽到' : '管理待送出簽到'}</summary>
          {loadedKey !== key && hydrateFailed && (
            <section aria-labelledby="club-checkin-unread">
              <h3 id="club-checkin-unread">待送出簽到尚未讀取</h3>
              <SummaryList
                items={[
                  { label: '本機暫存', value: '尚未讀取', tone: 'danger' },
                  { label: '掃描與輸入', value: '暫停' },
                ]}
              />
            </section>
          )}
          {loadedKey !== key && (
            <button className="btn" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>
              重新讀取暫存
            </button>
          )}
          {!acceptingCheckIns && (
            <StatusView
              kind="unavailable"
              size="inline"
              headingLevel={3}
              title="活動已停止現場簽到"
              details={[{ label: '狀態', value: '已結束' }]}
            />
          )}
          {acceptingCheckIns && (
            <>
              {loadedKey === key && (
                <ClubScanner
                  onCode={(value) => {
                    setCode(value);
                  }}
                />
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (ready.current !== key || !acceptingCheckIns) return;
                  const trimmed = code.trim();
                  const next = [...new Set([...queue, trimmed])];
                  try {
                    save(next);
                    setCode('');
                    if (navigator.onLine) void send(next);
                    else setOutcome({ kind: 'queued', code: trimmed });
                  } catch {
                    setOutcome({ kind: 'storeFailed', code: trimmed });
                  }
                }}
              >
                <label>
                  掃描器輸入 QR 或學號後四碼
                  <input value={code} onChange={(e) => setCode(e.target.value)} required />
                </label>
                <button className="btn" disabled={busy || loadedKey !== key}>
                  確認簽到
                </button>
              </form>
            </>
          )}
          {outcome && (
            <CheckInOutcome
              outcome={outcome}
              onDismiss={() => setOutcome(null)}
              onRetry={() => void send(queue)}
            />
          )}
          {confirm ? (
            <ReviewConfirm
              title={confirm.kind === 'remove' ? '確認移除失敗簽到紀錄' : '確認清除尚未送出簽到'}
              items={
                confirm.kind === 'remove'
                  ? [
                      {
                        label: '失敗紀錄',
                        value: `第 ${confirm.index + 1} 筆 · ${failures[confirm.entry] ?? '未完成'}`,
                      },
                      { label: '操作範圍', value: '僅移除本裝置尚未確認的資料' },
                    ]
                  : [
                      { label: '待送出紀錄', value: `${confirm.count} 筆` },
                      { label: '操作範圍', value: '這些紀錄尚未完成簽到' },
                    ]
              }
              confirmLabel={confirm.kind === 'remove' ? '移除此筆暫存' : '確認清除待送出紀錄'}
              confirmVariant="danger"
              disabled={busy || loadedKey !== key}
              onBack={() => setConfirm(null)}
              onConfirm={() => {
                const current = confirm;
                setConfirm(null);
                try {
                  if (current.kind === 'remove') {
                    save(queue.filter((value) => value !== current.entry));
                    setFailures(({ [current.entry]: _removed, ...rest }) => rest);
                    setOutcome({ kind: 'removed' });
                  } else {
                    save([]);
                    setFailures({});
                    setOutcome({ kind: 'cleared', count: current.count });
                  }
                } catch {
                  setOutcome(current.kind === 'remove' ? { kind: 'removeFailed' } : { kind: 'clearFailed' });
                }
              }}
            />
          ) : null}
          <h3>{queue.length} 筆待送出</h3>
          {queue.length > 0 && (
            <ul aria-label="待送出簽到" style={{ display: 'grid', gap: 8, padding: 0, listStyle: 'none' }}>
              {queue.map((entry, index) => (
                <li key={entry} style={{ display: 'grid', gap: 8 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <strong>第 {index + 1} 筆</strong>
                    <StatusPill
                      status={failures[entry] ? 'error' : 'pending'}
                      label={failures[entry] ? '待重試' : '待送出'}
                    />
                  </span>
                  {failures[entry] && (
                    <>
                      <span role="alert" style={{ color: 'var(--danger)' }}>
                        第 {index + 1} 筆：{failures[entry]}
                      </span>
                      <button
                        className="btn"
                        disabled={busy || loadedKey !== key}
                        onClick={() => setConfirm({ kind: 'remove', entry, index })}
                      >
                        刪除第 {index + 1} 筆失敗簽到
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
          <button
            className="btn"
            disabled={busy || loadedKey !== key || !queue.length}
            onClick={() => void send(queue)}
          >
            重送待送出簽到
          </button>
          {queue.length > 0 && (
            <button
              className="btn"
              disabled={busy || loadedKey !== key}
              onClick={() => setConfirm({ kind: 'clear', count: queue.length })}
            >
              清除待送出紀錄
            </button>
          )}
          <p role="status">{message}</p>
        </details>
      )}
    </div>
  );
}

function CheckInOutcome({
  outcome,
  onDismiss,
  onRetry,
}: {
  outcome: NonNullable<Outcome>;
  onDismiss: () => void;
  onRetry: () => void;
}) {
  const back = { label: '返回簽到', onClick: onDismiss };
  switch (outcome.kind) {
    case 'queued':
      return (
        <WriteResult
          kind="pending"
          title="簽到已暫存於此裝置"
          items={[
            { label: '簽到資料', value: outcome.code },
            { label: '狀態', value: '尚未送至伺服器' },
          ]}
          primary={{ label: '繼續掃描', onClick: onDismiss }}
        />
      );
    case 'storeFailed':
      return (
        <WriteResult
          kind="failed"
          title="無法保留離線簽到"
          message="無法暫存，請確認瀏覽器儲存空間"
          items={[
            { label: '本筆紀錄', value: outcome.code },
            { label: '狀態', value: '未暫存，也未完成簽到' },
          ]}
          primary={back}
        />
      );
    case 'synced':
      return (
        <WriteResult
          kind="done"
          title={outcome.count > 1 ? '待送出簽到已完成同步' : '簽到已由伺服器確認'}
          message={outcome.message}
          items={[{ label: '已確認', value: `${outcome.count} 筆` }]}
          primary={{ label: '繼續掃描下一位', onClick: onDismiss }}
        />
      );
    case 'partial':
      return (
        <WriteResult
          kind="pending"
          title="部分簽到尚未確認"
          items={[
            { label: '伺服器已確認', value: `${outcome.confirmed} 筆` },
            { label: '未完成', value: `${outcome.failed} 筆`, tone: 'danger' },
          ]}
          primary={{ label: '重試未完成紀錄', onClick: onRetry }}
          secondary={back}
        />
      );
    case 'sendFailed':
      return (
        <WriteResult
          kind="failed"
          title="重送待送出簽到未完成"
          message="資料未確認儲存，已保留待送出紀錄。"
          items={[{ label: '未完成', value: `${outcome.failed} 筆`, tone: 'danger' }]}
          primary={{ label: '查詢目前狀態', onClick: onRetry }}
          secondary={back}
        />
      );
    case 'removed':
      return <WriteResult kind="done" title="失敗簽到暫存已移除" primary={back} />;
    case 'removeFailed':
      return (
        <WriteResult
          kind="failed"
          title="移除失敗簽到紀錄未完成"
          message="無法更新暫存，請重試"
          primary={back}
        />
      );
    case 'cleared':
      return (
        <WriteResult
          kind="done"
          title="待送出暫存已清除"
          items={[{ label: '已清除', value: `${outcome.count} 筆` }]}
          primary={back}
        />
      );
    case 'clearFailed':
      return (
        <WriteResult
          kind="failed"
          title="清除尚未送出簽到未完成"
          message="無法更新暫存，請重試"
          primary={back}
        />
      );
  }
}
