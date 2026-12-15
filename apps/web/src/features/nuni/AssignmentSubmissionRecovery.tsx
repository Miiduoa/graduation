'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { formatTaipeiDateTime } from '@campus/shared/src/taipeiTime';
import { Button } from '@/components/ui/Button';
import type { AssistantSubmissionJournalEntry } from '@/lib/assistantSubmissionJournal';
import type { AssignmentSubmissionRecovery as Recovery } from './useAssignmentSubmissionRecovery';
import styles from './AssignmentSubmissionRecovery.module.css';

function RecoveryEntry({
  entry,
  recovery,
  title,
}: {
  entry: AssistantSubmissionJournalEntry;
  recovery: Recovery;
  title: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const state = recovery.outcomes[entry.card.mutationId];
  const pending = recovery.pending !== null;
  function back() {
    setExpanded(false);
    window.requestAnimationFrame(() => trigger.current?.focus());
  }
  return (
    <section className={styles.card} aria-label={expanded ? '核對原繳交操作' : '待核對的原操作'}>
      {expanded && <h4>核對原繳交操作</h4>}
      <p className={styles.title}>{title}</p>
      <p className={styles.warning}>{expanded ? '繳交結果尚未確認' : '有待核對的原操作'}</p>
      {!expanded ? (
        <Button ref={trigger} variant="primary" fullWidth onClick={() => setExpanded(true)}>
          核對原操作
        </Button>
      ) : (
        <>
          <p>請核對原操作，不要再次送出。</p>
          {entry.status === 'verified' && !state && (
            <p role="status">這筆原操作曾核對成功，請先確認目前紀錄。</p>
          )}
          {state && <p role={state.phase === 'checking' ? 'status' : 'alert'}>{state.message}</p>}
          <Button
            variant="primary"
            fullWidth
            disabled={pending}
            onClick={() => void recovery.reconcile(entry)}
          >
            {recovery.pending === entry.card.mutationId ? '正在核對原操作…' : '重新核對原操作'}
          </Button>
          {state?.phase === 'revoked' && (
            <Link
              className={styles.link}
              href={`/ai-assistant?schoolId=${encodeURIComponent(entry.card.schoolId)}`}
            >
              返回助理核對
            </Link>
          )}
          <Button variant="outline" fullWidth onClick={back}>
            查看這份作業紀錄
          </Button>
        </>
      )}
    </section>
  );
}

export function AssignmentSubmissionRecovery({
  recovery,
  title,
  workspaceId,
  assignmentId,
}: {
  recovery: Recovery;
  title: string;
  workspaceId: string;
  assignmentId: string;
}) {
  if (!recovery.ready) return <p role="status">正在確認原操作紀錄…</p>;
  return (
    <div className={styles.root}>
      {recovery.error && (
        <section className={styles.card} aria-label="作業核對紀錄無法讀取">
          <p role="alert">{recovery.error}</p>
          <Button variant="outline" fullWidth onClick={() => recovery.refresh()}>
            重新讀取核對紀錄
          </Button>
        </section>
      )}
      {recovery.otherSchools.length > 0 && (
        <section className={styles.card} aria-label="原校園有待核對操作">
          <p className={styles.warning}>有待核對的原操作</p>
          <p>這份作業的原操作在其他校園，請回原校園核對。</p>
          {recovery.otherSchools.map((schoolId, index) => (
            <Link
              key={schoolId}
              className={styles.link}
              href={`/classroom/course/${encodeURIComponent(workspaceId)}?campus=${encodeURIComponent(schoolId)}#assignment-${encodeURIComponent(assignmentId)}`}
            >
              {recovery.otherSchools.length === 1 ? '回原校園核對' : `回原校園核對（${index + 1}）`}
            </Link>
          ))}
        </section>
      )}
      {recovery.entries.map((entry) => (
        <RecoveryEntry
          key={entry.card.mutationId}
          entry={entry}
          recovery={recovery}
          title={title}
        />
      ))}
      {recovery.completed.map((receipt) => (
        <section key={receipt.mutationId} className={styles.card} aria-label="原操作核對回執">
          <h4>原文與繳交紀錄已核對</h4>
          <p role="status">已更新這份作業的繳交紀錄</p>
          <time dateTime={receipt.submittedAt}>
            繳交時間：{formatTaipeiDateTime(receipt.submittedAt, { seconds: true })}
          </time>
          <time dateTime={receipt.verifiedAt}>
            核對時間：{formatTaipeiDateTime(receipt.verifiedAt, { seconds: true })}
          </time>
        </section>
      ))}
    </div>
  );
}
