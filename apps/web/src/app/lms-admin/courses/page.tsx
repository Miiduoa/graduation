'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';

import { RequireAdmin } from '@/components/RequireAdmin';
import { buttonClassName } from '@/components/ui/Button';
import { DataTable, type DataTableState } from '@/components/ui/DataTable';
import { getBrowserSupabase } from '@/lib/supabase-browser';
import styles from '../workbench.module.css';

type Row = {
  id: string;
  title: string;
  created_at: string;
};

const dateFormat = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** 課程與單元: courses in the teaching service, newest first. */
export default function AdminCoursesPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [revision, setRevision] = useState(0);
  const retry = useCallback(() => setRevision((value) => value + 1), []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data, error } = await getBrowserSupabase()
          .from('courses')
          .select('id, title, created_at')
          .order('created_at', { ascending: false })
          .limit(200);
        if (error) throw error;
        if (cancelled) return;
        setRows((data ?? []) as Row[]);
        setState('ready');
      } catch {
        if (!cancelled) setState('error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [revision]);

  const tableState: DataTableState =
    state === 'loading'
      ? { kind: 'loading', label: '正在讀取課程…' }
      : state === 'error'
        ? { kind: 'error', title: '無法讀取課程', onRetry: retry }
        : rows.length === 0
          ? { kind: 'empty', title: '尚無課程' }
          : { kind: 'ready' };

  return (
    <RequireAdmin>
      <div className={styles.dashboard}>
        <h2>課程與單元</h2>
        <DataTable
          caption="課程"
          state={tableState}
          rows={rows}
          getRowKey={(row) => row.id}
          columns={[
            { key: 'title', header: '課程', rowHeader: true, render: (row) => row.title },
            {
              key: 'created',
              header: '建立日期',
              render: (row) => {
                const date = new Date(row.created_at);
                return Number.isFinite(date.getTime()) ? dateFormat.format(date) : '—';
              },
            },
            {
              key: 'manage',
              header: '管理',
              width: '160px',
              render: (row) => (
                <Link
                  className={buttonClassName({ variant: 'secondary', size: 'action' })}
                  href={`/lms-admin/members?course=${encodeURIComponent(row.id)}`}
                  aria-label={`開啟：${row.title}`}
                >
                  開啟
                </Link>
              ),
            },
          ]}
        />
      </div>
    </RequireAdmin>
  );
}
