'use client';

import { useRef, useState } from 'react';
import { Button, Input, Textarea } from '@/components/ui';
import { SummaryCard, type SummaryItem } from '@/components/ui/Summary';
import {
  WriteConfirmPanel,
  WriteResultPanel,
  isPermissionFailure,
  isUncertainFailure,
  type WriteOutcome,
} from '@/components/writeSteps/WriteSteps';

/**
 * 發布社團公告 (Figma R550D–R553D): edit → 確認發布社團公告 (我已核對內容) →
 * 社團公告已發布 after the club portal answers, or 未完成 with the draft kept.
 * The same operation id is reused while the content is unchanged, so a retry after
 * an unknown result cannot post twice.
 */
export function ClubAnnouncementComposer({
  schoolName,
  clubName,
  disabled = false,
  publish,
  onRecheck,
}: {
  schoolName: string;
  clubName: string;
  disabled?: boolean;
  publish(input: { title: string; body: string; operationId: string }): Promise<void>;
  onRecheck?(): void;
}) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [step, setStep] = useState<'edit' | 'confirm' | 'result'>('edit');
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<WriteOutcome | null>(null);
  const [fieldError, setFieldError] = useState('');
  const operation = useRef<{ key: string; id: string } | null>(null);

  const items: SummaryItem[] = [
    { label: '學校', value: schoolName || '—' },
    { label: '社團', value: clubName || '—' },
    { label: '公告標題', value: title.trim() || '—' },
    { label: '公告內容', value: body.trim() || '—' },
  ];

  async function send() {
    const content = JSON.stringify([title.trim(), body.trim()]);
    if (!operation.current || operation.current.key !== content)
      operation.current = { key: content, id: crypto.randomUUID() };
    setBusy(true);
    try {
      await publish({ title: title.trim(), body: body.trim(), operationId: operation.current.id });
      operation.current = null;
      setOutcome({ kind: 'done' });
    } catch (failure) {
      setOutcome(
        isPermissionFailure(failure)
          ? { kind: 'denied' }
          : isUncertainFailure(failure)
            ? { kind: 'failed', uncertain: true }
            : { kind: 'failed', message: failure instanceof Error ? failure.message : undefined },
      );
    } finally {
      setBusy(false);
      setStep('result');
    }
  }

  const reset = () => {
    setTitle('');
    setBody('');
    setOutcome(null);
    setStep('edit');
  };

  if (step === 'result' && outcome) {
    return (
      <WriteResultPanel
        outcome={outcome}
        doneTitle="社團公告已發布"
        failedTitle="發布社團公告未完成"
        uncertainTitle="尚未確認公告是否已發布"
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
        title="確認發布社團公告"
        items={items}
        confirmLabel="發布社團公告"
        busy={busy}
        onConfirm={() => void send()}
        onBack={() => setStep('edit')}
      />
    );
  }

  return (
    <form
      aria-label="發布社團公告"
      onSubmit={(event) => {
        event.preventDefault();
        if (!title.trim() || !body.trim()) {
          setFieldError('請填寫公告標題與內容');
          return;
        }
        setFieldError('');
        setStep('confirm');
      }}
      style={{ display: 'grid', gap: 16 }}
    >
      <SummaryCard title="發布社團公告" items={items.slice(0, 2)}>
        <Input
          label="公告標題"
          inputSize="xl"
          required
          maxLength={120}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          error={fieldError && !title.trim() ? fieldError : undefined}
        />
        <Textarea
          label="公告內容"
          required
          maxLength={10000}
          value={body}
          onChange={(event) => setBody(event.target.value)}
          error={fieldError && title.trim() && !body.trim() ? fieldError : undefined}
        />
      </SummaryCard>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
        <Button type="submit" variant="primary" size="action" disabled={disabled}>
          確認內容
        </Button>
        <Button type="button" variant="default" size="action" onClick={reset} disabled={disabled}>
          取消
        </Button>
      </div>
    </form>
  );
}
