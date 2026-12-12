'use client';

import { useEffect, useState } from 'react';
import { RequireAdmin } from '@/components/RequireAdmin';
import { Button } from '@/components/ui/Button';
import { DataTable, type DataTableState } from '@/components/ui/DataTable';
import { Input } from '@/components/ui/Input';
import { SummaryCard } from '@/components/ui/Summary';
import { getBrowserSupabase } from '@/lib/supabase-browser';

type AuditRow = {
  id: string;
  actor_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  payload: Record<string, unknown>;
  created_at: string;
};

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; rows: AuditRow[] };

function auditTime(value: string) {
  const time = new Date(value);
  return Number.isNaN(time.getTime()) ? '時間未提供' : time.toLocaleString('zh-TW');
}

function auditResult(row: AuditRow) {
  const value = row.payload?.result ?? row.payload?.status;
  return typeof value === 'string' && value.trim() ? value : '未記錄';
}

/** Figma R307D 操作紀錄 / R308D 操作紀錄詳情: loaded audit rows, search and one detail pane. */
export default function AuditLogsPage() {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoad({ status: 'loading' });
    (async () => {
      try {
        const supabase = getBrowserSupabase();
        const { data, error } = await supabase
          .from('audit_logs')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(200);
        if (cancelled) return;
        setLoad(error ? { status: 'error' } : { status: 'ready', rows: (data ?? []) as AuditRow[] });
      } catch {
        if (!cancelled) setLoad({ status: 'error' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const rows = load.status === 'ready' ? load.rows : [];
  const term = query.trim().toLowerCase();
  const filtered = term
    ? rows.filter((row) =>
        [row.action, row.entity_type, row.entity_id, row.actor_id].some((value) =>
          value?.toLowerCase().includes(term),
        ),
      )
    : rows;
  const selected = rows.find((row) => row.id === selectedId) ?? null;
  const state: DataTableState =
    load.status === 'loading'
      ? { kind: 'loading', label: '正在讀取操作紀錄' }
      : load.status === 'error'
        ? { kind: 'error', title: '操作紀錄讀取失敗', onRetry: () => setAttempt((n) => n + 1) }
        : filtered.length === 0
          ? { kind: 'empty', title: term ? '已載入紀錄沒有符合項目' : '目前沒有操作紀錄' }
          : { kind: 'ready' };

  return (
    <RequireAdmin>
      <div style={{ display: 'grid', gap: 20 }}>
        <h2>{selected ? '操作紀錄詳情' : '操作紀錄'}</h2>
        {selected ? (
          <>
            <SummaryCard
              items={[
                { label: '操作時間', value: auditTime(selected.created_at) },
                { label: '操作者', value: selected.actor_id ?? '未記錄' },
                { label: '範圍', value: selected.entity_type },
                { label: '動作', value: selected.action },
                { label: '對象', value: selected.entity_id ?? '未記錄' },
                { label: '結果', value: auditResult(selected) },
              ]}
            />
            <div>
              <Button variant="secondary" size="action" onClick={() => setSelectedId(null)}>
                返回紀錄
              </Button>
            </div>
          </>
        ) : (
          <>
            <Input
              label="搜尋已載入紀錄"
              inputSize="xl"
              type="search"
              value={query}
              maxLength={200}
              onChange={(event) => setQuery(event.target.value)}
            />
            {term && load.status === 'ready' ? (
              <p role="status">{`符合 ${filtered.length} 筆`}</p>
            ) : null}
            <DataTable
              caption="操作紀錄"
              columns={[
                { key: 'time', header: '時間', render: (row) => auditTime(row.created_at), width: '200px' },
                { key: 'actor', header: '操作者', render: (row) => row.actor_id ?? '未記錄' },
                { key: 'scope', header: '範圍', render: (row) => row.entity_type },
                { key: 'action', header: '動作', render: (row) => row.action, rowHeader: true },
              ]}
              rows={filtered}
              getRowKey={(row) => row.id}
              onRowClick={(row) => setSelectedId(row.id)}
              state={state}
            />
          </>
        )}
      </div>
    </RequireAdmin>
  );
}
