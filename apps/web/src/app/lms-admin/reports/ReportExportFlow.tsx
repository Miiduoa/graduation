'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { Button, buttonClassName } from '@/components/ui/Button';
import { SummaryCard } from '@/components/ui/Summary';
import { StatusPill } from '@/components/ui/StatusPill';

export type ReportExportFormat = 'csv' | 'xlsx';

type Step =
  | { kind: 'idle' }
  | { kind: 'review'; format: ReportExportFormat }
  | { kind: 'busy'; format: ReportExportFormat }
  | { kind: 'queued'; format: ReportExportFormat }
  | { kind: 'failed'; format: ReportExportFormat; message: string };

const FORMAT_LABEL: Record<ReportExportFormat, string> = { csv: 'CSV', xlsx: 'XLSX' };

/**
 * R389–R392 建立背景匯出：確認內容 → 我已核對內容 → 加入匯出佇列 →
 * 伺服器接受後才顯示「匯出工作已排入」；失敗時保留選擇並提供查詢目前狀態。
 */
export function ReportExportFlow({
  courseTitle,
  reportLabel,
  disabled,
  enqueue,
}: {
  courseTitle: string;
  reportLabel: string;
  disabled?: boolean;
  enqueue: (format: ReportExportFormat) => Promise<void>;
}) {
  const [step, setStep] = useState<Step>({ kind: 'idle' });
  const [checked, setChecked] = useState(false);
  const running = useRef(false);

  const rows = (format: ReportExportFormat) => [
    { label: '課程', value: courseTitle || '全部課程' },
    { label: '報表類型', value: reportLabel },
    { label: '檔案格式', value: FORMAT_LABEL[format] },
  ];

  async function confirm(format: ReportExportFormat) {
    if (running.current || !checked) return;
    running.current = true;
    setStep({ kind: 'busy', format });
    try {
      await enqueue(format);
      setStep({ kind: 'queued', format });
    } catch (error) {
      setStep({
        kind: 'failed',
        format,
        message: error instanceof Error && error.message ? error.message : '匯出工作未確認建立。',
      });
    } finally {
      running.current = false;
    }
  }

  if (step.kind === 'idle') {
    return (
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {(['csv', 'xlsx'] as const).map((format) => (
          <Button
            key={format}
            type="button"
            variant="secondary"
            disabled={disabled}
            onClick={() => {
              setChecked(false);
              setStep({ kind: 'review', format });
            }}
          >
            背景匯出 {FORMAT_LABEL[format]}
          </Button>
        ))}
      </div>
    );
  }

  if (step.kind === 'queued') {
    return (
      <SummaryCard
        title="匯出工作已排入"
        headingLevel={3}
        titleAccessory={<StatusPill status="done" label="已排入" />}
        items={[...rows(step.format), { label: '處理狀態', value: '匯出工作已排入' }]}
      >
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Link className={buttonClassName({ variant: 'primary', size: 'action' })} href="/lms-admin/export-jobs">
            查看匯出進度
          </Link>
          <Button type="button" size="action" onClick={() => setStep({ kind: 'idle' })}>
            返回報表
          </Button>
        </div>
      </SummaryCard>
    );
  }

  if (step.kind === 'failed') {
    return (
      <section role="alert" aria-label="建立背景匯出未完成">
        <SummaryCard
          title="建立背景匯出未完成"
          headingLevel={3}
          titleAccessory={<StatusPill status="error" />}
          items={[
            ...rows(step.format),
            { label: '處理狀態', value: '資料未確認儲存，已保留本次填寫內容。', tone: 'danger' },
            { label: '錯誤', value: step.message, tone: 'danger' },
          ]}
        >
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Link className={buttonClassName({ variant: 'primary', size: 'action' })} href="/lms-admin/export-jobs">
              查詢目前狀態
            </Link>
            <Button
              type="button"
              size="action"
              onClick={() => {
                setChecked(false);
                setStep({ kind: 'review', format: step.format });
              }}
            >
              返回修改
            </Button>
          </div>
        </SummaryCard>
      </section>
    );
  }

  const busy = step.kind === 'busy';
  return (
    <section aria-label="確認建立背景匯出">
      <SummaryCard title="確認建立背景匯出" headingLevel={3} items={rows(step.format)}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 44 }}>
          <input
            type="checkbox"
            checked={checked}
            disabled={busy}
            onChange={(event) => setChecked(event.target.checked)}
          />
          我已核對內容
        </label>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button
            type="button"
            variant="primary"
            size="action"
            loading={busy}
            disabled={!checked || busy}
            onClick={() => void confirm(step.format)}
          >
            加入匯出佇列
          </Button>
          <Button type="button" size="action" disabled={busy} onClick={() => setStep({ kind: 'idle' })}>
            返回修改
          </Button>
        </div>
      </SummaryCard>
    </section>
  );
}
