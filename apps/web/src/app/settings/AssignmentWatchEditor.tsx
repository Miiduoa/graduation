'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { lectureWatchSchoolId } from '@campus/shared/src/lectureWatch';
import { useLectureWatchScope } from '@/components/LectureWatchBridge';
import {
  ASSIGNMENT_WATCH_CHANGE,
  changeAssignmentRule,
  readAssignmentRule,
  type LectureScope,
} from '@/lib/lectureWatch';
import styles from './settings.module.css';

export function AssignmentWatchEditor({ schoolId }: { schoolId: string }) {
  const scope = useLectureWatchScope();
  if (!scope || lectureWatchSchoolId(scope.schoolId) !== lectureWatchSchoolId(schoolId))
    return <p>請登入 TronClass 並選擇校園，才能設定未繳作業提醒。</p>;
  return <ScopedAssignment key={JSON.stringify(scope)} scope={scope} />;
}

function ScopedAssignment({ scope }: { scope: LectureScope }) {
  const heading = useId();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const alive = useRef(false);
  const writing = useRef(false);
  const revision = useRef(0);
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (writing.current) return;
      const ticket = ++revision.current;
      const active = () => !cancelled && alive.current && ticket === revision.current;
      try {
        const saved = await readAssignmentRule(scope, active);
        if (active()) {
          setEnabled(saved);
          setMessage('');
        }
      } catch {
        if (active()) {
          setEnabled(null);
          setMessage('目前讀不到作業提醒，請重新讀取。');
        }
      }
    };
    void load();
    window.addEventListener(ASSIGNMENT_WATCH_CHANGE, load);
    return () => {
      cancelled = true;
      window.removeEventListener(ASSIGNMENT_WATCH_CHANGE, load);
    };
  }, [scope, attempt]);
  async function save() {
    if (writing.current || enabled === null) return;
    writing.current = true;
    setBusy(true);
    setMessage('');
    ++revision.current;
    try {
      const next = await changeAssignmentRule(scope, !enabled, () => alive.current);
      if (alive.current) {
        setEnabled(next);
        setMessage(next ? '伺服器已儲存未繳作業提醒。' : '已停止未繳作業提醒。');
      }
    } catch {
      if (alive.current) {
        setEnabled(null);
        setMessage('未能確認作業提醒設定，請重新讀取。');
      }
    } finally {
      writing.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return (
    <section aria-labelledby={heading}>
      <h3 id={heading} className={styles.groupHeading}>
        明天到期而且還沒交的作業
      </h3>
      <p className={styles.groupNote}>
        nuni
        會檢查這個校園中你修課的站內作業。截止日在台北時間明天、尚未繳交時，會在通知匣提醒。手機關閉
        App 後若要收到系統通知，請啟用作業通知及裝置推播。
      </p>
      {enabled !== null && (
        <>
          <p>{enabled ? '未繳作業提醒已啟用。' : '尚未啟用未繳作業提醒。'}</p>
          <button className="btn" type="button" disabled={busy} onClick={() => void save()}>
            {enabled ? '停止未繳作業提醒' : '確認啟用未繳作業提醒'}
          </button>
        </>
      )}
      <p role="status">
        {message || (busy ? '正在儲存…' : enabled === null ? '正在讀取未繳作業提醒…' : '')}
      </p>
      {message && enabled === null && (
        <button className="btn" type="button" onClick={() => setAttempt((a) => a + 1)}>
          重新讀取作業提醒
        </button>
      )}
    </section>
  );
}
