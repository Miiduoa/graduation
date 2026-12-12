'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Input, StatusPill, StatusView } from '@/components/ui';
import { EntryGroup } from '@/components/ui/EntryRow';
import { SummaryCard, type SummaryItem } from '@/components/ui/Summary';
import {
  WRITE_FAILED_LINE,
  WriteConfirmPanel,
  WriteResultPanel,
  isPermissionFailure,
  type WriteOutcome,
} from '@/components/writeSteps/WriteSteps';
import { getBrowserSupabase } from '@/lib/supabase-browser';
import styles from './wave5.module.css';

/**
 * 課程徽章 (Figma R417D–R424D): list, 新增課程徽章 and 執行自動授予徽章.
 * Reads `course_badges`, inserts into it, and runs `maybe_auto_award_badges`.
 */
export type CourseBadge = {
  id: string;
  name: string;
  description: string;
  criteria: Record<string, unknown>;
};

type ListState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; badges: CourseBadge[] };

type Step =
  | { kind: 'list' }
  | { kind: 'create'; outcome?: WriteOutcome; busy?: boolean }
  | { kind: 'award-review' }
  | { kind: 'award-confirm'; busy?: boolean }
  | { kind: 'award-result'; outcome: WriteOutcome };

export function badgeThreshold(badge: Pick<CourseBadge, 'criteria'>): number | null {
  const value = badge.criteria?.min_weighted_percent;
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

export function parseThreshold(raw: string): { ok: true; value: number | null } | { ok: false } {
  const text = raw.trim();
  if (!text) return { ok: true, value: null };
  const value = Number(text);
  if (!Number.isFinite(value) || value <= 0 || value > 100) return { ok: false };
  return { ok: true, value };
}

function failureMessage(error: unknown): string {
  return error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
    ? error.message
    : WRITE_FAILED_LINE;
}

export function BadgesPanel({ courseId, courseTitle }: { courseId: string; courseTitle: string }) {
  const [list, setList] = useState<ListState>({ kind: 'loading' });
  const [step, setStep] = useState<Step>({ kind: 'list' });
  const [name, setName] = useState('');
  const [threshold, setThreshold] = useState('');
  const [fieldError, setFieldError] = useState('');
  const generation = useRef(0);

  const load = useCallback(async () => {
    const run = ++generation.current;
    setList({ kind: 'loading' });
    const { data, error } = await getBrowserSupabase()
      .from('course_badges')
      .select('id, name, description, criteria')
      .eq('course_id', courseId)
      .order('name');
    if (run !== generation.current) return;
    if (error) setList({ kind: 'error', message: error.message });
    else setList({ kind: 'ready', badges: (data ?? []) as CourseBadge[] });
  }, [courseId]);

  useEffect(() => {
    setStep({ kind: 'list' });
    void load();
  }, [load]);

  const badges = list.kind === 'ready' ? list.badges : [];
  const autoBadges = badges.filter((badge) => badgeThreshold(badge) !== null);

  const createItems: SummaryItem[] = [
    { label: '課程', value: courseTitle || '—' },
    { label: '徽章名稱', value: name.trim() || '—' },
    { label: '自動授予成績門檻', value: threshold.trim() || '—' },
    { label: '未填門檻時', value: '僅手動授予' },
  ];
  const awardItems: SummaryItem[] = [
    { label: '課程', value: courseTitle || '—' },
    {
      label: '徽章',
      value: autoBadges.length ? autoBadges.map((badge) => badge.name).join('、') : '—',
    },
    {
      label: '條件',
      value: autoBadges.length
        ? autoBadges.map((badge) => `加權成績至少 ${badgeThreshold(badge)}`).join('、')
        : '—',
    },
    { label: '重複授予', value: '已取得者略過' },
  ];

  async function createBadge() {
    const parsed = parseThreshold(threshold);
    if (!name.trim()) {
      setFieldError('請填寫徽章名稱');
      return;
    }
    if (!parsed.ok) {
      setFieldError('門檻請填 1 到 100 的數字');
      return;
    }
    setFieldError('');
    setStep({ kind: 'create', busy: true });
    const criteria: Record<string, unknown> = {};
    if (parsed.value !== null) criteria.min_weighted_percent = parsed.value;
    const { error } = await getBrowserSupabase()
      .from('course_badges')
      .insert({ course_id: courseId, name: name.trim(), description: '', criteria });
    if (error) {
      setStep({
        kind: 'create',
        outcome: isPermissionFailure(error) ? { kind: 'denied' } : { kind: 'failed', message: failureMessage(error) },
      });
      return;
    }
    setStep({ kind: 'create', outcome: { kind: 'done' } });
    void load();
  }

  async function runAward() {
    setStep({ kind: 'award-confirm', busy: true });
    const { data, error } = await getBrowserSupabase().rpc('maybe_auto_award_badges', {
      p_course_id: courseId,
    });
    if (error) {
      setStep({
        kind: 'award-result',
        outcome: isPermissionFailure(error) ? { kind: 'denied' } : { kind: 'failed', message: failureMessage(error) },
      });
      return;
    }
    const written = typeof data === 'number' ? data : 0;
    setStep({
      kind: 'award-result',
      outcome: { kind: 'done', items: [{ label: '本次授予', value: `${written} 筆` }] },
    });
    void load();
  }

  const backToList = () => {
    setStep({ kind: 'list' });
    setName('');
    setThreshold('');
    setFieldError('');
  };

  if (step.kind === 'create' && step.outcome) {
    return (
      <WriteResultPanel
        outcome={step.outcome}
        doneTitle="課程徽章已建立"
        failedTitle="新增課程徽章未完成"
        items={createItems.slice(0, 4)}
        onBack={() => (step.outcome?.kind === 'done' ? backToList() : setStep({ kind: 'create' }))}
        onCheck={() => {
          setStep({ kind: 'list' });
          void load();
        }}
        doneActions={[
          { label: '返回工作台', onClick: backToList },
          {
            label: '查看紀錄',
            onClick: () => {
              backToList();
              void load();
            },
          },
        ]}
      />
    );
  }

  if (step.kind === 'create') {
    return (
      <form
        className={styles.flow}
        onSubmit={(event) => {
          event.preventDefault();
          void createBadge();
        }}
      >
        <SummaryCard title="新增課程徽章" items={[{ label: '課程', value: courseTitle || '—' }]}>
          <Input
            label="徽章名稱"
            inputSize="xl"
            required
            maxLength={80}
            value={name}
            onChange={(event) => setName(event.target.value)}
            error={fieldError && !name.trim() ? fieldError : undefined}
          />
          <Input
            label="自動授予成績門檻"
            inputSize="xl"
            inputMode="decimal"
            value={threshold}
            onChange={(event) => setThreshold(event.target.value)}
            error={fieldError && name.trim() ? fieldError : undefined}
          />
          <SummaryCard as="div" items={[{ label: '未填門檻時', value: '僅手動授予' }]} />
        </SummaryCard>
        <div className={styles.actions}>
          <Button type="submit" variant="primary" size="action" loading={step.busy} disabled={step.busy}>
            建立徽章
          </Button>
          <Button type="button" variant="default" size="action" onClick={backToList} disabled={step.busy}>
            取消
          </Button>
        </div>
      </form>
    );
  }

  if (step.kind === 'award-review') {
    return (
      <div className={styles.flow}>
        <SummaryCard title="執行自動授予徽章" items={awardItems} />
        <div className={styles.actions}>
          <Button
            type="button"
            variant="primary"
            size="action"
            onClick={() => setStep({ kind: 'award-confirm' })}
          >
            確認內容
          </Button>
          <Button type="button" variant="default" size="action" onClick={backToList}>
            取消
          </Button>
        </div>
      </div>
    );
  }

  if (step.kind === 'award-confirm') {
    return (
      <WriteConfirmPanel
        title="確認執行自動授予徽章"
        items={awardItems}
        confirmLabel="確認授予"
        busy={step.busy}
        onConfirm={() => void runAward()}
        onBack={() => setStep({ kind: 'award-review' })}
      />
    );
  }

  if (step.kind === 'award-result') {
    return (
      <WriteResultPanel
        outcome={step.outcome}
        doneTitle="自動授予已完成"
        failedTitle="執行自動授予徽章未完成"
        items={awardItems}
        onBack={() => (step.outcome.kind === 'done' ? backToList() : setStep({ kind: 'award-review' }))}
        onCheck={() => {
          setStep({ kind: 'list' });
          void load();
        }}
        doneActions={[
          { label: '返回工作台', onClick: backToList },
          { label: '查看紀錄', onClick: backToList },
        ]}
      />
    );
  }

  return (
    <div className={styles.flow}>
      {list.kind === 'loading' ? (
        <StatusView kind="loading" title="正在讀取課程徽章" />
      ) : list.kind === 'error' ? (
        <StatusView
          kind="error"
          title="課程徽章讀取失敗"
          details={[{ label: '錯誤', value: list.message }]}
          onRetry={() => void load()}
        />
      ) : list.badges.length === 0 ? (
        <StatusView kind="empty" title="這門課尚未建立徽章" />
      ) : (
        <EntryGroup label="課程徽章">
          {list.badges.map((badge) => {
            const value = badgeThreshold(badge);
            return (
              <div key={badge.id} className={styles.badgeRow}>
                <span className={styles.badgeName}>{badge.name}</span>
                <StatusPill
                  tone={value !== null ? 'brand' : 'neutral'}
                  label={value !== null ? `自動授予 · 加權成績至少 ${value}` : '手動授予'}
                />
              </div>
            );
          })}
        </EntryGroup>
      )}
      <div className={styles.actions}>
        <Button type="button" variant="primary" size="action" onClick={() => setStep({ kind: 'create' })}>
          新增徽章
        </Button>
        <Button
          type="button"
          variant="default"
          size="action"
          disabled={list.kind !== 'ready' || autoBadges.length === 0}
          onClick={() => setStep({ kind: 'award-review' })}
        >
          執行自動授予
        </Button>
      </div>
    </div>
  );
}
