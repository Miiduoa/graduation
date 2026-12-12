'use client';

import { useEffect, useState } from 'react';

import { useSearchParams } from 'next/navigation';
import { RequireAdmin } from '@/components/RequireAdmin';
import { DataTable, type DataTableState } from '@/components/ui/DataTable';
import { Input } from '@/components/ui/Input';
import { LmsAdminTabs } from '../LmsAdminTabs';
import { getBrowserSupabase } from '@/lib/supabase-browser';

type Row = {
  course_id: string;
  user_id: string;
  role: string;
  profiles: { display_name: string | null } | null;
  courses: { title: string } | null;
};

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; rows: Row[] };

const ROLE_LABELS: Record<string, string> = {
  student: '學生',
  teacher: '教師',
  ta: '助教',
  assistant: '助教',
  owner: '課程擁有者',
  admin: '管理者',
};

/** Figma R359D 課程成員快照: a read-only snapshot of loaded course members. */
export default function AdminMembersPage() {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const courseFilter = useSearchParams().get('course') ?? '';

  useEffect(() => {
    let cancelled = false;
    setLoad({ status: 'loading' });
    (async () => {
      try {
        const supabase = getBrowserSupabase();
        let request = supabase
          .from('course_members')
          .select('course_id, user_id, role, profiles(display_name), courses(title)');
        if (courseFilter) request = request.eq('course_id', courseFilter);
        const { data, error } = await request.limit(300).order('course_id');
        if (cancelled) return;
        setLoad(error ? { status: 'error' } : { status: 'ready', rows: (data ?? []) as unknown as Row[] });
      } catch {
        if (!cancelled) setLoad({ status: 'error' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [courseFilter, attempt]);

  const rows = load.status === 'ready' ? load.rows : [];
  const term = query.trim().toLowerCase();
  const filtered = term
    ? rows.filter((row) =>
        [row.profiles?.display_name, row.user_id, row.courses?.title, ROLE_LABELS[row.role] ?? row.role].some(
          (value) => value?.toLowerCase().includes(term),
        ),
      )
    : rows;
  const state: DataTableState =
    load.status === 'loading'
      ? { kind: 'loading', label: '正在讀取課程成員' }
      : load.status === 'error'
        ? { kind: 'error', title: '課程成員讀取失敗', onRetry: () => setAttempt((n) => n + 1) }
        : filtered.length === 0
          ? { kind: 'empty', title: term ? '已載入成員沒有符合項目' : '目前沒有課程成員' }
          : { kind: 'ready' };

  return (
    <RequireAdmin>
      <LmsAdminTabs current="members" />
      <div style={{ display: 'grid', gap: 20 }}>
        <h2>課程成員快照</h2>
        <Input
          label="搜尋成員"
          inputSize="xl"
          type="search"
          value={query}
          maxLength={200}
          onChange={(event) => setQuery(event.target.value)}
        />
        {term && load.status === 'ready' ? <p role="status">{`符合 ${filtered.length} 位`}</p> : null}
        <DataTable
          caption="課程成員快照"
          columns={[
            { key: 'course', header: '課程', render: (row) => row.courses?.title ?? row.course_id.slice(0, 8) },
            {
              key: 'member',
              header: '成員',
              render: (row) => row.profiles?.display_name ?? '未提供姓名',
              rowHeader: true,
            },
            { key: 'user', header: '使用者識別碼', render: (row) => row.user_id },
            { key: 'role', header: '角色', render: (row) => ROLE_LABELS[row.role] ?? row.role },
          ]}
          rows={filtered}
          getRowKey={(row) => `${row.course_id}:${row.user_id}`}
          state={state}
        />
      </div>
    </RequireAdmin>
  );
}
