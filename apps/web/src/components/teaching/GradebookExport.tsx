'use client';

import type { TeacherGradebook } from '@/lib/teacherCourse';
import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { teacherGradebookCsv, teacherGradebookFilename } from '@/lib/teacherGradebookExport';

export function GradebookExport({
  gradebook,
  className,
}: {
  gradebook: TeacherGradebook;
  className?: string;
}) {
  const [error, setError] = useState('');
  function download() {
    if (!gradebook.rows.length) return;
    setError('');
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
    } catch {
      setError('無法建立 CSV 檔案，請再試一次。');
    } finally {
      link?.remove();
      // Keep the object URL alive until the browser has started the download.
      if (url) {
        const objectUrl = url;
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      }
    }
  }

  return (
    <div>
      <Button
        type="button"
        variant="outline"
        className={className}
        disabled={!gradebook.rows.length}
        onClick={download}
      >
        匯出可見列 CSV
      </Button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
