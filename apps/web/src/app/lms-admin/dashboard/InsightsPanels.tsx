'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Button, buttonClassName } from '@/components/ui/Button';
import { DataTable } from '@/components/ui/DataTable';
import { StatusPill } from '@/components/ui/StatusPill';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryCard } from '@/components/ui/Summary';

export type AtRiskStudent = {
  studentId: string;
  name: string;
  missingAssignments: number;
  quizzesNotAttempted: number | null;
  peerReviewsPending: number | null;
  weightedPercent: number | null;
  riskLevel: 'warn' | 'critical';
};

export type LoadState<T> =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; rows: T[] };

const RISK_LABEL = { warn: '需關注', critical: '優先關注' } as const;

function riskPill(level: AtRiskStudent['riskLevel']) {
  return (
    <StatusPill
      label={RISK_LABEL[level]}
      tone={level === 'critical' ? 'danger' : 'warning'}
    />
  );
}

const percent = (value: number | null) =>
  value === null || !Number.isFinite(value) ? '—' : `${Math.round(value * 10) / 10}`;

/** R453 課程學習預警 / R454 學生課程學習狀態. */
export function AtRiskPanel({
  courseTitle,
  state,
  onRetry,
}: {
  courseTitle: string;
  state: LoadState<AtRiskStudent>;
  onRetry: () => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  if (state.kind === 'idle') {
    return <StatusView kind="empty" size="inline" headingLevel={3} title="請先選擇課程" />;
  }
  const student =
    state.kind === 'ready' && selected
      ? state.rows.find((row) => row.studentId === selected) ?? null
      : null;
  if (student) {
    return (
      <SummaryCard
        title="學生課程學習狀態"
        headingLevel={3}
        titleAccessory={riskPill(student.riskLevel)}
        items={[
          { label: '學生', value: student.name },
          { label: '課程', value: courseTitle },
          { label: '待繳作業', value: String(student.missingAssignments) },
          { label: '未作答測驗', value: student.quizzesNotAttempted === null ? '—' : String(student.quizzesNotAttempted) },
          { label: '待評同儕', value: student.peerReviewsPending === null ? '—' : String(student.peerReviewsPending) },
          { label: '加權平均', value: percent(student.weightedPercent) },
          {
            label: '預警狀態',
            value: RISK_LABEL[student.riskLevel],
            tone: student.riskLevel === 'critical' ? 'danger' : 'warning',
          },
        ]}
      >
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Link className={buttonClassName({ variant: 'primary', size: 'action' })} href="/lms-admin/reports">
            查看課程報表
          </Link>
          <Button type="button" size="action" onClick={() => setSelected(null)}>
            返回預警名單
          </Button>
        </div>
      </SummaryCard>
    );
  }
  return (
    <DataTable<AtRiskStudent>
      caption="課程學習預警"
      rows={state.kind === 'ready' ? state.rows : []}
      getRowKey={(row) => row.studentId}
      onRowClick={(row) => setSelected(row.studentId)}
      state={
        state.kind === 'loading'
          ? { kind: 'loading', label: '正在讀取預警名單' }
          : state.kind === 'error'
            ? { kind: 'error', title: '預警名單讀取失敗', onRetry }
            : state.rows.length === 0
              ? { kind: 'empty', title: '目前沒有需要關注的學生' }
              : { kind: 'ready' }
      }
      columns={[
        { key: 'name', header: '學生', render: (row) => row.name, rowHeader: true },
        { key: 'missing', header: '待繳作業', render: (row) => row.missingAssignments, align: 'end' },
        {
          key: 'quiz',
          header: '未作答測驗',
          render: (row) => (row.quizzesNotAttempted === null ? '—' : row.quizzesNotAttempted),
          align: 'end',
        },
        { key: 'avg', header: '平均成績', render: (row) => percent(row.weightedPercent), align: 'end' },
        { key: 'risk', header: '預警狀態', render: (row) => riskPill(row.riskLevel) },
      ]}
    />
  );
}

export type CourseSearchHit = { kind: string; recordId: string; title: string };

const KIND_LABEL: Record<string, string> = {
  material: '教材',
  announcement: '公告',
  forum: '論壇',
  post: '論壇',
};

/** R455 搜尋課程內容 / R456 找不到符合內容. */
export function CourseSearchResults({
  courseTitle,
  query,
  state,
  onClear,
  onRetry,
}: {
  courseTitle: string;
  query: string;
  state: LoadState<CourseSearchHit>;
  onClear: () => void;
  onRetry: () => void;
}) {
  if (state.kind === 'idle') return null;
  if (state.kind === 'loading') {
    return <StatusView kind="loading" size="inline" headingLevel={3} title="正在搜尋課程內容" />;
  }
  if (state.kind === 'error') {
    return (
      <StatusView
        kind="error"
        size="inline"
        headingLevel={3}
        title="課程內容搜尋失敗"
        details={[{ label: '錯誤', value: state.message, tone: 'danger' }]}
        onRetry={onRetry}
      />
    );
  }
  if (state.rows.length === 0) {
    return (
      <SummaryCard
        title="找不到符合內容"
        headingLevel={3}
        items={[{ label: '關鍵字', value: query }]}
      >
        <Button type="button" size="action" onClick={onClear}>
          清除篩選
        </Button>
      </SummaryCard>
    );
  }
  return (
    <section aria-label="搜尋結果">
      <p role="status">共 {state.rows.length} 筆</p>
      <ul style={{ display: 'grid', gap: 8, padding: 0, listStyle: 'none' }}>
        {state.rows.map((hit) => (
          <li
            key={`${hit.kind}-${hit.recordId}`}
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 12,
              minHeight: 60,
              padding: '12px 16px',
              borderRadius: 16,
              border: '1px solid var(--border)',
              background: 'var(--surface)',
            }}
          >
            <span aria-label={`${hit.title}，${KIND_LABEL[hit.kind] ?? hit.kind}，${courseTitle}`}>
              <strong>{hit.title}</strong>
            </span>
            <StatusPill tone="neutral" label={KIND_LABEL[hit.kind] ?? '課程內容'} icon={false} />
          </li>
        ))}
      </ul>
    </section>
  );
}
