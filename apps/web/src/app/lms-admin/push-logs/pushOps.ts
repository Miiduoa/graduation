import type { StatusPillStatus } from '@campus/shared/src/statusPill';

export type PushLogRow = {
  id: string;
  notification_id: string;
  status: string;
  http_status: number | null;
  error_detail: string | null;
  created_at: string;
};

export type QueueRow = {
  id: string;
  title: string;
  push_dispatch_attempts: number | null;
  push_dispatch_error: string | null;
  push_dispatch_abandoned_at: string | null;
  created_at: string;
};

export type DlqSummary = {
  pending_total?: number;
  stuck_ge3?: number;
  exhausted_total?: number;
  logs_last_24h?: number;
  alerts_pending?: number;
};

export type PushLogStatusFilter = 'all' | 'success' | 'failed' | 'attempted';

export const PUSH_LOG_STATUS_OPTIONS: { value: PushLogStatusFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'success', label: '已派發' },
  { value: 'failed', label: '派發失敗' },
  { value: 'attempted', label: '派發中' },
];

/** Dispatch log status → pill. Unknown statuses read 待確認, never success. */
export function pushLogStatus(status: string): { status: StatusPillStatus; label: string } {
  switch (status) {
    case 'success':
      return { status: 'done', label: '已派發' };
    case 'failed':
      return { status: 'error', label: '派發失敗' };
    case 'attempted':
      return { status: 'processing', label: '派發中' };
    default:
      return { status: 'unknown', label: '待確認' };
  }
}

export function queueRowStatus(row: QueueRow): { status: StatusPillStatus; label: string } {
  return row.push_dispatch_abandoned_at
    ? { status: 'cancelled', label: '已放棄' }
    : { status: 'pending', label: '待派發' };
}

export type PushOperation = 'retry' | 'stop' | 'purge';

export const PUSH_OPERATION_COPY: Record<
  PushOperation,
  {
    title: string;
    reviewTitle: string;
    submitLabel: string;
    doneTitle: string;
    failedTitle: string;
    method: string;
  }
> = {
  retry: {
    title: '重試通知派發',
    reviewTitle: '確認重試通知派發',
    submitLabel: '確認重試',
    doneTitle: '通知已重新排入派發',
    failedTitle: '重試通知派發未完成',
    method: '清除重試鎖與次數，重新等待派發',
  },
  stop: {
    title: '停止通知派發',
    reviewTitle: '確認停止通知派發',
    submitLabel: '確認停止派發',
    doneTitle: '通知已停止派發',
    failedTitle: '停止通知派發未完成',
    method: '標記放棄並停止後續派發',
  },
  purge: {
    title: '清理過期推播紀錄',
    reviewTitle: '確認清理過期推播紀錄',
    submitLabel: '確認清理紀錄',
    doneTitle: '過期推播紀錄已清理',
    failedTitle: '清理過期推播紀錄未完成',
    method: '已超過保留期的推播派發紀錄',
  },
};

export type BulkOutcome =
  | { kind: 'done'; updated: number }
  | { kind: 'partial'; updated: number; skipped: number }
  | { kind: 'unconfirmed' };

/**
 * The bulk RPCs return how many rows they changed. Rows that were dispatched
 * meanwhile are skipped by the server, so fewer than selected is a partial
 * result. Anything that is not a count is not a receipt.
 */
export function classifyBulkResult(selected: number, data: unknown): BulkOutcome {
  if (typeof data !== 'number' || !Number.isInteger(data) || data < 0) return { kind: 'unconfirmed' };
  if (data >= selected) return { kind: 'done', updated: data };
  return { kind: 'partial', updated: data, skipped: selected - data };
}

/** The purge RPC returns how many log rows it removed (0 is a valid receipt). */
export function classifyPurgeResult(data: unknown): BulkOutcome {
  if (typeof data !== 'number' || !Number.isInteger(data) || data < 0) return { kind: 'unconfirmed' };
  return { kind: 'done', updated: data };
}

export function formatPushTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '—';
  return date.toLocaleString('zh-TW', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}
