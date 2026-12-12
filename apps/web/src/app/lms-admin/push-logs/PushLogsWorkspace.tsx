'use client';

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import {
  confirmedWriteReducer,
  initialConfirmedWrite,
  type ConfirmedWriteState,
} from '@campus/shared/src/confirmedWrite';
import { Button } from '@/components/ui/Button';
import { DataTable, type DataTableColumn, type DataTableState } from '@/components/ui/DataTable';
import { PageTitle } from '@/components/ui/Headings';
import { Input, Select } from '@/components/ui/Input';
import { SegmentedTabs } from '@/components/ui/SegmentedTabs';
import { StatusPill } from '@/components/ui/StatusPill';
import { SummaryCard, type SummaryItem } from '@/components/ui/Summary';
import { ReviewPanel, WriteResultPanel, WriteFlowActions } from '@/components/ui/WriteFlow';
import { getBrowserSupabase } from '@/lib/supabase-browser';
import {
  PUSH_LOG_STATUS_OPTIONS,
  PUSH_OPERATION_COPY,
  classifyBulkResult,
  classifyPurgeResult,
  formatPushTime,
  pushLogStatus,
  queueRowStatus,
  type BulkOutcome,
  type DlqSummary,
  type PushLogRow,
  type PushLogStatusFilter,
  type PushOperation,
  type QueueRow,
} from './pushOps';
import styles from './pushLogs.module.css';

type View = 'logs' | 'queue';
type Queue = 'stuck' | 'abandoned';

type Load<T> = { kind: 'loading' } | { kind: 'ready'; rows: T[] } | { kind: 'error'; message: string };

type Flow = {
  op: PushOperation;
  ids: string[];
  titles: string[];
  /** Purge needs 「我了解清理後無法還原」 before review. */
  acknowledged: boolean;
};

const QUEUE_COLUMNS_SELECT = 'id, title, push_dispatch_attempts, push_dispatch_error, push_dispatch_abandoned_at, created_at';

function tableState<T>(load: Load<T>, subject: string, emptyTitle: string, onRetry: () => void): DataTableState {
  if (load.kind === 'loading') return { kind: 'loading', label: `正在讀取${subject}…` };
  if (load.kind === 'error') return { kind: 'error', title: `${subject}暫時無法讀取`, onRetry };
  return load.rows.length ? { kind: 'ready' } : { kind: 'empty', title: emptyTitle };
}

export function PushLogsWorkspace() {
  const [view, setView] = useState<View>('logs');
  const [filterId, setFilterId] = useState('');
  const [statusFilter, setStatusFilter] = useState<PushLogStatusFilter>('all');
  const [logs, setLogs] = useState<Load<PushLogRow>>({ kind: 'loading' });
  const [queue, setQueue] = useState<Queue>('stuck');
  const [threshold, setThreshold] = useState(3);
  const [queueRows, setQueueRows] = useState<Load<QueueRow>>({ kind: 'loading' });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [summary, setSummary] = useState<DlqSummary | null>(null);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [write, dispatch] = useReducer(
    confirmedWriteReducer<BulkOutcome>,
    initialConfirmedWrite as ConfirmedWriteState<BulkOutcome>,
  );
  const [logsRevision, setLogsRevision] = useState(0);
  const [queueRevision, setQueueRevision] = useState(0);
  const flowGeneration = useRef(0);

  const trimmedFilter = filterId.trim();

  useEffect(() => {
    let cancelled = false;
    setLogs({ kind: 'loading' });
    void (async () => {
      const supabase = getBrowserSupabase();
      let q = supabase
        .from('notification_push_logs')
        .select('id, notification_id, status, http_status, error_detail, created_at')
        .order('created_at', { ascending: false })
        .limit(120);
      if (trimmedFilter) q = q.eq('notification_id', trimmedFilter);
      if (statusFilter !== 'all') q = q.eq('status', statusFilter);
      const { data, error } = await q;
      if (cancelled) return;
      setLogs(error ? { kind: 'error', message: error.message } : { kind: 'ready', rows: (data ?? []) as PushLogRow[] });
    })();
    return () => {
      cancelled = true;
    };
  }, [trimmedFilter, statusFilter, logsRevision]);

  useEffect(() => {
    let cancelled = false;
    setQueueRows({ kind: 'loading' });
    setSelected(new Set());
    void (async () => {
      const supabase = getBrowserSupabase();
      let q = supabase.from('notifications').select(QUEUE_COLUMNS_SELECT).is('push_dispatched_at', null);
      q =
        queue === 'stuck'
          ? q
              .is('push_dispatch_abandoned_at', null)
              .gte('push_dispatch_attempts', threshold)
              .order('created_at', { ascending: true })
          : q.not('push_dispatch_abandoned_at', 'is', null).order('push_dispatch_abandoned_at', { ascending: false });
      const { data, error } = await q.limit(80);
      if (cancelled) return;
      setQueueRows(error ? { kind: 'error', message: error.message } : { kind: 'ready', rows: (data ?? []) as QueueRow[] });
    })();
    return () => {
      cancelled = true;
    };
  }, [queue, threshold, queueRevision]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { data, error } = await getBrowserSupabase().rpc('admin_dlq_summary');
      if (!cancelled) setSummary(error ? null : ((data as DlqSummary) ?? null));
    })();
    return () => {
      cancelled = true;
    };
  }, [queueRevision]);

  const reloadQueue = useCallback(() => setQueueRevision((n) => n + 1), []);
  const reloadLogs = useCallback(() => setLogsRevision((n) => n + 1), []);

  function startFlow(op: PushOperation) {
    flowGeneration.current += 1;
    const rows = queueRows.kind === 'ready' ? queueRows.rows.filter((row) => selected.has(row.id)) : [];
    setFlow({ op, ids: rows.map((row) => row.id), titles: rows.map((row) => row.title), acknowledged: false });
    dispatch({ type: 'reset' });
  }

  function closeFlow(next: View = view) {
    flowGeneration.current += 1;
    setFlow(null);
    dispatch({ type: 'reset' });
    setView(next);
  }

  async function submitFlow() {
    if (!flow || write.step !== 'review' || !write.checked) return;
    const generation = flowGeneration.current;
    dispatch({ type: 'submit' });
    const supabase = getBrowserSupabase();
    try {
      const { data, error } =
        flow.op === 'purge'
          ? await supabase.rpc('admin_purge_expired_dlq')
          : await supabase.rpc(
              flow.op === 'retry'
                ? 'admin_bulk_retry_notification_dispatch'
                : 'admin_bulk_cancel_notification_dispatch',
              { p_ids: flow.ids },
            );
      if (generation !== flowGeneration.current) return;
      if (error) {
        dispatch({ type: 'failed', message: error.message });
        return;
      }
      const outcome = flow.op === 'purge' ? classifyPurgeResult(data) : classifyBulkResult(flow.ids.length, data);
      dispatch({ type: 'receipt', receipt: outcome.kind === 'unconfirmed' ? null : outcome });
      if (flow.op === 'purge') reloadLogs();
      else reloadQueue();
    } catch (failure) {
      if (generation !== flowGeneration.current) return;
      dispatch({ type: 'failed', message: failure instanceof Error ? failure.message : undefined });
    }
  }

  if (flow) {
    const copy = PUSH_OPERATION_COPY[flow.op];
    const items: SummaryItem[] =
      flow.op === 'purge'
        ? [{ label: '清理範圍', value: copy.method }]
        : [
            { label: '選取通知', value: flow.titles.join('、') || '—' },
            { label: '處理方式', value: copy.method },
          ];
    const backToRecords = { label: '查看紀錄', onClick: () => closeFlow('logs') };
    const backToQueue = { label: '返回待處理推播', onClick: () => closeFlow('queue') };

    if (write.step === 'done' && write.receipt.kind === 'partial') {
      const outcome = write.receipt;
      return (
        <div className={styles.page}>
          <PageTitle title="部分推播處理未完成" />
          <section role="alert" aria-label="部分推播處理未完成">
            <SummaryCard
              title="處理結果"
              items={[
                ...items,
                { label: '已處理', value: `${outcome.updated} 筆` },
                { label: '未處理', value: `${outcome.skipped} 筆`, tone: 'warning' },
                { label: '未處理原因', value: '狀態已變更，可能已由其他程序派發' },
              ]}
            >
              <WriteFlowActions
                primary={{ label: '重新讀取佇列', onClick: () => closeFlow('queue') }}
                secondary={backToRecords}
              />
            </SummaryCard>
          </section>
        </div>
      );
    }

    if (write.step === 'done') {
      return (
        <div className={styles.page}>
          <PageTitle title={copy.doneTitle} />
          <WriteResultPanel
            kind="done"
            title={copy.doneTitle}
            items={[
              ...items,
              {
                label: flow.op === 'purge' ? '已清理' : '已處理',
                value: `${write.receipt.kind === 'done' ? write.receipt.updated : 0} 筆`,
              },
            ]}
            primary={flow.op === 'purge' ? backToRecords : backToQueue}
            secondary={flow.op === 'purge' ? undefined : backToRecords}
          />
        </div>
      );
    }

    if (write.step === 'review' || write.step === 'submitting') {
      return (
        <div className={styles.page}>
          <PageTitle title={copy.reviewTitle} />
          <ReviewPanel
            title={copy.reviewTitle}
            items={flow.op === 'purge' ? [...items, { label: '還原', value: '清理後無法還原', tone: 'warning' }] : items}
            checked={write.step === 'submitting' || write.checked}
            onCheckedChange={(checked) => dispatch({ type: 'toggleChecked', checked })}
            submitLabel={copy.submitLabel}
            onSubmit={() => void submitFlow()}
            onBack={() => dispatch({ type: 'backToEdit' })}
            busy={write.step === 'submitting'}
          />
        </div>
      );
    }

    // edit / unconfirmed: the operator's choice stays on screen.
    return (
      <div className={styles.page}>
        <PageTitle title={write.step === 'unconfirmed' ? copy.failedTitle : copy.title} />
        {write.step === 'unconfirmed' ? (
          <WriteResultPanel
            kind="unconfirmed"
            title={copy.failedTitle}
            message={write.message}
            items={items}
            primary={{ label: '返回修改', onClick: () => dispatch({ type: 'backToEdit' }) }}
            secondary={{
              label: '查詢目前狀態',
              onClick: () => closeFlow(flow.op === 'purge' ? 'logs' : 'queue'),
            }}
          />
        ) : (
          <SummaryCard title={copy.title} items={items}>
            {flow.op === 'purge' ? (
              <label className={styles.check}>
                <input
                  type="checkbox"
                  checked={flow.acknowledged}
                  onChange={(event) => setFlow({ ...flow, acknowledged: event.target.checked })}
                />
                <span>我了解清理後無法還原</span>
              </label>
            ) : null}
            <div className={styles.actions}>
              <Button type="button" size="action" onClick={() => closeFlow()}>
                取消
              </Button>
              <Button
                type="button"
                variant="primary"
                size="action"
                disabled={flow.op === 'purge' ? !flow.acknowledged : flow.ids.length === 0}
                onClick={() => dispatch({ type: 'review' })}
              >
                確認內容
              </Button>
            </div>
          </SummaryCard>
        )}
      </div>
    );
  }

  const logColumns: DataTableColumn<PushLogRow>[] = [
    { key: 'time', header: '時間', render: (row) => formatPushTime(row.created_at), width: '160px' },
    {
      key: 'notification',
      header: '通知',
      rowHeader: true,
      render: (row) => <span className={styles.mono}>{row.notification_id}</span>,
    },
    {
      key: 'status',
      header: '結果',
      render: (row) => {
        const pill = pushLogStatus(row.status);
        return <StatusPill status={pill.status} label={pill.label} />;
      },
      width: '160px',
    },
    { key: 'error', header: '錯誤摘要', render: (row) => row.error_detail?.trim() || '—' },
  ];

  const allQueueIds = queueRows.kind === 'ready' ? queueRows.rows.map((row) => row.id) : [];
  const allSelected = allQueueIds.length > 0 && allQueueIds.every((id) => selected.has(id));
  const queueColumns: DataTableColumn<QueueRow>[] = [
    {
      key: 'select',
      header: '選取',
      width: '72px',
      render: (row) => (
        <input
          type="checkbox"
          aria-label={`選取：${row.title}`}
          checked={selected.has(row.id)}
          onChange={() =>
            setSelected((current) => {
              const next = new Set(current);
              if (next.has(row.id)) next.delete(row.id);
              else next.add(row.id);
              return next;
            })
          }
        />
      ),
    },
    { key: 'created', header: '建立時間', render: (row) => formatPushTime(row.created_at), width: '160px' },
    { key: 'title', header: '通知', rowHeader: true, render: (row) => row.title || '—' },
    { key: 'attempts', header: '重試次數', render: (row) => String(row.push_dispatch_attempts ?? 0), width: '120px' },
    {
      key: 'status',
      header: '狀態',
      width: '140px',
      render: (row) => {
        const pill = queueRowStatus(row);
        return <StatusPill status={pill.status} label={pill.label} />;
      },
    },
  ];

  return (
    <div className={styles.page}>
      <PageTitle title={view === 'logs' ? '推播發送紀錄' : '待處理推播'} />
      <SegmentedTabs
        label="推播檢視"
        tabs={[
          { id: 'logs', label: '發送紀錄' },
          { id: 'queue', label: '待處理推播', badge: summary?.stuck_ge3 || undefined },
        ]}
        selected={view}
        onSelect={(next) => setView(next as View)}
      />
      {view === 'logs' ? (
        <>
          <div className={styles.filters}>
            <Input
              label="通知識別碼"
              inputSize="xl"
              value={filterId}
              placeholder="請輸入通知識別碼"
              onChange={(event) => setFilterId(event.target.value)}
            />
            <Select
              label="狀態"
              inputSize="xl"
              value={statusFilter}
              options={PUSH_LOG_STATUS_OPTIONS}
              onChange={(event) => setStatusFilter(event.target.value as PushLogStatusFilter)}
            />
          </div>
          <DataTable
            caption="推播發送紀錄"
            columns={logColumns}
            rows={logs.kind === 'ready' ? logs.rows : []}
            getRowKey={(row) => row.id}
            state={tableState(
              logs,
              '推播紀錄',
              trimmedFilter || statusFilter !== 'all' ? '沒有符合的推播紀錄' : '目前沒有推播紀錄',
              reloadLogs,
            )}
          />
          <div className={styles.actions}>
            <Button type="button" size="action" onClick={() => setFlow({ op: 'purge', ids: [], titles: [], acknowledged: false })}>
              清理過期紀錄
            </Button>
            <Button type="button" variant="primary" size="action" onClick={() => setView('queue')}>
              處理失敗通知
            </Button>
          </div>
        </>
      ) : (
        <>
          {summary ? (
            <SummaryCard
              items={[
                { label: '待派發', value: `${summary.pending_total ?? '—'}` },
                { label: '卡住的通知', value: `${summary.stuck_ge3 ?? '—'}`, tone: summary.stuck_ge3 ? 'warning' : 'default' },
                { label: '已放棄', value: `${summary.exhausted_total ?? '—'}` },
              ]}
            />
          ) : null}
          <div className={styles.filters}>
            <Select
              label="佇列"
              inputSize="xl"
              value={queue}
              options={[
                { value: 'stuck', label: '卡住的通知' },
                { value: 'abandoned', label: '已放棄' },
              ]}
              onChange={(event) => setQueue(event.target.value as Queue)}
            />
            {queue === 'stuck' ? (
              <Input
                label="重試次數門檻"
                inputSize="xl"
                type="number"
                min={1}
                max={50}
                value={threshold}
                onChange={(event) => setThreshold(Math.max(1, Number.parseInt(event.target.value, 10) || 1))}
              />
            ) : null}
          </div>
          {allQueueIds.length > 0 ? (
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={allSelected}
                onChange={() => setSelected(allSelected ? new Set() : new Set(allQueueIds))}
              />
              <span>{selected.size > 0 ? `已選 ${selected.size} 筆` : '全選'}</span>
            </label>
          ) : null}
          <DataTable
            caption="待處理推播"
            columns={queueColumns}
            rows={queueRows.kind === 'ready' ? queueRows.rows : []}
            getRowKey={(row) => row.id}
            state={tableState(queueRows, '待處理推播', queue === 'stuck' ? '目前沒有卡住的通知' : '目前沒有已放棄的通知', reloadQueue)}
          />
          <div className={styles.actions}>
            {queue === 'stuck' ? (
              <Button type="button" size="action" disabled={selected.size === 0} onClick={() => startFlow('stop')}>
                停止已選通知
              </Button>
            ) : null}
            <Button
              type="button"
              variant="primary"
              size="action"
              disabled={selected.size === 0}
              onClick={() => startFlow('retry')}
            >
              重試已選通知
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
