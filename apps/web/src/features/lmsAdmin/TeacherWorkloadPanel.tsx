'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { DataTable, Input, type DataTableState } from '@/components/ui';
import {
  filterWorkload,
  summarizeWorkload,
  type TeacherWorkload,
  type WorkloadRow,
} from './lmsAuditView';

export type TeacherWorkloadSource = {
  loadRows(): Promise<WorkloadRow[]>;
  loadNames(ids: string[]): Promise<Array<{ id: string; display_name: string | null }>>;
};

type Load = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; rows: TeacherWorkload[] };

/** R441D 教師工作量: read-only counts per teacher, summed across courses. */
export function TeacherWorkloadPanel({ source }: { source: TeacherWorkloadSource }) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [query, setQuery] = useState('');
  const run = useRef(0);

  const reload = useCallback(async () => {
    const id = ++run.current;
    setLoad({ kind: 'loading' });
    try {
      const rows = await source.loadRows();
      const ids = [...new Set(rows.map((row) => row.teacher_id))];
      const profiles = ids.length ? await source.loadNames(ids).catch(() => []) : [];
      if (id !== run.current) return;
      const names = new Map(profiles.map((p) => [p.id, p.display_name ?? '']));
      setLoad({ kind: 'ready', rows: summarizeWorkload(rows, names) });
    } catch {
      if (id === run.current) setLoad({ kind: 'error' });
    }
  }, [source]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const all = load.kind === 'ready' ? load.rows : [];
  const rows = filterWorkload(all, query);
  const state: DataTableState =
    load.kind === 'loading'
      ? { kind: 'loading', label: '正在讀取教師工作量' }
      : load.kind === 'error'
        ? { kind: 'error', title: '教師工作量讀取失敗', onRetry: () => void reload() }
        : all.length === 0
          ? { kind: 'empty', title: '目前沒有教師工作量資料' }
          : rows.length === 0
            ? { kind: 'empty', title: '找不到符合的教師' }
            : { kind: 'ready' };

  return (
    <section aria-label="教師工作量">
      <div style={{ maxWidth: 420, marginBottom: 16 }}>
        <Input
          label="搜尋教師"
          inputSize="xl"
          type="search"
          placeholder="請輸入搜尋教師"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <DataTable<TeacherWorkload>
        caption="教師工作量"
        rows={rows}
        state={state}
        getRowKey={(row) => row.teacherId}
        columns={[
          { key: 'name', header: '教師', render: (row) => row.name, rowHeader: true },
          { key: 'ann', header: '公告', render: (row) => row.announcements, align: 'end' },
          { key: 'forum', header: '論壇', render: (row) => row.forumPosts, align: 'end' },
          { key: 'graded', header: '批改', render: (row) => row.graded, align: 'end' },
          { key: 'essay', header: '申論複閱', render: (row) => row.essayReviews, align: 'end' },
          { key: 'live', header: '主持課堂', render: (row) => row.liveSessions, align: 'end' },
        ]}
      />
    </section>
  );
}
