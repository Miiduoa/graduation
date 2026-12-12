'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { ReviewConfirm, WriteResult } from '@/components/ui/ConfirmedWrite';
import { Input } from '@/components/ui/Input';
import { EntryGroup } from '@/components/ui/EntryRow';
import { StatusPill } from '@/components/ui/StatusPill';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryList } from '@/components/ui/Summary';
import styles from './groups.module.css';

export type CourseGroup = {
  id: string;
  name: string;
  max_members: number | null;
  is_self_signup: boolean;
};

/** The two real calls this panel makes; injected so the page and tests share one flow. */
export type CourseGroupsApi = {
  list: (courseId: string) => Promise<CourseGroup[]>;
  autoAssign: (courseId: string, groupCount: number) => Promise<number>;
};

type Load =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'ready'; groups: CourseGroup[] };

type Step =
  | { kind: 'list' }
  | { kind: 'edit' }
  | { kind: 'review' }
  | { kind: 'submitting' }
  | { kind: 'done'; assigned: number }
  | { kind: 'failed' };

const TARGET = '目前課程成員';

export function CourseGroupsPanel({
  courseId,
  courseTitle,
  api,
}: {
  courseId: string;
  courseTitle: string;
  api: CourseGroupsApi;
}) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [revision, setRevision] = useState(0);
  const [step, setStep] = useState<Step>({ kind: 'list' });
  const [count, setCount] = useState('');
  const [countError, setCountError] = useState('');
  const inFlight = useRef(false);

  useEffect(() => {
    let live = true;
    setLoad({ kind: 'loading' });
    api.list(courseId).then(
      (groups) => live && setLoad({ kind: 'ready', groups }),
      () => live && setLoad({ kind: 'failed' }),
    );
    return () => {
      live = false;
    };
  }, [api, courseId, revision]);

  const reload = useCallback(() => setRevision((value) => value + 1), []);
  const groupCount = Number(count);
  const summary = [
    { label: '課程', value: courseTitle || '—' },
    { label: '目標組數', value: count || '—' },
    { label: '分派對象', value: TARGET },
  ];

  async function submit() {
    if (inFlight.current) return;
    inFlight.current = true;
    setStep({ kind: 'submitting' });
    try {
      const assigned = await api.autoAssign(courseId, groupCount);
      // Only a numeric server reply counts as a receipt.
      if (typeof assigned !== 'number' || !Number.isFinite(assigned)) throw new Error('no receipt');
      setStep({ kind: 'done', assigned });
      reload();
    } catch {
      setStep({ kind: 'failed' });
    } finally {
      inFlight.current = false;
    }
  }

  if (step.kind === 'review' || step.kind === 'submitting')
    return (
      <ReviewConfirm
        title="確認自動隨機分組"
        items={summary}
        confirmLabel="確認分組"
        busy={step.kind === 'submitting'}
        onConfirm={() => void submit()}
        onBack={() => setStep({ kind: 'edit' })}
      />
    );

  if (step.kind === 'done')
    return (
      <WriteResult
        kind="done"
        title="課程成員已分組"
        items={[
          ...summary,
          { label: '已分派人數', value: String(step.assigned) },
          { label: '處理狀態', value: '課程成員已分組' },
        ]}
        primary={{ label: '查看紀錄', onClick: () => setStep({ kind: 'list' }) }}
        secondary={{
          label: '返回工作台',
          onClick: () => {
            setCount('');
            setStep({ kind: 'list' });
          },
        }}
      />
    );

  if (step.kind === 'edit' || step.kind === 'failed')
    return (
      <div className={styles.stack}>
        {step.kind === 'failed' ? (
          <WriteResult
            kind="failed"
            title="自動隨機分組未完成"
            message="資料未確認儲存，已保留本次填寫內容。"
            primary={{
              label: '查詢目前狀態',
              onClick: () => {
                reload();
                setStep({ kind: 'list' });
              },
            }}
          />
        ) : (
          <h3 className={styles.title}>自動隨機分組</h3>
        )}
        <form
          className={styles.stack}
          onSubmit={(event) => {
            event.preventDefault();
            if (!Number.isInteger(groupCount) || groupCount < 1 || groupCount > 200) {
              setCountError('請輸入 1 到 200 之間的組數。');
              return;
            }
            setCountError('');
            setStep({ kind: 'review' });
          }}
        >
          <SummaryList items={[{ label: '課程', value: courseTitle || '—' }]} />
          <Input
            label="目標組數"
            inputSize="xl"
            inputMode="numeric"
            required
            value={count}
            error={countError || undefined}
            onChange={(event) => setCount(event.target.value.replace(/[^0-9]/g, ''))}
          />
          <SummaryList items={[{ label: '分派對象', value: TARGET }]} />
          <div className={styles.actions}>
            <Button type="submit" variant="primary" size="action" fullWidth>
              確認內容
            </Button>
            <Button
              type="button"
              size="action"
              fullWidth
              onClick={() => {
                setCountError('');
                setStep({ kind: 'list' });
              }}
            >
              {step.kind === 'failed' ? '返回修改' : '取消'}
            </Button>
          </div>
        </form>
      </div>
    );

  return (
    <div className={styles.stack}>
      <h3 className={styles.title}>課程小組</h3>
      {load.kind === 'loading' ? (
        <StatusView kind="loading" size="inline" title="正在讀取小組…" />
      ) : load.kind === 'failed' ? (
        <StatusView
          kind="error"
          size="compact"
          headingLevel={4}
          title="無法讀取課程小組"
          onRetry={reload}
        />
      ) : load.groups.length === 0 ? (
        <StatusView kind="empty" size="compact" headingLevel={4} title="這門課還沒有小組" />
      ) : (
        <EntryGroup label="課程小組">
          {load.groups.map((group) => (
            <div key={group.id} className={styles.groupRow}>
              <span className={styles.groupName}>{group.name}</span>
              <span className={styles.groupMeta}>
                {group.max_members === null ? '成員上限未設定' : `上限 ${group.max_members} 人`}
              </span>
              <StatusPill tone="success" label="已分組" />
            </div>
          ))}
        </EntryGroup>
      )}
      <Button
        variant="primary"
        size="action"
        fullWidth
        disabled={load.kind === 'loading'}
        onClick={() => setStep({ kind: 'edit' })}
      >
        自動隨機分組
      </Button>
    </div>
  );
}
