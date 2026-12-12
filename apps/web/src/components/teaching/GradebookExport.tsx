'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { ReviewConfirm, WriteResult } from '@/components/ui/ConfirmedWrite';
import type { TeacherGradebook } from '@/lib/teacherCourse';
import {
  GRADEBOOK_SOURCE,
  gradebookUnknownFields,
  teacherGradebookCsv,
  teacherGradebookFilename,
} from '@/lib/teacherGradebookExport';

type Step = 'idle' | 'review' | 'done' | 'failed';

/** Produces the CSV from the rows on screen. Throws when the browser cannot create the file. */
function download(gradebook: TeacherGradebook) {
  const blob = new Blob([teacherGradebookCsv(gradebook)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = teacherGradebookFilename(gradebook.course.id);
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    // Keep the object URL alive until the browser has started the download.
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

/**
 * 匯出學期成績: review → file produced (receipt) or not produced (failed).
 * Mount with `key={course.id}` so a course switch never carries a previous step over.
 */
export function GradebookExport({ gradebook }: { gradebook: TeacherGradebook; className?: string }) {
  const [step, setStep] = useState<Step>('idle');
  const unknown = gradebookUnknownFields(gradebook);
  const items = [
    { label: '課程', value: gradebook.course.name || '—' },
    { label: '來源', value: GRADEBOOK_SOURCE },
    { label: '資料列', value: `${gradebook.rows.length} 列` },
    { label: '未提供欄位', value: `${unknown} 個`, tone: unknown ? ('warning' as const) : undefined },
    { label: '格式', value: 'CSV' },
  ];

  if (step === 'review')
    return (
      <ReviewConfirm
        title="匯出學期成績"
        items={items}
        checkLabel="已核對課程與資料列"
        confirmLabel="下載 CSV"
        backLabel="取消"
        onBack={() => setStep('idle')}
        onConfirm={() => {
          try {
            download(gradebook);
            setStep('done');
          } catch {
            setStep('failed');
          }
        }}
      />
    );
  if (step === 'done')
    return (
      <WriteResult
        kind="done"
        title="成績 CSV 已準備完成"
        items={[...items, { label: '處理狀態', value: '成績 CSV 已準備完成' }]}
        primary={{ label: '返回成績簿', onClick: () => setStep('idle') }}
      />
    );
  if (step === 'failed')
    return (
      <WriteResult
        kind="failed"
        title="匯出學期成績未完成"
        items={items}
        message="無法產生檔案，成績資料未變更。"
        primary={{ label: '返回修改', onClick: () => setStep('review') }}
        secondary={{ label: '返回成績簿', onClick: () => setStep('idle') }}
      />
    );
  return (
    <Button
      variant="secondary"
      size="action"
      disabled={gradebook.rows.length === 0}
      onClick={() => setStep('review')}
    >
      匯出 CSV
    </Button>
  );
}
