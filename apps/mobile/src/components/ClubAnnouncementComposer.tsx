/**
 * 發布社團公告 (Figma R550–R553): edit → 確認發布社團公告 → 社團公告已發布
 * after the club portal answers, or 發布社團公告未完成 with the draft kept.
 * The operation id is reused while the content is unchanged so a retry cannot
 * post twice.
 */
import React, { useRef, useState } from 'react';
import { View } from 'react-native';
import { ActionButton, FieldInput, FieldTextarea, SummaryCard } from '../ui/kit';
import {
  WriteConfirmPanel,
  WriteResultPanel,
  isPermissionFailure,
  isUncertainFailure,
  type WriteOutcome,
} from './WriteStepPanels';

export function ClubAnnouncementComposer({
  schoolName,
  clubName,
  disabled,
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

  const rows = [
    { label: '學校', value: schoolName || '—' },
    { label: '社團', value: clubName || '—' },
    { label: '公告標題', value: title.trim() || '—' },
    { label: '公告內容', value: body.trim() || '—' },
  ];

  const send = async () => {
    const key = JSON.stringify([title.trim(), body.trim()]);
    if (!operation.current || operation.current.key !== key)
      operation.current = {
        key,
        id: `club-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`,
      };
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
  };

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
        rows={rows}
        onBack={() => (outcome.kind === 'done' ? reset() : setStep('edit'))}
        onCheck={onRecheck}
        onDone={reset}
      />
    );
  }
  if (step === 'confirm') {
    return (
      <WriteConfirmPanel
        title="確認發布社團公告"
        rows={rows}
        confirmLabel="發布社團公告"
        busy={busy}
        onConfirm={() => void send()}
        onBack={() => setStep('edit')}
      />
    );
  }
  return (
    <View style={{ gap: 16 }} testID="club-announcement-edit">
      <SummaryCard title="發布社團公告" rows={rows.slice(0, 2)}>
        <FieldInput
          label="公告標題"
          value={title}
          onChangeText={setTitle}
          maxLength={120}
          error={fieldError && !title.trim() ? fieldError : undefined}
          testID="club-announcement-title"
        />
        <FieldTextarea
          label="公告內容"
          value={body}
          onChangeText={setBody}
          maxLength={10000}
          error={fieldError && title.trim() && !body.trim() ? fieldError : undefined}
          testID="club-announcement-body"
        />
      </SummaryCard>
      <ActionButton
        label="確認內容"
        disabled={disabled}
        onPress={() => {
          if (!title.trim() || !body.trim()) {
            setFieldError('請填寫公告標題與內容');
            return;
          }
          setFieldError('');
          setStep('confirm');
        }}
        testID="club-announcement-review"
      />
      <ActionButton label="取消" variant="ghost" disabled={disabled} onPress={reset} />
    </View>
  );
}
