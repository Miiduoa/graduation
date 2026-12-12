'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  ASSISTANT_TASK_LOG_PILL,
  assistantEventTimeLabel,
  splitAssistantTaskLog,
  type AssistantTaskLogItem,
} from '@campus/shared/src/assistantTaskLog';
import { useNuniSession } from '@/features/nuni/Session';
import { readAssistantExecutionJournal } from '@/lib/assistantExecutionJournal';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { buttonClassName } from '@/components/ui/Button';
import { StatusPill } from '@/components/ui/StatusPill';
import { StatusView } from '@/components/ui/StatusView';
import { TaskCard } from '@/components/ui/Rows';
import styles from './tasks.module.css';

type Read =
  | { kind: 'loading' }
  | { kind: 'ready'; items: AssistantTaskLogItem[] }
  | { kind: 'error' };

/**
 * 這個瀏覽器保留、尚未讀回結果的助理行程操作（lib/assistantExecutionJournal）。
 * 已核對的操作會從紀錄移除，所以這裡只有「處理中」；不跨裝置合併、不補資料。
 * 打開任務會回到對話，由原本的行程卡重新核對同一筆操作，不會重新建立。
 */
export function AssistantTaskLog() {
  const auth = useNuniSession();
  const search = useSearchParams();
  const campus = useCampusBrowseContext({
    schoolId: search?.get('schoolId') ?? undefined,
    campus: search?.get('campus') ?? undefined,
    school: search?.get('school') ?? undefined,
  });
  const session = auth.loading || auth.error || auth.pendingLogout ? null : auth.session;
  const schoolId = campus.status === 'ready' ? campus.schoolId : null;
  const accountId = session?.platformAccountId ?? '';
  const context = session?.context ?? '';
  const [read, setRead] = useState<Read>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!accountId || !context || !schoolId) return;
    try {
      const entries = readAssistantExecutionJournal({
        owner: 'platform:' + accountId,
        schoolId,
        context,
      });
      setRead({
        kind: 'ready',
        items: entries.map((entry) => ({
          id: entry.card.mutationId,
          kind: 'event',
          title: entry.card.args.title,
          // Kept only until its result is read back, so every entry still needs a check.
          status: 'needsCheck',
          statusLine: assistantEventTimeLabel(entry.card.args),
          updatedAt: entry.savedAt,
        })),
      });
    } catch {
      setRead({ kind: 'error' });
    }
  }, [accountId, context, schoolId, attempt]);

  if (auth.loading) return <StatusView kind="loading" title="正在確認登入狀態…" />;
  if (!session) {
    return (
      <StatusView
        kind="unavailable"
        title="登入後才能查看任務紀錄"
        action={{
          label: '前往登入',
          href: '/login?returnTo=' + encodeURIComponent('/ai-assistant/tasks'),
        }}
      />
    );
  }
  if (!schoolId) {
    return (
      <StatusView
        kind="unavailable"
        title="請先選擇學校"
        action={{ label: '返回對話', href: '/ai-assistant' }}
      />
    );
  }
  if (read.kind === 'loading') return <StatusView kind="loading" title="正在讀取任務紀錄…" />;
  if (read.kind === 'error') {
    return (
      <StatusView
        kind="error"
        title="無法讀取任務紀錄"
        retryLabel="重新讀取"
        onRetry={() => setAttempt((value) => value + 1)}
      />
    );
  }
  const { active } = splitAssistantTaskLog(read.items);
  return (
    <div className={styles.column}>
      <h2 className={styles.heading}>處理中</h2>
      {active.length ? (
        <ul className={styles.list} aria-label="處理中的任務">
          {active.map((item) => {
            const pill = ASSISTANT_TASK_LOG_PILL[item.status];
            return (
              <li key={item.id}>
                <TaskCard
                  title={item.title}
                  meta={item.statusLine}
                  status={pill ? <StatusPill status={pill.status} label={pill.label} /> : undefined}
                  href={'/ai-assistant?schoolId=' + encodeURIComponent(schoolId)}
                  ariaLabel={[item.title, pill?.label, item.statusLine, '回到對話核對']
                    .filter(Boolean)
                    .join('，')}
                />
              </li>
            );
          })}
        </ul>
      ) : (
        <StatusView kind="empty" title="目前沒有處理中的任務" />
      )}
      <div className={styles.actions}>
        <Link
          className={buttonClassName({ variant: 'default', size: 'action' })}
          href={'/ai-assistant?schoolId=' + encodeURIComponent(schoolId)}
        >
          返回對話
        </Link>
      </div>
    </div>
  );
}
