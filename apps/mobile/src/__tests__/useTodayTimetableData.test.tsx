import { classMeetingKey } from '@campus/shared';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { PersonalImportRecord } from '@campus/shared';
import { useTodayTimetableData } from '../hooks/useTodayTimetableData';
import { loadPersonalImports } from '../services/personalImports';
import { loadPersonalTimetable } from '../services/personalTimetable';

let mockScope = { owner: 'nuni:account-a', schoolId: 'pu' };
jest.mock('../state/personalImportScope', () => ({ usePersonalImportScope: () => mockScope }));
jest.mock('../services/personalImports', () => ({ loadPersonalImports: jest.fn(), subscribePersonalImports: jest.fn(() => () => {}) }));
jest.mock('../firebase', () => ({ getDb: jest.fn(), getFunctionsInstance: jest.fn() }));
jest.mock('../services/personalTimetable', () => ({
  loadPersonalTimetable: jest.fn(),
  scopedPersonalTimetableRecords: jest.requireActual('../services/personalTimetable').scopedPersonalTimetableRecords,
}));
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]),
}));

const now = new Date('2026-10-19T00:50:00Z');
const record: PersonalImportRecord = {
  id: 'class-a',
  batchId: 'batch-a',
  importedAt: '2026-10-18T00:00:00Z',
  kind: 'timetable',
  schoolId: 'pu',
  academicYear: '115',
  semester: '1',
  title: '資料結構',
  dayOfWeek: 1,
  startTime: '09:00',
  endTime: '10:00',
  location: '主顧 303',
  source: { type: 'paste', line: 1, rawText: '' },
};
const ledger = (records = [record]) => ({ version: 1 as const, records, batches: [] });
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => {
  mockScope = { owner: 'nuni:account-a', schoolId: 'pu' };
  jest.mocked(loadPersonalImports).mockReset().mockResolvedValue(ledger());
  jest
    .mocked(loadPersonalTimetable)
    .mockReset()
    .mockResolvedValue({
      courses: [],
      schoolId: 'pu',
      shareWithFriends: false,
      updatedAt: now.toISOString(),
      meta: { year: '115', semester: '1', school: '', className: '', credits: 0, title: '' },
    });
});

test('exposes classroom search navigation when the timetable course has no linkedCourseId', async () => {
  const view = renderHook(() => useTodayTimetableData(now));
  await waitFor(() => expect(view.result.current.classes[0]?.title).toBe('資料結構'));
  expect(view.result.current.classes[0]?.courseWorkNav).toEqual({
    kind: 'search',
    screen: 'Classroom',
    params: { q: '資料結構', from: 'timetable' },
  });
});

test('opens CourseHub navigation when the timetable course has linkedCourseId', async () => {
  jest.mocked(loadPersonalImports).mockResolvedValue(
    ledger([{ ...record, linkedCourseId: 'cw_linked', courseCode: 'CS101' }]),
  );
  const view = renderHook(() => useTodayTimetableData(now));
  await waitFor(() => expect(view.result.current.classes[0]?.courseId).toBe('cw_linked'));
  expect(view.result.current.classes[0]?.courseWorkNav).toEqual({
    kind: 'linked',
    screen: 'CourseHub',
    params: { courseId: 'cw_linked' },
  });
});

test('refreshing the same timetable keeps the current classes visible until the next result arrives', async () => {
  const view = renderHook(() => useTodayTimetableData(now));
  await waitFor(() => expect(view.result.current.classes[0]?.title).toBe('資料結構'));
  const next = deferred<ReturnType<typeof ledger>>();
  jest.mocked(loadPersonalImports).mockReturnValueOnce(next.promise);
  act(() => {
    void view.result.current.retry();
  });
  expect(view.result.current.status).toBe('ready');
  expect(view.result.current.refreshing).toBe(true);
  expect(view.result.current.personalSchedule).toBeNull();
  expect(view.result.current.classes[0]?.title).toBe('資料結構');
  await act(async () => next.resolve(ledger([{ ...record, title: '更新的課程' }])));
  expect(view.result.current.classes[0]?.title).toBe('更新的課程');
  expect(view.result.current.personalSchedule?.records[0]?.title).toBe('更新的課程');
});

test('switching the account masks the previous timetable and ignores its late refresh', async () => {
  const view = renderHook(() => useTodayTimetableData(now));
  await waitFor(() => expect(view.result.current.classes).toHaveLength(1));
  const previous = deferred<ReturnType<typeof ledger>>();
  const next = deferred<ReturnType<typeof ledger>>();
  jest
    .mocked(loadPersonalImports)
    .mockReturnValueOnce(previous.promise)
    .mockReturnValueOnce(next.promise);
  act(() => {
    void view.result.current.retry();
  });
  mockScope = { owner: 'nuni:account-b', schoolId: 'pu' };
  view.rerender(undefined);
  expect(view.result.current.status).toBe('loading');
  expect(view.result.current.classes).toEqual([]);
  await act(async () => previous.resolve(ledger([{ ...record, title: '舊帳號課程' }])));
  expect(view.result.current.classes).toEqual([]);
  await act(async () => next.resolve(ledger([{ ...record, title: '新帳號課程' }])));
  expect(view.result.current.classes[0]?.title).toBe('新帳號課程');
});

test('a refresh failure reports unavailable data rather than an empty day', async () => {
  const view = renderHook(() => useTodayTimetableData(now));
  await waitFor(() => expect(view.result.current.classes).toHaveLength(1));
  jest.mocked(loadPersonalImports).mockRejectedValueOnce(new Error('storage-unavailable'));
  await act(async () => view.result.current.retry());
  expect(view.result.current.status).toBe('error');
  expect(view.result.current.classes).toEqual([]);
});


test('the today hook consumes a dated room change from the same timetable as the widget', async () => {
  const timetable = await jest.mocked(loadPersonalTimetable)(null, 'pu', 'nuni:account-a');
  jest.mocked(loadPersonalTimetable).mockResolvedValue({ ...timetable, classExceptions: [{
    id: 'room', courseKey: classMeetingKey(record), originalDate: '2026-10-19', kind: 'room',
    location: '單次教室', createdAt: '', original: record,
  }] });
  const view = renderHook(() => useTodayTimetableData(now));
  await waitFor(() => expect(view.result.current.classes[0]?.location).toBe('單次教室'));
  expect(view.result.current.classes[0].startAt).toBe(Date.parse('2026-10-19T09:00:00+08:00'));
});

test('uses the current semester even when a future timetable is saved', async () => {
  jest.mocked(loadPersonalImports).mockResolvedValue(ledger([
    record, { ...record, id: 'future', title: '下學期的課', semester: '2' },
  ]));
  const view = renderHook(() => useTodayTimetableData(now));
  await waitFor(() => expect(view.result.current.status).toBe('ready'));
  expect(view.result.current.termKey).toBe('115|1');
  expect(view.result.current.classes.map(row => row.title)).toEqual(['資料結構']);
});

test('two makeup meetings at the same clock keep originalDate so today-list keys stay unique', async () => {
  const original = { ...record, dayOfWeek: 1 };
  jest.mocked(loadPersonalImports).mockResolvedValue(ledger([original]));
  jest.mocked(loadPersonalTimetable).mockResolvedValue({
    schoolId: 'pu', shareWithFriends: false, updatedAt: '2026-10-18T01:00:00Z',
    meta: { year: '115', semester: '1', school: '', className: '', credits: 0, title: '' },
    courses: [],
    classExceptions: [
      {
        id: 'move-a', courseKey: classMeetingKey(original), originalDate: '2026-10-12', kind: 'move' as const,
        date: '2026-10-19', startTime: '09:00', endTime: '10:00', location: '補課教室 1', createdAt: '', original,
      },
      {
        id: 'move-b', courseKey: classMeetingKey(original), originalDate: '2026-10-26', kind: 'move' as const,
        date: '2026-10-19', startTime: '09:00', endTime: '10:00', location: '補課教室 2', createdAt: '', original,
      },
    ],
  });
  const view = renderHook(() => useTodayTimetableData(now));
  await waitFor(() => expect(view.result.current.classes.filter((row) => row.startAt === Date.parse('2026-10-19T09:00:00+08:00'))).toHaveLength(3));
  const makeups = view.result.current.classes.filter((row) => row.location.startsWith('補課教室'));
  expect(makeups.map((row) => [row.id, row.originalDate, row.location])).toEqual([
    ['class-a', '2026-10-12', '補課教室 1'],
    ['class-a', '2026-10-26', '補課教室 2'],
  ]);
  expect(new Set(makeups.map((row) => JSON.stringify([row.id, row.originalDate, row.startAt, row.endAt]))).size).toBe(2);
});

test('school Today projects canonical manual records alongside calendar records from the selected legacy PU scope', async () => {
  mockScope = { owner: 'firebase:student-a', schoolId: 'tw-pu' };
  const event = { ...record, schoolId: 'tw-pu', kind: 'events' as const, id: 'event', date: '2026-10-19' };
  jest.mocked(loadPersonalImports).mockResolvedValue(ledger([event]));
  jest.mocked(loadPersonalTimetable).mockResolvedValue({
    schoolId: 'pu', shareWithFriends: false, updatedAt: '2026-10-18T01:00:00Z',
    meta: { year: '115', semester: '1', school: '', className: '', credits: 0, title: '' },
    courses: [{ id: 'manual-pu', name: '統計學', teacher: '', room: '', color: 'blue', day: 1, start: 1, end: 2 }],
  });
  const view = renderHook(() => useTodayTimetableData(now));
  await waitFor(() => expect(view.result.current.classes[0]?.title).toBe('統計學'));
  expect(view.result.current.personalSchedule?.scope).toEqual(mockScope);
  expect(view.result.current.personalSchedule?.records.map((item) => [item.id, item.schoolId])).toEqual([
    ['manual:manual-pu', 'tw-pu'], ['event', 'tw-pu'],
  ]);
});

test('after the final class, the next teaching day disappears immediately during refresh or an account switch', async () => {
  const evening = new Date('2026-10-19T19:00:00+08:00');
  jest.mocked(loadPersonalImports).mockResolvedValue(ledger([
    record, { ...record, id: 'tomorrow', dayOfWeek: 2, title: '明日統計學' },
  ]));
  const view = renderHook(() => useTodayTimetableData(evening));
  await waitFor(() => expect(view.result.current.nextDay?.entries[0].row.title).toBe('明日統計學'));
  const refresh = deferred<ReturnType<typeof ledger>>();
  jest.mocked(loadPersonalImports).mockReturnValueOnce(refresh.promise);
  act(() => { void view.result.current.retry(); });
  expect(view.result.current.nextDay).toBeNull();
  jest.mocked(loadPersonalImports).mockResolvedValue(ledger([]));
  mockScope = { owner: 'nuni:other', schoolId: 'pu' };
  view.rerender(undefined);
  await act(async () => refresh.resolve(ledger([record])));
  expect(view.result.current.nextDay).toBeNull();
});
