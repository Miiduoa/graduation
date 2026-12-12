'use client';
import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { SummaryList } from '@/components/ui';
import { ClubScanner } from './ClubScanner';
import { callClubPortal } from './clubPortalService';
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
        remaining = remaining.filter((entry) => entry !== checkInCode);
        save(remaining);
      }
      setFailures(failed);
      setMessage(
        Object.keys(failed).length ? '部分簽到未完成，請重試或刪除失敗紀錄' : confirmedMessage,
      );
      if (confirmedMessage) onConfirmed();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : '尚未送出');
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
                  const next = [...new Set([...queue, code.trim()])];
                  try {
                    save(next);
                    setCode('');
                    if (navigator.onLine) void send(next);
                  } catch {
                    setMessage('無法暫存，請確認瀏覽器儲存空間');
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
          <p>{queue.length} 筆待送出</p>
          {queue.map(
            (entry, index) =>
              failures[entry] && (
                <div key={entry}>
                  <span>
                    第 {index + 1} 筆：{failures[entry]}
                  </span>
                  <button
                    className="btn"
                    disabled={busy || loadedKey !== key}
                    onClick={() => save(queue.filter((value) => value !== entry))}
                  >
                    刪除第 {index + 1} 筆失敗簽到
                  </button>
                </div>
              ),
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
              onClick={() => {
                if (window.confirm('確定清除尚未送出的簽到？')) save([]);
              }}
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
