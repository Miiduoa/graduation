'use client';

import {
  createPersonalImportId,
  isUnscheduledTimetableImport,
  periodProfileForSchool,
  personalImportRecordsForAccountSync,
  planPersonalImport,
  preparePersonalImportBackupRestore,
  undoPersonalImportBatch,
  validatePersonalImportRow,
  type PersonalImportRecord,
  type PersonalImportRow,
} from '@campus/shared';
import {
  parsePersonalImportSyncState,
  type PersonalImportSyncState,
} from '@campus/shared/src/imports/sync';
import {
  capturePersonalImportBrowserRecovery,
  hasWebPersonalImportCommit,
  isPersonalImportBatchHistory,
  parsePersonalImportLedger,
  parsePersonalImportStorageJson,
  selectPersonalImportBrowserRecovery,
  serializePersonalImportBrowserCommit,
  writePersonalImportBrowserPrimary,
} from '@campus/shared/src/imports/browserRecovery';
import type { PersonalImportLocalState } from '@campus/shared/src/imports/syncEngine';

export type PersonalImportScope = { owner: string; schoolId: string };
export const PERSONAL_IMPORT_CHANGE = 'campus-personal-imports-change';
export const PERSONAL_IMPORT_LIMIT = 2000;

export function personalImportsStorageKey(scope: PersonalImportScope) {
  return `campus.personal-imports.v1:${encodeURIComponent(scope.owner)}:${encodeURIComponent(scope.schoolId)}`;
}

/** Device-only TronClass courses with no meeting times. Older v1 parsers never read this key. */
export function personalImportLocalCreditStorageKey(scope: PersonalImportScope) {
  return `campus.personal-imports.local-credit.v1:${encodeURIComponent(scope.owner)}:${encodeURIComponent(scope.schoolId)}`;
}

function readPersonalImportLedger(scope: PersonalImportScope) {
  const key = personalImportsStorageKey(scope);
  let primary = localStorage.getItem(key);
  const recovery = capturePersonalImportBrowserRecovery(localStorage, key);
  let primaryRecordsReadable = false;
  if (primary !== null) {
    try {
      parsePersonalImportRecords(scope, primary);
      primaryRecordsReadable = true;
    } catch {
      // Unbound recovery can replace unreadable records. Sync is checked separately.
    }
  }
  const adopted = selectPersonalImportBrowserRecovery(recovery, primary, primaryRecordsReadable, (raw) => {
    const ledger = parsePersonalImportLedger(raw, scope.schoolId, true);
    if (ledger.records.length > PERSONAL_IMPORT_LIMIT) throw new Error();
    return ledger;
  });
  const raw = adopted ? adopted.raw : primary;
  let firstWrite = true;
  const shouldMarkCommit = recovery.mayHaveCopies &&
    (hasWebPersonalImportCommit(primary) || recovery.checkpoint === null || adopted !== null);
  const assertSnapshot = () => recovery.assertSnapshot(
    primary,
    firstWrite && !primaryRecordsReadable,
    firstWrite && (!primaryRecordsReadable || adopted?.source === 'journal'),
    adopted?.source,
  );
  return {
    records: () => adopted?.ledger.records ?? parsePersonalImportRecords(scope, raw),
    sync: () => adopted?.ledger.sync ?? parseLedgerSyncState(scope, raw),
    assertSnapshot,
    prepareWrite(state: PersonalImportLocalState) {
      // Keep a v1 commit marker while legacy recovery data may still exist.
      // Expo owns the undo history. Carry it through Web writes from the same
      // ledger snapshot as the records before retiring an adopted checkpoint.
      const batches: unknown = adopted?.ledger.batches ?? (raw ? JSON.parse(raw).batches : undefined);
      const ledger = {
        version: 1 as const,
        ...state,
        records: personalImportRecordsForAccountSync(state.records),
        batches: isPersonalImportBatchHistory(batches) ? batches : undefined,
      };
      const published = recovery.detachJournal(shouldMarkCommit
        ? serializePersonalImportBrowserCommit(ledger)
        : JSON.stringify(ledger));
      return () => {
        assertSnapshot();
        writePersonalImportBrowserPrimary(localStorage, key, published);
        if (firstWrite && adopted) recovery.retire(published, adopted.source);
        firstWrite = false;
        primary = published;
      };
    },
  };
}

function parsePersonalImportRecords(scope: PersonalImportScope, raw: string | null): PersonalImportRecord[] {
  if (!raw) return [];
  try {
    const data: unknown = parsePersonalImportStorageJson(raw, true);
    if (
      !data ||
      typeof data !== 'object' ||
      !('version' in data) ||
      data.version !== 1 ||
      !('records' in data) ||
      !Array.isArray(data.records) ||
      data.records.length > PERSONAL_IMPORT_LIMIT
    )
      throw new Error();
    const ids = new Set<string>();
    for (const row of data.records as PersonalImportRecord[]) {
      if (
        !row ||
        row.schoolId !== scope.schoolId ||
        typeof row.id !== 'string' ||
        ids.has(row.id) ||
        typeof row.batchId !== 'string' ||
        typeof row.importedAt !== 'string' ||
        !row.source ||
        typeof row.source.rawText !== 'string' ||
        validatePersonalImportRow(row, {
          periodProfile: periodProfileForSchool(scope.schoolId),
        }).some((issue) => issue.severity === 'error')
      )
        throw new Error();
      ids.add(row.id);
    }
    return data.records as PersonalImportRecord[];
  } catch {
    throw new Error('這份匯入紀錄暫時讀不到，原始資料仍保留。請勿清除瀏覽器資料，稍後再試。');
  }
}

function parseLedgerSyncState(scope: PersonalImportScope, raw: string | null): PersonalImportSyncState {
  const value = raw ? JSON.parse(raw).sync : undefined;
  if (value === undefined) return { enabled: false, base: null };
  return parsePersonalImportSyncState(value, scope.schoolId);
}

function parseLocalCreditRecords(scope: PersonalImportScope, raw: string | null): PersonalImportRecord[] {
  if (!raw) return [];
  try {
    const data: unknown = JSON.parse(raw);
    if (
      !data ||
      typeof data !== 'object' ||
      !('version' in data) ||
      data.version !== 1 ||
      !('records' in data) ||
      !Array.isArray(data.records) ||
      data.records.length > PERSONAL_IMPORT_LIMIT
    )
      throw new Error();
    const ids = new Set<string>();
    for (const row of data.records as PersonalImportRecord[]) {
      if (
        !row ||
        row.schoolId !== scope.schoolId ||
        typeof row.id !== 'string' ||
        ids.has(row.id) ||
        typeof row.batchId !== 'string' ||
        typeof row.importedAt !== 'string' ||
        !row.source ||
        typeof row.source.rawText !== 'string' ||
        !isUnscheduledTimetableImport(row) ||
        validatePersonalImportRow(row, {
          periodProfile: periodProfileForSchool(scope.schoolId),
        }).some((issue) => issue.severity === 'error')
      )
        throw new Error();
      ids.add(row.id);
    }
    return data.records as PersonalImportRecord[];
  } catch {
    throw new Error('這份匯入紀錄暫時讀不到，原始資料仍保留。請勿清除瀏覽器資料，稍後再試。');
  }
}

function readLocalCreditRecords(scope: PersonalImportScope): PersonalImportRecord[] {
  return parseLocalCreditRecords(scope, localStorage.getItem(personalImportLocalCreditStorageKey(scope)));
}

function writeLocalCreditRecords(scope: PersonalImportScope, records: PersonalImportRecord[]) {
  const key = personalImportLocalCreditStorageKey(scope);
  if (!records.length) {
    localStorage.removeItem(key);
    return;
  }
  localStorage.setItem(key, JSON.stringify({ version: 1, records }));
}

function mergePersonalImportViews(
  main: readonly PersonalImportRecord[],
  localCredit: readonly PersonalImportRecord[],
): PersonalImportRecord[] {
  const rows = new Map<string, PersonalImportRecord>();
  for (const row of personalImportRecordsForAccountSync(main)) rows.set(row.id, row);
  for (const row of localCredit) if (!rows.has(row.id)) rows.set(row.id, row);
  for (const row of main) {
    if (isUnscheduledTimetableImport(row) && !rows.has(row.id)) rows.set(row.id, row);
  }
  return [...rows.values()];
}

function restoreLocalCreditRaw(scope: PersonalImportScope, previous: string | null) {
  const key = personalImportLocalCreditStorageKey(scope);
  if (previous === null) localStorage.removeItem(key);
  else localStorage.setItem(key, previous);
}

export function readPersonalImports(scope: PersonalImportScope): PersonalImportRecord[] {
  return mergePersonalImportViews(
    readPersonalImportLedger(scope).records(),
    readLocalCreditRecords(scope),
  );
}

export function readPersonalImportSyncState(scope: PersonalImportScope): PersonalImportSyncState {
  return readPersonalImportLedger(scope).sync();
}

const PERSONAL_IMPORT_SYNC_LOCK_UNAVAILABLE = '目前瀏覽器無法安全同步，請使用最新版瀏覽器。';
const canLockPersonalImportSync = () => typeof navigator.locks?.request === 'function';

export async function withPersonalImportSyncLock<T>(
  scope: PersonalImportScope,
  action: (
    state: PersonalImportLocalState,
    checkpoint: (state: PersonalImportLocalState) => Promise<void>,
    assertSnapshot: () => void,
  ) => Promise<{ state: PersonalImportLocalState; result: T }>,
  active = () => true,
  waitTimeoutMs?: number,
): Promise<T> {
  if (!canLockPersonalImportSync()) throw new Error(PERSONAL_IMPORT_SYNC_LOCK_UNAVAILABLE);
  const key = personalImportsStorageKey(scope);
  const controller = waitTimeoutMs === undefined ? undefined : new AbortController();
  const timeout = controller && setTimeout(() => controller.abort(), waitTimeoutMs);
  const run = async () => {
    clearTimeout(timeout);
    controller?.signal.throwIfAborted();
    if (!active()) throw new Error('帳號或校園已切換，這次同步已停止。');
    const ledger = readPersonalImportLedger(scope);
    const main = ledger.records();
    const stuck = main.filter((row) => isUnscheduledTimetableImport(row));
    if (stuck.length) {
      writeLocalCreditRecords(
        scope,
        mergePersonalImportViews([], [...readLocalCreditRecords(scope), ...stuck]).filter(
          (row) => isUnscheduledTimetableImport(row),
        ),
      );
    }
    let persisted: PersonalImportLocalState = {
      records: personalImportRecordsForAccountSync(main),
      sync: ledger.sync(),
    };
    const checkpoint = async (state: PersonalImportLocalState) => {
      const changed = JSON.stringify(persisted) !== JSON.stringify(state);
      // Finish serialization before the final account check, then verify the
      // primary and recovery snapshots immediately before publishing.
      const write = changed ? ledger.prepareWrite(state) : null;
      if (!active()) throw new Error('帳號或校園已切換，這次同步已停止。');
      if (!write) return;
      try {
        write();
      } catch {
        throw new Error('裝置空間不足，這次同步未能保存；原資料仍保留，請先下載備份。');
      }
      persisted = state;
      window.dispatchEvent(new Event(PERSONAL_IMPORT_CHANGE));
    };
    const { state, result } = await action(persisted, checkpoint, ledger.assertSnapshot);
    await checkpoint(state);
    return result;
  };
  if (!controller) return navigator.locks.request(key, run);
  try {
    return await navigator.locks.request(key, { signal: controller.signal }, run);
  } catch (error) {
    if (controller.signal.aborted)
      throw new Error('等待其他分頁完成個人紀錄操作已逾時，請稍後再試。');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function mutate<T>(
  scope: PersonalImportScope,
  action: (rows: PersonalImportRecord[]) => { rows: PersonalImportRecord[]; result: T },
  active = () => true,
  signal?: AbortSignal,
): Promise<T> {
  // A Web Lock covers the whole read/modify/write, including other open tabs.
  if (!navigator.locks)
    throw new Error('目前瀏覽器無法安全儲存。請用最新版瀏覽器開啟 HTTPS 網站後重試；草稿還在。');
  const write = () => {
    signal?.throwIfAborted();
    if (!active()) throw new Error('帳號或校園已切換，請重新開啟匯入。');
    const ledger = readPersonalImportLedger(scope);
    const existing = mergePersonalImportViews(ledger.records(), readLocalCreditRecords(scope));
    const { rows, result } = action(existing);
    if (rows.length > PERSONAL_IMPORT_LIMIT)
      throw new Error('這台裝置已存滿 2,000 筆，請先匯出備份並移除不再需要的紀錄。');
    const nextSyncable = personalImportRecordsForAccountSync(rows);
    const nextLocal = rows.filter((row) => isUnscheduledTimetableImport(row));
    const previousLocal = localStorage.getItem(personalImportLocalCreditStorageKey(scope));
    try {
      writeLocalCreditRecords(scope, nextLocal);
    } catch {
      throw new Error('這次沒有存成，可能是裝置空間不足或瀏覽器禁止儲存。草稿還在，請稍後再試。');
    }
    try {
      ledger.prepareWrite({ records: nextSyncable, sync: ledger.sync() })();
    } catch {
      restoreLocalCreditRaw(scope, previousLocal);
      throw new Error('這次沒有存成，可能是裝置空間不足或瀏覽器禁止儲存。草稿還在，請稍後再試。');
    }
    window.dispatchEvent(new Event(PERSONAL_IMPORT_CHANGE));
    return result;
  };
  const key = personalImportsStorageKey(scope);
  return signal ? navigator.locks.request(key, { signal }, write) : navigator.locks.request(key, write);
}

export async function savePersonalImportBatch(
  scope: PersonalImportScope,
  rows: PersonalImportRow[],
  active = () => true,
  options: { restoreBackup?: boolean; signal?: AbortSignal } = {},
) {
  if (!rows.length || rows.some((row) => row.schoolId !== scope.schoolId))
    throw new Error('請確認校園與要匯入的資料。');
  return mutate(
    scope,
    (existing) => {
      const batchId = createPersonalImportId();
      const drafts = options.restoreBackup
        ? preparePersonalImportBackupRestore(rows, existing)
        : rows;
      const plan = planPersonalImport(existing, drafts, {
        batchId,
        importedAt: new Date().toISOString(),
        periodProfile: periodProfileForSchool(scope.schoolId),
      });
      const error = plan.issues.find(
        (issue) => issue.severity === 'error' || issue.code === 'duplicate-metadata-conflict',
      );
      if (error) throw new Error(error.message);
      return {
        rows: plan.records,
        result: { batchId, added: plan.added.length, duplicates: plan.duplicates.length },
      };
    },
    active,
    options.signal,
  );
}

export async function undoPersonalImports(
  scope: PersonalImportScope,
  batchId: string,
  active = () => true,
  signal?: AbortSignal,
) {
  return mutate(
    scope,
    (rows) => {
      const next = undoPersonalImportBatch(rows, batchId);
      return { rows: next, result: rows.length - next.length };
    },
    active,
    signal,
  );
}

export async function changePersonalImport(
  scope: PersonalImportScope,
  original: PersonalImportRecord,
  revised: PersonalImportRow | null,
  active = () => true,
  signal?: AbortSignal,
) {
  return mutate(
    scope,
    (rows) => {
      const current = rows.find((row) => row.id === original.id);
      if (JSON.stringify(current) !== JSON.stringify(original))
        throw new Error('這筆資料已在另一個頁面變更，請重新開啟再編輯。');
      const rest = rows.filter((row) => row.id !== original.id);
      if (!revised) return { rows: rest, result: undefined };
      if (revised.schoolId !== scope.schoolId) throw new Error('校園已變更，請重新開啟這筆資料。');
      const plan = planPersonalImport(rest, [{ ...revised, id: original.id }], {
        batchId: createPersonalImportId(),
        importedAt: new Date().toISOString(),
        periodProfile: periodProfileForSchool(scope.schoolId),
      });
      const error = plan.issues.find(
        (issue) => issue.severity === 'error' || issue.code === 'duplicate-metadata-conflict',
      );
      if (error) throw new Error(error.message);
      if (!plan.added.length) throw new Error('已有相同紀錄，請確認後再修改。');
      return { rows: plan.records, result: undefined };
    },
    active,
    signal,
  );
}
