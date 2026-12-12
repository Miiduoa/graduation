'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { StatusPill } from '@/components/ui/StatusPill';
import { SummaryCard } from '@/components/ui/Summary';

export type ClubDuesSaveResult = 'done' | 'failed';

/**
 * 更新社費紀錄（Figma R539D–R541D）：開關 → 儲存 → 伺服器回覆後才顯示「已更新」；
 * 未完成時保留這次填寫的值，可查詢目前狀態或返回修改。
 */
export function ClubDuesEditor({
  clubName,
  member,
  onSave,
  onRefresh,
  onClose,
}: {
  clubName: string;
  member: { id: string; name: string; duesPaid: boolean };
  onSave: (duesPaid: boolean) => Promise<ClubDuesSaveResult>;
  onRefresh: () => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(member.duesPaid);
  const [status, setStatus] = useState<'edit' | 'saving' | ClubDuesSaveResult>('edit');
  const identity = [
    { label: '社團', value: clubName },
    { label: '社員', value: member.name },
  ];

  if (status === 'done') {
    return (
      <section aria-label={`社費紀錄：${member.name}`} data-testid="club-dues-done">
        <SummaryCard
          title="社費紀錄已更新"
          headingLevel={3}
          titleAccessory={<StatusPill status="done" label="已更新" />}
          items={[
            ...identity,
            { label: '社費已繳', value: value ? '開啟' : '關閉' },
            { label: '處理狀態', value: '社費紀錄已更新' },
          ]}
        />
        <Button size="action" variant="secondary" onClick={onClose}>
          返回社員名單
        </Button>
      </section>
    );
  }

  const failed = status === 'failed';
  return (
    <section aria-label={`更新社費紀錄：${member.name}`} data-testid="club-dues-editor">
      <SummaryCard
        title={failed ? '更新社費紀錄未完成' : '更新社費紀錄'}
        headingLevel={3}
        titleAccessory={failed ? <StatusPill status="error" /> : undefined}
        items={
          failed
            ? [...identity, { label: '處理狀態', value: '資料未確認儲存，已保留本次填寫內容。', tone: 'warning' as const }]
            : identity
        }
      >
        <label style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 60 }}>
          <input
            type="checkbox"
            role="switch"
            checked={value}
            aria-checked={value}
            disabled={status === 'saving'}
            onChange={(event) => {
              setValue(event.target.checked);
              if (failed) setStatus('edit');
            }}
          />
          社費已繳
        </label>
        {failed ? (
          <p role="alert" style={{ margin: 0, color: 'var(--danger)' }}>
            這次變更未完成，請核對內容與目前狀態。
          </p>
        ) : null}
      </SummaryCard>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 16 }}>
        {failed ? (
          <>
            <Button size="action" variant="secondary" onClick={onRefresh}>
              查詢目前狀態
            </Button>
            <Button size="action" variant="primary" onClick={() => setStatus('edit')}>
              返回修改
            </Button>
          </>
        ) : (
          <>
            <Button size="action" variant="secondary" disabled={status === 'saving'} onClick={onClose}>
              取消
            </Button>
            <Button
              size="action"
              variant="primary"
              loading={status === 'saving'}
              disabled={status === 'saving' || value === member.duesPaid}
              onClick={async () => {
                setStatus('saving');
                setStatus(await onSave(value));
              }}
            >
              儲存社費狀態
            </Button>
          </>
        )}
      </div>
    </section>
  );
}
