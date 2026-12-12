'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, DataTable, PageTitle, SummaryCard, type DataTableState } from '@/components/ui';
import {
  auditActionLabel,
  auditEntityLabel,
  auditPayloadRows,
  formatAuditTime,
  type AuditRow,
} from './lmsAuditView';

type ProfileRow = { id: string; display_name: string | null };

export type AuditLogSource = {
  loadRows(): Promise<AuditRow[]>;
  loadNames(ids: string[]): Promise<ProfileRow[]>;
};

type Load =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'ready'; rows: AuditRow[]; names: Map<string, string> };

/** R451D 教學稽核紀錄 / R452D 教學稽核詳情: read-only, no writes from this page. */
export function AuditLogWorkspace({ source }: { source: AuditLogSource }) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const run = useRef(0);

  const reload = useCallback(async () => {
    const id = ++run.current;
    setLoad({ kind: 'loading' });
    try {
      const rows = await source.loadRows();
      const actorIds = [...new Set(rows.map((r) => r.actor_id).filter(Boolean))] as string[];
      // A missing name is not fatal: the row falls back to 「—」.
      const profiles = actorIds.length ? await source.loadNames(actorIds).catch(() => []) : [];
      if (id !== run.current) return;
      setLoad({
        kind: 'ready',
        rows,
        names: new Map(profiles.map((p) => [p.id, p.display_name?.trim() || ''])),
      });
    } catch {
      if (id === run.current) setLoad({ kind: 'error' });
    }
  }, [source]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const rows = load.kind === 'ready' ? load.rows : [];
  const actorName = (row: AuditRow) =>
    (row.actor_id && load.kind === 'ready' && load.names.get(row.actor_id)) || '—';
  const selected = rows.find((row) => row.id === selectedId) ?? null;

  if (selected) {
    const payloadRows = auditPayloadRows(selected.payload);
    return (
      <section aria-labelledby="audit-detail-title">
        <PageTitle id="audit-detail-title" title="教學稽核詳情" />
        <SummaryCard
          items={[
            { label: '時間', value: formatAuditTime(selected.created_at) },
            { label: '動作', value: auditActionLabel(selected.action) },
            { label: '實體', value: auditEntityLabel(selected.entity_type) },
            { label: '操作者', value: actorName(selected) },
          ]}
        />
        <SummaryCard
          title="紀錄內容"
          headingLevel={2}
          items={payloadRows.length ? payloadRows : [{ label: '內容', value: '—' }]}
        />
        <div style={{ marginTop: 16 }}>
          <Button size="action" variant="default" onClick={() => setSelectedId(null)}>
            返回稽核紀錄
          </Button>
        </div>
      </section>
    );
  }

  const state: DataTableState =
    load.kind === 'loading'
      ? { kind: 'loading', label: '正在讀取稽核紀錄' }
      : load.kind === 'error'
        ? { kind: 'error', title: '稽核紀錄讀取失敗', onRetry: () => void reload() }
        : rows.length === 0
          ? { kind: 'empty', title: '目前沒有稽核紀錄' }
          : { kind: 'ready' };

  return (
    <section aria-labelledby="audit-title">
      <PageTitle id="audit-title" title="教學稽核紀錄" />
      <DataTable<AuditRow>
        caption="教學稽核紀錄"
        rows={rows}
        state={state}
        getRowKey={(row) => row.id}
        onRowClick={(row) => setSelectedId(row.id)}
        columns={[
          { key: 'time', header: '時間', render: (row) => formatAuditTime(row.created_at), width: '140px' },
          { key: 'action', header: '動作', render: (row) => auditActionLabel(row.action), rowHeader: true },
          { key: 'entity', header: '實體', render: (row) => auditEntityLabel(row.entity_type) },
          { key: 'actor', header: '操作者', render: actorName },
          {
            key: 'open',
            header: '詳情',
            width: '160px',
            align: 'end',
            render: (row) => (
              <Button
                variant="ghost"
                onClick={() => setSelectedId(row.id)}
                aria-label={`查看稽核詳情：${formatAuditTime(row.created_at)} ${auditActionLabel(row.action)}`}
              >
                查看稽核詳情
              </Button>
            ),
          },
        ]}
      />
    </section>
  );
}
