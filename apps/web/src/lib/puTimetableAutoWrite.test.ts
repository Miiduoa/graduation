import { beforeEach, expect, it, vi } from 'vitest';
import type { PersonalImportRecord, PersonalImportRow } from '@campus/shared/src/imports/types';
import { puTimetableToRecords, type PuTimetableSnapshot } from './puTimetable';
import { writeSchoolTimetableToPersonal } from './puTimetableAutoWrite';

const store = vi.hoisted(() => ({
  rows: [] as PersonalImportRecord[],
  save: vi.fn(),
}));
vi.mock('./personalImports', () => ({
  personalImportsStorageKey: (scope: { owner: string; schoolId: string }) =>
    `campus.personal-imports.v1:${scope.owner}:${scope.schoolId}`,
  readPersonalImports: () => [...store.rows],
  savePersonalImportBatch: store.save,
}));

const A = 'a'.repeat(32), B = 'b'.repeat(32);
const scope = { owner: 'platform:pa_alice', schoolId: 'pu' };
const snapshot: PuTimetableSnapshot = {
  kind: 'pu-timetable', ownerUid: 'student-a', schoolId: 'pu', revision: A,
  expiresAt: '2026-12-15T00:00:00Z', fetchedAt: '2026-12-14T00:00:00Z', semester: '1151', partial: false,
  courses: [
    { code: 'DB101', name: '資料庫', credit: 3, meetings: [{ dayOfWeek: 2, startPeriod: 3, endPeriod: 4,
      startTime: '10:10', endTime: '12:00', location: '主顧 301' }] },
    { code: 'IM202', name: '系統分析', meetings: [{ dayOfWeek: 4, startPeriod: 2, endPeriod: 2,
      startTime: '09:10', endTime: '10:00', location: '任垣 201' }] },
  ],
};
const records = puTimetableToRecords(snapshot);

function personal(patch: Partial<PersonalImportRecord>): PersonalImportRecord {
  return {
    id: 'own-1', kind: 'timetable', title: '資料庫', schoolId: 'pu', academicYear: '115', semester: '1',
    courseCode: 'DB101', dayOfWeek: 2, startPeriod: 3, endPeriod: 4, startTime: '10:10', endTime: '12:00',
    location: '主顧 301', source: { type: 'paste', line: 1, rawText: '資料庫' },
    batchId: 'own', importedAt: '2026-12-01T00:00:00.000Z', ...patch,
  };
}

beforeEach(() => {
  localStorage.clear();
  store.rows = [];
  store.save.mockReset().mockImplementation(async (_scope: unknown, rows: PersonalImportRow[]) => {
    store.rows.push(...rows.map((row) => ({ ...row, batchId: 'batch', importedAt: '2026-12-14T00:00:00.000Z' })));
    return { batchId: 'batch', added: rows.length, duplicates: 0 };
  });
});

it('writes the school meetings straight into the personal timetable as editable rows', async () => {
  expect(await writeSchoolTimetableToPersonal(scope, records, { revision: A })).toEqual({ added: 2, kept: 0 });
  expect(store.save).toHaveBeenCalledTimes(1);
  const [savedScope, rows] = store.save.mock.calls[0] as [typeof scope, PersonalImportRow[]];
  expect(savedScope).toEqual(scope);
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({
    kind: 'timetable', title: '資料庫', courseCode: 'DB101', credits: 3, schoolId: 'pu',
    academicYear: '115', semester: '1', dayOfWeek: 2, startPeriod: 3, endPeriod: 4,
    startTime: '10:10', endTime: '12:00', location: '主顧 301',
    source: { type: 'file', name: 'E 校園', line: 1, rawText: '' },
  });
  expect(rows[1].source.line).toBe(2);
  for (const row of rows) expect(row.id.startsWith('auto-')).toBe(false);
});

it('writes nothing the second time for the same revision', async () => {
  await writeSchoolTimetableToPersonal(scope, records, { revision: A });
  expect(await writeSchoolTimetableToPersonal(scope, records, { revision: A })).toBeNull();
  expect(store.save).toHaveBeenCalledTimes(1);
  expect(store.rows).toHaveLength(2);
});

it('adds nothing for a new revision that carries the same courses', async () => {
  await writeSchoolTimetableToPersonal(scope, records, { revision: A });
  expect(await writeSchoolTimetableToPersonal(scope, records, { revision: B })).toEqual({ added: 0, kept: 2 });
  expect(store.save).toHaveBeenCalledTimes(1);
  expect(store.rows).toHaveLength(2);
});

it('keeps a meeting the user edited untouched and does not duplicate it', async () => {
  const edited = personal({ location: '自己改的教室', teacher: '王老師' });
  const original = structuredClone(edited);
  store.rows = [edited];
  expect(await writeSchoolTimetableToPersonal(scope, records, { revision: A })).toEqual({ added: 1, kept: 1 });
  const rows = store.save.mock.calls[0][1] as PersonalImportRow[];
  expect(rows.map((row) => row.courseCode)).toEqual(['IM202']);
  expect(store.rows[0]).toBe(edited);
  expect(store.rows[0]).toEqual(original);
});

it('never removes a row the user added by hand', async () => {
  const own = personal({ id: 'own-study', title: '自主讀書', courseCode: undefined, dayOfWeek: 5 });
  store.rows = [own];
  await writeSchoolTimetableToPersonal(scope, records, { revision: A });
  expect(store.rows).toHaveLength(3);
  expect(store.rows[0]).toBe(own);
});

it('returns null on a failed save and tries again later for the same revision', async () => {
  store.save.mockRejectedValueOnce(new Error('裝置空間不足'));
  expect(await writeSchoolTimetableToPersonal(scope, records, { revision: A })).toBeNull();
  expect(store.rows).toHaveLength(0);
  expect(await writeSchoolTimetableToPersonal(scope, records, { revision: A })).toEqual({ added: 2, kept: 0 });
  expect(store.save).toHaveBeenCalledTimes(2);
});

it('does nothing for a guest, another school or an aborted request', async () => {
  const controller = new AbortController();
  controller.abort();
  expect(await writeSchoolTimetableToPersonal({ owner: 'guest', schoolId: 'pu' }, records, { revision: A })).toBeNull();
  expect(await writeSchoolTimetableToPersonal({ ...scope, schoolId: 'nthu' }, records, { revision: A })).toBeNull();
  expect(await writeSchoolTimetableToPersonal(scope, records, { revision: A, signal: controller.signal })).toBeNull();
  expect(store.save).not.toHaveBeenCalled();
});
