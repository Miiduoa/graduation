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
import { Button, StatusPill, SummaryList } from '@/components/ui';
import styles from './settings.module.css';

export function AssignmentWatchEditor({ schoolId }: { schoolId: string }) {
  const scope = useLectureWatchScope();
  if (!scope || lectureWatchSchoolId(scope.schoolId) !== lectureWatchSchoolId(schoolId))
    return <p role="status">請登入 TronClass 並選擇校園，才能設定未繳作業提醒。</p>;
  return <ScopedAssignment key={JSON.stringify(scope)} scope={scope} />;
}

function ScopedAssignment({ scope }: { scope: LectureScope }) {
  const heading = useId();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [stopped, setStopped] = useState(false);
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
        setStopped(!next);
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
  const hint = `${heading}-hint`;
  const failed = message !== '' && enabled === null;
  const items = [
    { label: '提醒範圍', value: '明天截止且未繳交的課程作業' },
    {
      label: '留意明天未繳作業',
      value:
        enabled === null ? (
          '—'
        ) : (
          <StatusPill label={enabled ? '開啟' : '關閉'} tone={enabled ? 'brand' : 'neutral'} />
        ),
    },
  ];
  return (
    <section aria-labelledby={heading} aria-describedby={hint} className={styles.topicConfirm}>
      <h3 id={heading} className={styles.groupHeading}>
        {failed
          ? '作業提醒尚未更新'
          : enabled
            ? '未繳作業提醒已啟用'
            : stopped
              ? '未繳作業提醒已停止'
              : '明天未繳作業提醒'}
      </h3>
      <span id={hint} className={styles.srOnly}>
        nuni
        會檢查這個校園中你修課的站內作業，截止日在台北時間明天且尚未繳交時，會在通知匣提醒。手機關閉
        App 後若要收到系統通知，請啟用作業通知及裝置推播。
      </span>
      {!failed && <SummaryList items={items} />}
      {enabled !== null && (
        <Button
          variant={enabled ? 'secondary' : 'primary'}
          size="action"
          disabled={busy}
          onClick={() => void save()}
        >
          {busy ? '正在確認變更…' : enabled ? '停止提醒' : stopped ? '重新啟用' : '確認啟用'}
        </Button>
      )}
      <p role="status">
        {message || (busy ? '正在儲存…' : enabled === null ? '正在讀取未繳作業提醒…' : '')}
      </p>
      {failed && (
        <Button variant="primary" size="action" onClick={() => setAttempt((a) => a + 1)}>
          重新讀取
        </Button>
      )}
    </section>
  );
}
