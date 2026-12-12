'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { SummaryList } from '@/components/ui/Summary';
import type { TeacherGradebook } from '@/lib/teacherCourse';
import { teacherGradebookCsv, teacherGradebookFilename } from '@/lib/teacherGradebookExport';
import styles from './GradebookExport.module.css';

type Step = { courseId: string; kind: 'confirm' | 'done' | 'failed' } | null;

/**
 * 匯出學期成績 (R021D confirm → R022D ready / R023D failed). The CSV is built on this device
 * from exactly the rows passed in (callers pass the currently visible rows).
 */
export function GradebookExport({
  gradebook,
  className,
}: {
  gradebook: TeacherGradebook;
  className?: string;
}) {
  const [step, setStep] = useState<Step>(null);
  const [checked, setChecked] = useState(false);
  const hasRows = gradebook.rows.length > 0;
  // A step belongs to one course; switching course closes it.
  const current = step && step.courseId === gradebook.course.id ? step.kind : null;

  function open() {
    if (!hasRows) return;
    setChecked(false);
    setStep({ courseId: gradebook.course.id, kind: 'confirm' });
  }

  function download() {
    if (!hasRows) return;
    let url: string | undefined;
    let link: HTMLAnchorElement | undefined;
    try {
      const blob = new Blob([teacherGradebookCsv(gradebook)], { type: 'text/csv;charset=utf-8' });
      url = URL.createObjectURL(blob);
      link = document.createElement('a');
      link.href = url;
      link.download = teacherGradebookFilename(gradebook.course.id);
      document.body.appendChild(link);
      link.click();
      setStep({ courseId: gradebook.course.id, kind: 'done' });
    } catch {
      setStep({ courseId: gradebook.course.id, kind: 'failed' });
    } finally {
      link?.remove();
      // Keep the object URL alive until the browser has started the download.
      if (url) {
        const objectUrl = url;
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      }
    }
  }

  if (current === 'confirm' || current === 'failed') {
    return (
      <div className={styles.panel} role="group" aria-label="匯出學期成績">
        {current === 'failed' ? (
          <p className={styles.error} role="alert">
            無法產生檔案，成績資料未變更。
          </p>
        ) : null}
        <SummaryList
          items={[
            { label: '課程', value: gradebook.course.name },
            { label: '格式', value: 'CSV' },
          ]}
        />
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={checked}
            onChange={(event) => setChecked(event.target.checked)}
          />
          已核對課程與學期
        </label>
        <div className={styles.actions}>
          <Button variant="primary" size="action" disabled={!checked} onClick={download}>
            下載 CSV
          </Button>
          <Button variant="default" size="action" onClick={() => setStep(null)}>
            取消
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.inline}>
      {current === 'done' ? (
        <p className={styles.status} role="status">
          成績 CSV 已準備完成
        </p>
      ) : null}
      {className ? (
        <button type="button" className={className} disabled={!hasRows} onClick={open}>
          匯出 CSV
        </button>
      ) : (
        <Button variant="outline" disabled={!hasRows} onClick={open}>
          匯出 CSV
        </Button>
      )}
    </div>
  );
}
