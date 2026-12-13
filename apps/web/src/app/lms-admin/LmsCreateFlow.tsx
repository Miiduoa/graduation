'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { SectionHeading } from '@/components/ui/Headings';
import { StatusPill } from '@/components/ui/StatusPill';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryCard } from '@/components/ui/Summary';
import styles from './LmsCreateFlow.module.css';

export type LmsCreateField = {
  key: string;
  label: string;
  type?: 'text' | 'url' | 'datetime-local' | 'select';
  required?: boolean;
  options?: readonly { value: string; label: string }[];
  initial?: string;
};

export type LmsCreateCopy = {
  /** 編輯時的標題，例：新增線上會議 */
  title: string;
  /** 伺服器確認後的標題，例：線上會議已建立 */
  doneTitle: string;
  /** 寫入未完成的標題，例：新增線上會議未完成 */
  failedTitle: string;
  submitLabel: string;
};

const WRITE_UNCONFIRMED = '資料未確認儲存，已保留本次填寫內容。';

/** `datetime-local` 的值（台灣時間）轉成含時區的 ISO 字串。 */
export function taipeiLocalToIso(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return '';
  return `${value}:00+08:00`;
}

export function lmsCreateMissingField(fields: readonly LmsCreateField[], values: Record<string, string>): string | null {
  const missing = fields.find((f) => f.required && !values[f.key]?.trim());
  if (missing) return `請填寫${missing.label}。`;
  const badUrl = fields.find((f) => f.type === 'url' && values[f.key]?.trim() && !/^https:\/\/\S+$/i.test(values[f.key].trim()));
  if (badUrl) return `${badUrl.label}需要以 https:// 開頭。`;
  return null;
}

function displayValue(field: LmsCreateField, value: string): string {
  if (!value) return '—';
  if (field.type === 'select') return field.options?.find((o) => o.value === value)?.label ?? value;
  if (field.type === 'datetime-local') return value.replace('T', ' ').replace(/-/g, '/');
  return value;
}

/**
 * 課程工具的「新增」流程：編輯 → 伺服器確認（R405/R436/R439）或未完成（R406/R437/R440）。
 * 只有寫入回傳沒有錯誤後才顯示已建立；失敗保留所有欄位。
 */
export function LmsCreateFlow({
  copy,
  courseTitle,
  fields,
  submit,
  onClose,
}: {
  copy: LmsCreateCopy;
  courseTitle: string;
  fields: readonly LmsCreateField[];
  /** Resolves with the server error message, or null when the row was saved. */
  submit: (values: Record<string, string>) => Promise<string | null>;
  /** Back to the list; the caller reloads it so the list shows the server state. */
  onClose: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.key, f.initial ?? ''])),
  );
  const [phase, setPhase] = useState<'editing' | 'done' | 'failed'>('editing');
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const invalid = lmsCreateMissingField(fields, values);

  async function save() {
    setTouched(true);
    if (busy || invalid) return;
    setBusy(true);
    try {
      const error = await submit(values);
      if (error) {
        setFailure(error);
        setPhase('failed');
      } else {
        setPhase('done');
      }
    } catch (error) {
      setFailure(error instanceof Error && error.message ? error.message : '這次變更未完成，請核對內容與目前狀態。');
      setPhase('failed');
    } finally {
      setBusy(false);
    }
  }

  const summary = [
    { label: '課程', value: courseTitle || '—' },
    ...fields.map((f) => ({ label: f.label, value: displayValue(f, values[f.key] ?? '') })),
  ];

  if (phase === 'done') {
    return (
      <div role="status" className={styles.flow}>
        <SummaryCard title={copy.doneTitle} headingLevel={3} titleAccessory={<StatusPill status="done" />} items={summary} />
        <div className={styles.actions}>
          <Button variant="primary" size="action" onClick={onClose}>
            返回列表
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form
      noValidate
      className={styles.flow}
      aria-label={phase === 'failed' ? copy.failedTitle : copy.title}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <SectionHeading title={phase === 'failed' ? copy.failedTitle : copy.title} headingLevel={3} />
      <SummaryCard as="div" items={[{ label: '課程', value: courseTitle || '—' }]} />
      {fields.map((field) =>
        field.type === 'select' ? (
          <Select
            key={field.key}
            label={field.required ? `${field.label} *` : field.label}
            inputSize="xl"
            value={values[field.key] ?? ''}
            options={[...(field.options ?? [])]}
            onChange={(event) => setValues((old) => ({ ...old, [field.key]: event.target.value }))}
          />
        ) : (
          <Input
            key={field.key}
            label={field.required ? `${field.label} *` : field.label}
            inputSize="xl"
            type={field.type ?? 'text'}
            value={values[field.key] ?? ''}
            aria-required={field.required}
            maxLength={field.type === 'url' ? 2000 : 200}
            onChange={(event) => setValues((old) => ({ ...old, [field.key]: event.target.value }))}
          />
        ),
      )}
      {touched && invalid ? (
        <p role="alert" className={styles.error}>
          {invalid}
        </p>
      ) : null}
      {phase === 'failed' ? (
        <StatusView
          kind="error"
          size="compact"
          headingLevel={4}
          title={copy.failedTitle}
          description={failure}
          details={[{ label: '處理狀態', value: WRITE_UNCONFIRMED, tone: 'danger' }]}
          retryLabel="查詢目前狀態"
          onRetry={onClose}
          secondaryAction={{ label: '返回修改', onClick: () => setPhase('editing') }}
        />
      ) : null}
      <div className={styles.actions}>
        <Button type="button" size="action" disabled={busy} onClick={onClose}>
          取消
        </Button>
        <Button type="submit" variant="primary" size="action" disabled={busy} loading={busy}>
          {copy.submitLabel}
        </Button>
      </div>
    </form>
  );
}
