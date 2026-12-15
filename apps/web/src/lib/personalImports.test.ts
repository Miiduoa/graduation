import { beforeEach, expect, it, vi } from 'vitest';
import {
  isUnscheduledTimetableImport,
  parsePersonalImport,
  periodProfileForSchool,
  validatePersonalImportRow,
  type PersonalImportRecord,
  type PersonalImportRow,
} from '@campus/shared';
import { parsePersonalImportStorageJson } from '@campus/shared/src/imports/browserRecovery';
import {
  savePersonalImportBatch,
  readPersonalImports,
  undoPersonalImports,
  changePersonalImport,
  personalImportsStorageKey,
  personalImportLocalCreditStorageKey,
  PERSONAL_IMPORT_CHANGE,
  PERSONAL_IMPORT_LIMIT,
} from './personalImports';
const scope = { owner: 'platform:one', schoolId: 'pu' };
const rows = (text = '課程名稱,學分,成績\n資料庫,3,85') =>
  parsePersonalImport(text, { kind: 'grades', schoolId: 'pu', academicYear: '115', semester: '1' })
    .rows;
const unscheduledTronClass = (title = '統計學(一)'): PersonalImportRow => ({
  id: `tronclass-${title}-unscheduled`,
  kind: 'timetable',
  title,
  schoolId: 'pu',
  academicYear: '115',
  semester: '1',
  credits: 3,
  source: { type: 'file', name: 'TronClass', line: 1, rawText: '' },
});

/** Ledger parser from main: one timetable row without a weekday fails the whole file. */
function parsePersonalImportRecordsAsOnMain(
  scope: { owner: string; schoolId: string },
  raw: string | null,
): PersonalImportRecord[] {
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
      const missingWeekday =
        row?.kind === 'timetable' &&
        (!Number.isInteger(row.dayOfWeek) || row.dayOfWeek! < 1 || row.dayOfWeek! > 7);
      if (
        !row ||
        row.schoolId !== scope.schoolId ||
        typeof row.id !== 'string' ||
        ids.has(row.id) ||
        typeof row.batchId !== 'string' ||
        typeof row.importedAt !== 'string' ||
        !row.source ||
        typeof row.source.rawText !== 'string' ||
        missingWeekday ||
        isUnscheduledTimetableImport(row) ||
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
beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  let lock = Promise.resolve();
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: (
        _key: string,
        options: LockOptions | (() => unknown),
        callback?: () => unknown,
      ) => {
        const task = lock.then(typeof options === 'function' ? options : callback);
        lock = task.then(
          () => undefined,
          () => undefined,
        );
        return task;
      },
    },
  });
});
it('appends concurrently without lost data and skips repeated imports', async () => {
  await Promise.all([
    savePersonalImportBatch(scope, rows()),
    savePersonalImportBatch(scope, rows('課程名稱,學分,成績\n英文,2,90')),
  ]);
  expect(readPersonalImports(scope).map((row) => row.title)).toEqual(['資料庫', '英文']);
  expect(await savePersonalImportBatch(scope, rows())).toMatchObject({ added: 0, duplicates: 1 });
  expect(readPersonalImports(scope)).toHaveLength(2);
});
it('separates accounts, guests and schools, and rejects cross-school input', async () => {
  await savePersonalImportBatch(scope, rows());
  expect(readPersonalImports({ ...scope, owner: 'guest' })).toEqual([]);
  expect(readPersonalImports({ ...scope, owner: 'platform:two' })).toEqual([]);
  expect(readPersonalImports({ ...scope, schoolId: 'ntu' })).toEqual([]);
  await expect(savePersonalImportBatch({ ...scope, schoolId: 'ntu' }, rows())).rejects.toThrow(
    '校園',
  );
});
it('does not lose old data on failed persistence or conflicting grades', async () => {
  await savePersonalImportBatch(scope, rows());
  const original = localStorage.getItem(personalImportsStorageKey(scope));
  await expect(
    savePersonalImportBatch(scope, rows('課程名稱,學分,成績\n資料庫,3,60')),
  ).rejects.toThrow('成績或學分不同');
  // The test setup may supply an own-method storage shim on newer Node versions.
  const storageMethods = Object.hasOwn(localStorage, 'setItem')
    ? localStorage
    : Object.getPrototypeOf(localStorage);
  vi.spyOn(storageMethods, 'setItem').mockImplementation(() => {
    throw new Error('quota');
  });
  await expect(
    savePersonalImportBatch(scope, rows('課程名稱,學分,成績\n英文,2,90')),
  ).rejects.toThrow('沒有存成');
  expect(localStorage.getItem(personalImportsStorageKey(scope))).toBe(original);
});
it('reports success and notifies when the primary readback throws after setItem', async () => {
  const key = personalImportsStorageKey(scope);
  const storageMethods = Object.hasOwn(localStorage, 'setItem')
    ? localStorage
    : Object.getPrototypeOf(localStorage);
  const getItem = localStorage.getItem.bind(localStorage);
  const setItem = localStorage.setItem.bind(localStorage);
  let failReadback = false;
  const readFault = vi.fn(() => { throw new Error('主鍵暫時無法讀回'); });
  vi.spyOn(storageMethods, 'getItem').mockImplementation((...args: unknown[]) => {
    const entry = args[0] as string;
    if (entry === key && failReadback) {
      failReadback = false;
      readFault();
    }
    return getItem(entry);
  });
  vi.spyOn(storageMethods, 'setItem').mockImplementation((...args: unknown[]) => {
    const [entry, value] = args as [string, string];
    setItem(entry, value);
    if (entry === key) failReadback = true;
  });
  const reread = vi.fn(() => readPersonalImports(scope));
  window.addEventListener(PERSONAL_IMPORT_CHANGE, reread);
  try {
    await expect(savePersonalImportBatch(scope, rows())).resolves.toMatchObject({ added: 1 });
    expect(readFault).toHaveBeenCalledTimes(1);
    expect(reread).toHaveBeenCalledTimes(1);
    expect(reread.mock.results[0].value).toEqual([expect.objectContaining({ title: '資料庫' })]);
    expect(readPersonalImports(scope)).toEqual(reread.mock.results[0].value);
  } finally {
    window.removeEventListener(PERSONAL_IMPORT_CHANGE, reread);
  }
});

it('undo preserves records imported later and records edited after the batch', async () => {
  const first = await savePersonalImportBatch(scope, rows());
  const original = readPersonalImports(scope)[0];
  await changePersonalImport(scope, original, { ...original, grade: '88' });
  await savePersonalImportBatch(scope, rows('課程名稱,學分,成績\n英文,2,90'));
  expect(await undoPersonalImports(scope, first.batchId)).toBe(0);
  expect(readPersonalImports(scope).map((row) => row.grade)).toEqual(['88', '90']);
  await expect(changePersonalImport(scope, original, null)).rejects.toThrow('另一個頁面');
});
it('does not write if a cancelled undo callback is reached', async () => {
  const { batchId } = await savePersonalImportBatch(scope, rows());
  const original = readPersonalImports(scope);
  const controller = new AbortController();
  const undo = undoPersonalImports(scope, batchId, () => true, controller.signal);
  controller.abort();
  await expect(undo).rejects.toMatchObject({ name: 'AbortError' });
  expect(readPersonalImports(scope)).toEqual(original);
});
it('blocks stale queued operations after an account switch', async () => {
  let active = true;
  const save = savePersonalImportBatch(scope, rows(), () => active);
  active = false;
  await expect(save).rejects.toThrow('帳號或校園已切換');
  expect(readPersonalImports(scope)).toEqual([]);
});
it('does not overwrite a damaged ledger and rejects invalid complete batches', async () => {
  const key = personalImportsStorageKey(scope);
  localStorage.setItem(key, '{damaged');
  await expect(savePersonalImportBatch(scope, rows())).rejects.toThrow('原始資料仍保留');
  expect(localStorage.getItem(key)).toBe('{damaged');
  localStorage.clear();
  const invalid = { ...rows()[0], id: 'bad', credits: undefined } as PersonalImportRow;
  await expect(savePersonalImportBatch(scope, [...rows(), invalid])).rejects.toThrow('學分數');
  expect(readPersonalImports(scope)).toEqual([]);
});
it('keeps an incoming changed classroom for review instead of silently discarding it', async () => {
  const course = (room: string) =>
    parsePersonalImport(`課程名稱,星期,開始節次,結束節次,教室\n資料庫,一,3,4,${room}`, {
      kind: 'timetable',
      schoolId: 'pu',
      academicYear: '115',
      semester: '1',
      periodProfile: 'pu',
    }).rows;
  await savePersonalImportBatch(scope, course('303'));
  await expect(savePersonalImportBatch(scope, course('505'))).rejects.toThrow();
  expect(readPersonalImports(scope)[0].location).toBe('303');
});

it('restores against the latest locked ledger, preserving existing links without masking grade conflicts', async () => {
  const linked = { ...rows()[0], linkedCourseId: 'currently-linked-class' };
  await savePersonalImportBatch(scope, [linked]);
  const original = readPersonalImports(scope);
  expect(
    await savePersonalImportBatch(scope, rows(), () => true, { restoreBackup: true }),
  ).toMatchObject({ added: 0, duplicates: 1 });
  expect(readPersonalImports(scope)).toEqual(original);
  await expect(
    savePersonalImportBatch(scope, rows('課程名稱,學分,成績\n資料庫,3,95'), () => true, {
      restoreBackup: true,
    }),
  ).rejects.toThrow('成績或學分不同');
  expect(readPersonalImports(scope)).toEqual(original);
});

it('serializes sync with local edits and persists records and merge base atomically', async () => {
  const { withPersonalImportSyncLock, readPersonalImportSyncState } = await import('./personalImports');
  await savePersonalImportBatch(scope, rows());
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => { release = resolve; });
  const sync = withPersonalImportSyncLock(scope, async (state) => {
    await barrier;
    const records = state.records.map((row) => ({ ...row, grade: '88' }));
    return { state: { records, sync: { enabled: true, base: { schoolId: 'pu', revision: 2, updatedAt: '2026-10-15T00:00:00Z', records } } }, result: undefined };
  });
  const edit = savePersonalImportBatch(scope, rows('課程名稱,學分,成績\n英文,2,90'));
  release(); await Promise.all([sync, edit]);
  expect(readPersonalImports(scope).map((row) => row.grade)).toEqual(['88', '90']);
  expect(readPersonalImportSyncState(scope).base?.records.map((row) => row.grade)).toEqual(['88']);
  expect(readPersonalImportSyncState(scope).enabled).toBe(true);
});
it('leaves the complete envelope untouched when sync storage fails or the account changes', async () => {
  const { withPersonalImportSyncLock } = await import('./personalImports');
  await savePersonalImportBatch(scope, rows());
  const before = localStorage.getItem(personalImportsStorageKey(scope));
  let active = true;
  await expect(withPersonalImportSyncLock(scope, async (state) => {
    active = false; return { state: { ...state, records: [] }, result: undefined };
  }, () => active)).rejects.toThrow('帳號或校園');
  expect(localStorage.getItem(personalImportsStorageKey(scope))).toBe(before);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  await expect(withPersonalImportSyncLock(scope, async (state) => ({ state: { ...state, records: [] }, result: undefined }))).rejects.toThrow('裝置空間不足');
  expect(localStorage.getItem(personalImportsStorageKey(scope))).toBe(before);
});

it.each([false, true])('uses the only available checkpoint before saving (wrapped: %s)', async (wrapped) => {
  const key = personalImportsStorageKey(scope);
  const checkpoint = key + ':checkpoint';
  await savePersonalImportBatch(scope, rows());
  const original = localStorage.getItem(key)!;
  localStorage.setItem(checkpoint, wrapped ? JSON.stringify(original) : original);
  localStorage.removeItem(key);

  expect(readPersonalImports(scope).map(({ title }) => title)).toEqual(['資料庫']);
  await savePersonalImportBatch(scope, rows('課程名稱,學分,成績\n英文,2,90'));
  expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({
    version: 1,
    records: [expect.objectContaining({ title: '資料庫' }), expect.objectContaining({ title: '英文' })],
  });
  expect(localStorage.getItem(checkpoint)).toBeNull();
});

it('preserves a recovery copy that was not used as the basis for a save', async () => {
  const key = personalImportsStorageKey(scope);
  await savePersonalImportBatch(scope, rows());
  const checkpoint = localStorage.getItem(key)!;
  localStorage.removeItem(key);
  await savePersonalImportBatch(scope, rows('課程名稱,學分,成績\n英文,2,90'));
  localStorage.setItem(key + ':checkpoint', checkpoint);
  await savePersonalImportBatch(scope, rows('課程名稱,學分,成績\n微積分,2,90'));
  await savePersonalImportBatch(scope, rows('課程名稱,學分,成績\n演算法,2,90'));
  expect(localStorage.getItem(key + ':checkpoint')).toBe(checkpoint);
});

it.each([false, true])('keeps readable primary records when sync is damaged (legacy commit: %s)', async (legacyCommit) => {
  const key = personalImportsStorageKey(scope);
  const checkpoint = key + ':checkpoint';
  await savePersonalImportBatch(scope, rows());
  const older = localStorage.getItem(key)!;
  await savePersonalImportBatch(scope, rows('課程名稱,學分,成績\n英文,2,90'));
  const { records } = JSON.parse(localStorage.getItem(key)!);
  const primary = JSON.stringify({
    [legacyCommit ? '$commit' : 'version']: 1,
    records,
    sync: { enabled: 'damaged' },
  });
  localStorage.setItem(key, primary);
  localStorage.setItem(checkpoint, older);

  expect(readPersonalImports(scope).map(({ title }) => title)).toEqual(['資料庫', '英文']);
  await expect(savePersonalImportBatch(scope, rows('課程名稱,學分,成績\n微積分,2,90'))).rejects.toThrow();
  expect(localStorage.getItem(key)).toBe(primary);
  expect(localStorage.getItem(checkpoint)).toBe(older);
});

it('saves a legacy Expo Web commit as version 1 without adopting a stale checkpoint', async () => {
  const key = personalImportsStorageKey(scope);
  await savePersonalImportBatch(scope, rows());
  const older = localStorage.getItem(key)!;
  await savePersonalImportBatch(scope, rows('課程名稱,學分,成績\n英文,2,90'));
  const { version, ...ledger } = JSON.parse(localStorage.getItem(key)!);
  localStorage.setItem(key, JSON.stringify({ $commit: version, ...ledger }));
  localStorage.setItem(key + ':checkpoint', older);

  await savePersonalImportBatch(scope, rows('課程名稱,學分,成績\n微積分,2,90'));
  expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ version: 1 });
  expect(readPersonalImports(scope).map(({ title }) => title)).toEqual(['資料庫', '英文', '微積分']);
  expect(localStorage.getItem(key + ':checkpoint')).toBe(older);
});

it('keeps a checkpoint replaced during sync and refuses to publish from the earlier snapshot', async () => {
  const { withPersonalImportSyncLock } = await import('./personalImports');
  const key = personalImportsStorageKey(scope);
  const checkpoint = key + ':checkpoint';
  await savePersonalImportBatch(scope, rows());
  const original = localStorage.getItem(key)!;
  localStorage.setItem(checkpoint, original);
  localStorage.removeItem(key);
  const replacement = JSON.stringify(original);
  await expect(withPersonalImportSyncLock(scope, async (state) => {
    expect(state.records.map(({ title }) => title)).toEqual(['資料庫']);
    localStorage.setItem(checkpoint, replacement);
    return { state: { ...state, sync: { enabled: true, base: state.sync?.base ?? null } }, result: undefined };
  })).rejects.toThrow();
  expect(localStorage.getItem(key)).toBeNull();
  expect(localStorage.getItem(checkpoint)).toBe(replacement);
});

it.each(['{"version":1,', '"{\"version\":1,"', '{"version":1,"records":{}}'])(
  'saves and syncs with only a damaged checkpoint (%s)',
  async (damaged) => {
    const { withPersonalImportSyncLock, readPersonalImportSyncState } = await import('./personalImports');
    const key = personalImportsStorageKey(scope);
    const checkpoint = key + ':checkpoint';
    localStorage.setItem(checkpoint, damaged);

    expect(readPersonalImports(scope)).toEqual([]);
    await expect(savePersonalImportBatch(scope, rows())).resolves.toMatchObject({ added: 1 });
    expect(readPersonalImports(scope).map(({ title }) => title)).toEqual(['資料庫']);
    expect(localStorage.getItem(checkpoint)).toBe(damaged);

    localStorage.removeItem(key);
    await withPersonalImportSyncLock(scope, async (state, persist) => {
      expect(state).toEqual({ records: [], sync: { enabled: false, base: null } });
      const next = { ...state, sync: { enabled: true, base: null } };
      await persist(next);
      return { state: next, result: undefined };
    });
    expect(readPersonalImportSyncState(scope)).toEqual({ enabled: true, base: null });
    expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ version: 1, records: [] });
    expect(localStorage.getItem(checkpoint)).toBe(damaged);
  },
);

it('checks the damaged checkpoint snapshot before publishing sync', async () => {
  const { withPersonalImportSyncLock } = await import('./personalImports');
  const key = personalImportsStorageKey(scope);
  const checkpoint = key + ':checkpoint';
  localStorage.setItem(checkpoint, '{"version":1,');
  const replacement = '{"version":1,"records":[]}';
  await expect(withPersonalImportSyncLock(scope, async (state) => {
    expect(state.records).toEqual([]);
    localStorage.setItem(checkpoint, replacement);
    return { state: { ...state, sync: { enabled: true, base: null } }, result: undefined };
  })).rejects.toThrow();
  expect(localStorage.getItem(key)).toBeNull();
  expect(localStorage.getItem(checkpoint)).toBe(replacement);
});

it('keeps the v1 ledger readable by the main-branch parser after a no-time TronClass import', async () => {
  await savePersonalImportBatch(scope, rows());
  await savePersonalImportBatch(scope, [unscheduledTronClass()]);
  const raw = localStorage.getItem(personalImportsStorageKey(scope));
  expect(parsePersonalImportRecordsAsOnMain(scope, raw).map((row) => row.title)).toEqual(['資料庫']);
  expect(readPersonalImports(scope).map((row) => row.title)).toEqual(['資料庫', '統計學(一)']);
  expect(
    JSON.parse(localStorage.getItem(personalImportLocalCreditStorageKey(scope))!).records,
  ).toEqual([expect.objectContaining({ title: '統計學(一)', kind: 'timetable' })]);
});
