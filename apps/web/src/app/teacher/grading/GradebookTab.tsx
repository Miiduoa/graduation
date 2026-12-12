'use client';

import { GradebookExport } from '@/components/teaching/GradebookExport';
import { DataTable, type DataTableState } from '@/components/ui/DataTable';
import { StatusPill } from '@/components/ui/StatusPill';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryCard } from '@/components/ui/Summary';
import { buttonClassName } from '@/components/ui/Button';
import { useTeacherCourse } from '@/lib/useTeacherCourse';
import { taipeiShortDateTime } from '@/lib/teacherDesk';
import type { TeacherGradebook } from '@/lib/teacherCourse';

type Row = TeacherGradebook['rows'][number];

function resultLabel(row: Row) {
  if (row.result === 'passed') return '通過';
  if (row.result === 'failed') return '未通過';
  if (row.result === 'incomplete' || row.finalScore === null) return '尚未完整';
  return row.result ?? '—';
}

/** 學期成績簿 (R020D): course gradebook rows, export through the existing CSV flow. */
export function GradebookTab({ schoolId, courseId }: { schoolId: string; courseId: string }) {
  const { state, refresh } = useTeacherCourse(schoolId, courseId, 'gradebook');
  const gradebook =
    state?.status === 'ready' &&
    state.data &&
    'rows' in state.data &&
    state.data.course.id === courseId
      ? state.data
      : null;

  if (state?.status === 'error') {
    return (
      <StatusView
        kind="error"
        title="無法讀取成績簿"
        details={state.error ? [{ label: '錯誤', value: state.error, tone: 'danger' }] : undefined}
        onRetry={refresh}
        retryLabel="重新讀取"
        secondaryAction={{ label: '返回工作台', href: '/teacher' }}
      />
    );
  }

  const tableState: DataTableState = !gradebook
    ? { kind: 'loading', label: '正在讀取成績簿…' }
    : gradebook.rows.length === 0
      ? { kind: 'empty', title: '目前沒有成績紀錄' }
      : { kind: 'ready' };

  return (
    <SummaryCard
      title="學期成績簿"
      items={gradebook ? [{ label: '課程', value: gradebook.course.name }] : undefined}
      titleAccessory={
        gradebook && gradebook.rows.length > 0 ? (
          <GradebookExport
            gradebook={gradebook}
            className={buttonClassName({ variant: 'primary', size: 'action' })}
          />
        ) : null
      }
    >
      <DataTable
        caption="學期成績簿"
        state={tableState}
        rows={gradebook?.rows ?? []}
        getRowKey={(row) => row.id}
        columns={[
          { key: 'student', header: '學生', rowHeader: true, render: (row) => row.name ?? '—' },
          {
            key: 'final',
            header: '總評',
            render: (row) => (row.finalScore === null ? '尚未完整' : String(row.finalScore)),
          },
          { key: 'result', header: '結果', render: resultLabel },
          {
            key: 'published',
            header: '發布狀態',
            render: (row) =>
              row.published === true ? (
                <StatusPill status="done" label="已發布" />
              ) : row.published === false ? (
                <StatusPill label="未發布" tone="neutral" />
              ) : (
                '—'
              ),
          },
          {
            key: 'publishedAt',
            header: '發布時間',
            render: (row) => taipeiShortDateTime(row.publishedAt),
          },
        ]}
      />
    </SummaryCard>
  );
}
