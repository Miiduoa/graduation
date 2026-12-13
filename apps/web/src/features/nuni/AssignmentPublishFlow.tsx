'use client';

import { useRef, useState } from 'react';
import { NuniError, nuniErrorMessage, type NuniUnit } from '@campus/shared/src/nuni';
import { Button } from '@/components/ui/Button';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { SummaryCard, type SummaryItem } from '@/components/ui/Summary';
import { CourseUnitSelect } from './CourseUnitSelect';
import {
  WriteConfirmPanel,
  WriteResultPanel,
  isUncertainFailure,
  type WriteOutcome,
} from '@/components/writeSteps/WriteSteps';

export type AssignmentDraft = { title: string; instructions: string; unitId: string; dueAt: string };

/**
 * 發布課程作業 (Figma R028D–R031D): edit → 確認發布課程作業 (我已核對內容) →
 * 課程作業已發布 after the server answers, or 發布課程作業未完成 with the draft kept.
 * The idempotency key is kept for the same content, so retrying after an unknown
 * result cannot publish twice.
 */
export function AssignmentPublishFlow({
  courseTitle,
  units,
  publish,
  onRecheck,
}: {
  courseTitle: string;
  units: NuniUnit[] | null;
  publish(draft: AssignmentDraft, idempotencyKey: string): Promise<void>;
  onRecheck?(): void;
}) {
  const empty: AssignmentDraft = { title: '', instructions: '', unitId: '', dueAt: '' };
  const [draft, setDraft] = useState<AssignmentDraft>(empty);
  const [step, setStep] = useState<'edit' | 'confirm' | 'result'>('edit');
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<WriteOutcome | null>(null);
  const [fieldError, setFieldError] = useState('');
  const key = useRef<{ signature: string; value: string } | null>(null);

  const sortedUnits = [...(units ?? [])].sort(
    (a, b) => a.position - b.position || a.title.localeCompare(b.title, 'zh-TW'),
  );
  const unitTitle = draft.unitId
    ? (sortedUnits.find((unit) => unit.id === draft.unitId)?.title ?? '—')
    : '未分類';
  const items: SummaryItem[] = [
    { label: '課程', value: courseTitle || '—' },
    { label: '來源', value: 'nuni 課程' },
    { label: '作業標題', value: draft.title.trim() || '—' },
    { label: '作業內容', value: draft.instructions.trim() || '—' },
    { label: '章節', value: unitTitle },
    ...(draft.dueAt ? [{ label: '參考期限', value: draft.dueAt.replace('T', ' ') }] : []),
  ];
  const set = (patch: Partial<AssignmentDraft>) => setDraft((current) => ({ ...current, ...patch }));

  async function send() {
    const signature = JSON.stringify(draft);
    if (!key.current || key.current.signature !== signature)
      key.current = { signature, value: crypto.randomUUID() };
    setBusy(true);
    try {
      await publish(draft, key.current.value);
      key.current = null;
      setOutcome({ kind: 'done' });
    } catch (failure) {
      setOutcome(
        failure instanceof NuniError && failure.status === 403
          ? { kind: 'denied' }
          : isUncertainFailure(failure)
            ? { kind: 'failed', uncertain: true }
            : { kind: 'failed', message: nuniErrorMessage(failure) },
      );
    } finally {
      setBusy(false);
      setStep('result');
    }
  }

  const reset = () => {
    setDraft(empty);
    setOutcome(null);
    setStep('edit');
  };

  if (step === 'result' && outcome) {
    return (
      <WriteResultPanel
        outcome={outcome}
        doneTitle="課程作業已發布"
        failedTitle="發布課程作業未完成"
        uncertainTitle="尚未確認作業是否已發布"
        items={items}
        onBack={() => (outcome.kind === 'done' ? reset() : setStep('edit'))}
        onCheck={onRecheck}
        doneActions={[{ label: '返回工作台', onClick: reset }]}
      />
    );
  }
  if (step === 'confirm') {
    return (
      <WriteConfirmPanel
        title="確認發布課程作業"
        items={items}
        confirmLabel="發布作業"
        busy={busy}
        onConfirm={() => void send()}
        onBack={() => setStep('edit')}
      />
    );
  }
  return (
    <form
      aria-label="發布課程作業"
      style={{ display: 'grid', gap: 16 }}
      onSubmit={(event) => {
        event.preventDefault();
        if (!draft.title.trim() || !draft.instructions.trim()) {
          setFieldError('請填寫作業名稱與說明');
          return;
        }
        setFieldError('');
        setStep('confirm');
      }}
    >
      <SummaryCard title="發布課程作業" items={items.slice(0, 2)}>
        <Input
          label="作業名稱"
          inputSize="xl"
          required
          maxLength={160}
          value={draft.title}
          onChange={(event) => set({ title: event.target.value })}
          error={fieldError && !draft.title.trim() ? fieldError : undefined}
        />
        <Textarea
          label="作業說明"
          required
          maxLength={8000}
          value={draft.instructions}
          onChange={(event) => set({ instructions: event.target.value })}
          error={fieldError && draft.title.trim() && !draft.instructions.trim() ? fieldError : undefined}
        />
        {sortedUnits.length ? (
          <Select
            label="章節"
            inputSize="xl"
            value={draft.unitId}
            onChange={(event) => set({ unitId: event.target.value })}
            options={[
              { value: '', label: '未分類' },
              ...sortedUnits.map((unit) => ({ value: unit.id, label: unit.title })),
            ]}
          />
        ) : (
          <CourseUnitSelect units={units} />
        )}
        <Input
          label="參考期限"
          inputSize="xl"
          type="datetime-local"
          hint="參考期限不會自動停止收件。需要結束繳交時，請在作業內選擇「停止收件」。" // ui-copy-allow: risk cue kept from main; a due date does not close submissions
          value={draft.dueAt}
          onChange={(event) => set({ dueAt: event.target.value })}
        />
      </SummaryCard>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
        <Button type="submit" variant="primary" size="action">
          確認內容
        </Button>
        <Button type="button" variant="default" size="action" onClick={reset}>
          取消
        </Button>
      </div>
    </form>
  );
}
