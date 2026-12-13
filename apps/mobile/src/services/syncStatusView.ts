/**
 * 連線與同步 (NX046–NX051): derives one honest state from the offline queue.
 * offline / queued / syncing / success / sync-error / conflict / idle are distinct;
 * `success` needs a finished sync run with no failure, conflict or remaining item.
 */
export type SyncItem = {
  id: string;
  collection: string;
  type: 'create' | 'update' | 'delete';
  timestamp: number;
};

export type SyncRunResult = { success: number; failed: number; conflicts: number; at: number };

export type SyncViewInput = {
  online: boolean;
  syncing: boolean;
  queue: readonly SyncItem[];
  failed: readonly SyncItem[];
  conflicts: number;
  lastRun: SyncRunResult | null;
};

export type SyncViewKind =
  | 'offline'
  | 'queued'
  | 'syncing'
  | 'success'
  | 'sync-error'
  | 'conflict'
  | 'idle';

export function deriveSyncView(input: SyncViewInput): SyncViewKind {
  if (input.syncing) return 'syncing';
  if (input.conflicts > 0) return 'conflict';
  if (input.failed.length > 0 || (input.lastRun && input.lastRun.failed > 0)) return 'sync-error';
  if (!input.online) return input.queue.length > 0 ? 'queued' : 'offline';
  if (input.queue.length > 0) return 'queued';
  if (input.lastRun && input.lastRun.success > 0) return 'success';
  return 'idle';
}

const COLLECTION_LABEL: Record<string, string> = {
  notes: '筆記',
  courseNotes: '課程筆記',
  studyNotes: '讀書筆記',
  calendarEvents: '行程',
  personalEvents: '行程',
  studyPlans: '讀書安排',
  todos: '待辦',
  repairRequests: '報修',
  printJobs: '列印',
  posts: '貼文',
  comments: '留言',
};

/** Human name of a queued change; never a raw collection path. */
export function syncItemName(item: Pick<SyncItem, 'collection' | 'type'>): string {
  const base = COLLECTION_LABEL[item.collection.split('/').pop() ?? ''] ?? '資料變更';
  return item.type === 'delete' ? `刪除${base}` : base;
}
