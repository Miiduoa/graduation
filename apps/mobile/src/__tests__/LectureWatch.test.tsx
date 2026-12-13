import React from 'react';
import { AppState } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { type PersonalImportRecord } from '@campus/shared';
import { lectureFitsAvailability, type StoredLectureWatch } from '@campus/shared/src/lectureWatch';
import { changeLectureWatch, refreshLectureWatch } from '../features/lectureWatches';
import { LectureWatchSyncBridge } from '../components/LectureWatchSyncBridge';
import { askCampusAssistant } from '../features/campusAssistant';
import { AssistantServiceReply } from '../screens/AssistantServiceReply';
import { LectureWatchEditor } from '../screens/LectureWatchEditor';
import {
  personalImportStorageKey,
  snapshotPersonalImports,
  mutatePersonalImportLedger,
} from '../services/personalImports';
import { publishSchoolSessionReady } from '../app/SchoolSessionBoundary';
import { notifyTimetableChanged } from '../widgets/timetableChanges';

const mockState = { uid: 'alice', owner: 'firebase:alice', schoolId: 'tw-pu' };
const mockSnapshot = jest.fn();
const mockRead = jest.fn();
const mockBeforeGet = jest.fn();
const mockSet = jest.fn();
const mockUpdate = jest.fn();
const mockDelete = jest.fn();
const mockTimetable = jest.fn();
const mockScope = () => ({ schoolId: mockState.schoolId, owner: mockState.owner });
const scope = { uid: 'alice', schoolId: 'tw-pu', isCurrent: () => true };
const base = 'users/alice/lectureWatches/';
const firstId = 'pu~mobile-1-abcdef';
const ref = base + firstId;
const assignmentRef = 'users/alice/assignmentWatches/pu';
const mockNonce = jest.fn();
const window = { weekday: 3, startMinute: 720, endMinute: 1080 };
const rows = new Map<string, Record<string, unknown>>();
const first = () => rows.get(ref) as StoredLectureWatch | undefined;
const metadata = { fromCache: false, hasPendingWrites: false };
const item = (key: string) => ({
  id: key.split('/').pop()!,
  exists: () => rows.has(key),
  data: () => rows.get(key),
  metadata,
});
let deliver: ((snapshot: unknown) => void) | undefined;
let appChange: ((status: string) => void) | undefined;
const topicSnapshot = () => ({
  exists: () => true,
  data: () => ({ topics: ['AI Lab'] }),
  metadata: { fromCache: false, hasPendingWrites: false },
});
const snapshot = (cached = false, pending = false) => ({
  docs: [...rows.keys()]
    .filter((key) => key.startsWith(base) && rows.get(key)?.schoolId === 'pu')
    .map(item),
  metadata: { fromCache: cached, hasPendingWrites: pending },
});
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: { uid: mockState.uid } }) }));
jest.mock('../state/school', () => ({
  useSchool: () => ({
    selectionReady: true,
    schoolId: mockState.schoolId,
    selection: { schoolId: mockState.schoolId },
    school: { id: mockState.schoolId },
  }),
}));
jest.mock('../state/personalImportScope', () => ({ usePersonalImportScope: () => mockScope() }));
jest.mock('../firebase', () => ({
  getDb: () => ({}),
  isFirebaseMockMode: () => false,
  getAuthInstance: () => ({ currentUser: { uid: mockState.uid } }),
}));
jest.mock('../services/privateFileNonce', () => ({ privateFileNonce: () => mockNonce() }));
jest.mock('../services/personalTimetable', () => ({
  ...jest.requireActual('../services/personalTimetable'),
  loadOfflinePersonalTimetable: (...args: unknown[]) => mockTimetable(...args),
}));
jest.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...parts: string[]) => parts.join('/'),
  collection: (_db: unknown, ...parts: string[]) => parts.join('/'),
  query: (path: string) => path,
  where: () => ({}),
  getDocsFromServer: (...args: unknown[]) => mockRead(...args),
  onSnapshot: (...args: unknown[]) => mockSnapshot(...args),
  getDocFromServer: (...args: unknown[]) => mockRead(...args),
  runTransaction: async (_db: unknown, run: (transaction: unknown) => Promise<void>) =>
    run({
      get: async (key: string) => mockBeforeGet(key),
      set: (...args: unknown[]) => mockSet(...args),
      update: (...args: unknown[]) => mockUpdate(...args),
      delete: (...args: unknown[]) => mockDelete(...args),
    }),
  serverTimestamp: () => 'server-time',
}));
const course: PersonalImportRecord = {
  id: 'c1',
  batchId: 'b',
  importedAt: '2026-12-01T00:00:00Z',
  kind: 'timetable',
  schoolId: 'tw-pu',
  title: 'private course',
  academicYear: '115',
  semester: '1',
  dayOfWeek: 1,
  startPeriod: 1,
  endPeriod: 1,
  source: { type: 'paste', rawText: '', line: 1 },
};
const meeting: PersonalImportRecord = {
  id: 'e1',
  batchId: 'b',
  importedAt: '2026-12-01T00:00:00Z',
  kind: 'events',
  schoolId: 'tw-pu',
  title: 'private appointment',
  academicYear: '',
  semester: '',
  date: '2026-12-09',
  startTime: '13:00',
  endTime: '15:00',
  source: { type: 'paste', rawText: '', line: 1 },
};
const putRecords = (records: PersonalImportRecord[]) =>
  mutatePersonalImportLedger(
    mockScope(),
    () => true,
    (ledger) => ({
      ledger: {
        ...ledger,
        records,
        batches: records.length
          ? [{ id: 'b', createdAt: '2026-12-01T00:00:00Z', count: records.length }]
          : [],
      },
      result: undefined,
    }),
    'local',
    { allowNativePrimaryOnly: true },
  );
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 150; i++) await Promise.resolve();
  });
};
const match = () =>
  lectureFitsAvailability(
    first(),
    Date.parse('2026-12-09T13:15:00+08:00'),
    Date.parse('2026-12-09T14:45:00+08:00'),
  );

beforeEach(async () => {
  jest.useFakeTimers({
    now: new Date('2026-12-05T00:00:00Z'),
    doNotFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'clearImmediate'],
  });
  publishSchoolSessionReady(true);
  await AsyncStorage.clear();
  Object.assign(mockState, { uid: 'alice', owner: 'firebase:alice', schoolId: 'tw-pu' });
  rows.clear();
  let count = 0;
  mockNonce.mockReset().mockImplementation(() => 'mobile-' + ++count + '-abcdef');
  deliver = undefined;
  jest.clearAllMocks();
  mockTimetable.mockReset().mockResolvedValue(null);
  mockSnapshot.mockImplementation((key, _options, receive) => {
    if (key.includes('/settings/')) {
      receive(topicSnapshot());
      return () => {};
    }
    if (key.includes('/assignmentWatches/')) {
      receive(item(key));
      return () => {};
    }
    deliver = receive;
    receive(snapshot());
    return () => {
      deliver = undefined;
    };
  });
  mockRead.mockImplementation(async (key: string) =>
    key.includes('/settings/')
      ? topicSnapshot()
      : key.endsWith('/lectureWatches')
        ? snapshot()
        : item(key),
  );
  mockBeforeGet.mockImplementation(async (key: string) =>
    key.includes('/settings/') ? topicSnapshot() : item(key),
  );
  mockSet.mockImplementation((key, value) => rows.set(key, value));
  mockDelete.mockImplementation((key) => rows.delete(key));
  mockUpdate.mockImplementation((key, value) => rows.set(key, { ...rows.get(key), ...value }));
  Object.defineProperty(AppState, 'currentState', {
    configurable: true,
    writable: true,
    value: 'active',
  });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_name, listener) => {
    appChange = listener;
    return { remove: jest.fn() };
  });
});
afterEach(() => {
  publishSchoolSessionReady(false);
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('opening a proposed rule does not enroll; explicit save can confirm an empty local calendar without inventing free time', async () => {
  await expect(snapshotPersonalImports(mockScope(), () => true, true)).rejects.toThrow();
  const answer = await askCampusAssistant({
    scope: { uid: 'alice', schoolId: 'tw-pu' },
    isCurrent: () => true,
    mode: 'campus',
    messages: [{ role: 'user', content: '週三下午我有空，又有我關注的講座就提醒我' }],
  });
  if (!answer.serviceSelection) throw new Error('missing lecture draft');
  const props = {
    selection: answer.serviceSelection,
    schoolId: 'tw-pu',
    navigation: { navigate: jest.fn(), getState: () => ({ routeNames: ['NotificationSettings'] }) },
    disabled: false,
    isCurrent: () => true,
  };
  const view = render(<AssistantServiceReply {...props} audience="platform" />);
  expect(view.queryByText('確認啟用講座提醒')).toBeNull();
  view.rerender(<AssistantServiceReply {...props} audience="campus" />);
  await flush();
  expect(view.getByText('確認啟用講座提醒')).toBeTruthy();
  expect(view.getByText('開啟通知設定')).toBeTruthy();
  expect(mockSet).not.toHaveBeenCalled();
  await act(async () => fireEvent.press(view.getByText('確認啟用講座提醒')));
  expect(mockSet).toHaveBeenCalledWith(
    ref,
    expect.objectContaining({
      schoolId: 'pu',
      sourceId: 'mobile-2-abcdef',
      availability: expect.objectContaining({ days: {} }),
    }),
  );
  expect(view.getByText(/目前沒有可核對的空檔/)).toBeTruthy();
  expect(view.getByText(/關閉 App 後.*通知總開關.*公告通知.*啟用推播通知/)).toBeTruthy();
  await expect(snapshotPersonalImports(mockScope(), () => true, true)).resolves.toMatchObject({
    records: [],
  });
  await act(async () => fireEvent.press(view.getByText('停止講座提醒')));
  expect(first()).toBeUndefined();
  expect(view.getByText('尚未啟用講座提醒。')).toBeTruthy();
  await refreshLectureWatch(scope);
  expect(mockSet).toHaveBeenCalledTimes(1);
});

test('a provider waits for the school session before refreshing availability', async () => {
  publishSchoolSessionReady(false);
  await putRecords([course]);
  await changeLectureWatch(scope, null, window);
  mockRead.mockClear();
  const view = render(<LectureWatchSyncBridge />);
  await flush();
  expect(mockRead).not.toHaveBeenCalled();
  await act(async () => publishSchoolSessionReady(true));
  await flush();
  expect(mockRead).toHaveBeenCalled();
  view.unmount();
});

test('a provider follows scoped calendar/timetable changes and foreground without sharing source details or claiming an unreadable calendar is free', async () => {
  await putRecords([course]);
  const view = render(<LectureWatchSyncBridge />);
  await flush();
  expect(mockRead).not.toHaveBeenCalled();
  await changeLectureWatch(scope, null, window);
  expect(match()).toBe(true);
  expect(JSON.stringify(first())).not.toMatch(/private|appointment|course/);
  await act(async () => {
    await putRecords([course, meeting]);
  });
  await flush();
  expect(match()).toBe(false);
  expect(first()!.availability.days['2026-12-09']).toEqual([720, 780, 900, 1080]);
  AppState.currentState = 'background';
  await act(async () => {
    appChange?.('background');
    await putRecords([course]);
  });
  await flush();
  expect(match()).toBe(false);
  AppState.currentState = 'active';
  await act(async () => appChange?.('active'));
  await flush();
  expect(match()).toBe(true);
  await AsyncStorage.removeItem(personalImportStorageKey(mockScope()));
  await act(async () => notifyTimetableChanged());
  await flush();
  expect(first()!.availability.days).toEqual({});
  expect(mockTimetable).toHaveBeenCalledWith('alice', 'tw-pu');
  view.unmount();
});

test('old provider cannot overwrite or resurrect an active rule after a takeover or deletion during a refresh', async () => {
  await putRecords([course]);
  await changeLectureWatch(scope, null, window);
  await putRecords([course, meeting]);
  mockBeforeGet.mockImplementationOnce(async () => {
    rows.set(ref, { ...first()!, sourceId: 'other' });
    return item(ref);
  });
  await refreshLectureWatch(scope);
  expect(mockUpdate).not.toHaveBeenCalled();
  const latest = first()!;
  await expect(
    changeLectureWatch(scope, { ...latest, id: firstId, sourceId: 'mobile-2-abcdef' }, null),
  ).rejects.toThrow(/其他裝置/);
  expect(mockDelete).not.toHaveBeenCalled();
  rows.set(ref, { ...latest, sourceId: 'mobile-2-abcdef' });
  mockBeforeGet.mockImplementationOnce(async () => {
    rows.delete(ref);
    return item(ref);
  });
  await refreshLectureWatch(scope);
  expect(first()).toBeUndefined();
  expect(mockUpdate).not.toHaveBeenCalled();
});

test('takeover requires its own explicit action; cache-only, pending and platform-owner snapshots never act as confirmed account settings', async () => {
  await changeLectureWatch(scope, null, window);
  rows.set(ref, { ...first()!, sourceId: 'other' });
  const view = render(<LectureWatchEditor schoolId="pu" />);
  await flush();
  const button = view.getByText('改由這台手機提供空檔並儲存');
  expect(first()!.sourceId).toBe('other');
  fireEvent.press(view.getByText('週五'));
  await act(async () => fireEvent.press(button));
  expect(first()).toMatchObject({ sourceId: 'mobile-2-abcdef', weekday: 5 });
  await act(async () => deliver?.(snapshot(true)));
  expect(view.queryByText('停止講座提醒')).toBeNull();
  await act(async () => deliver?.(snapshot(false, true)));
  expect(view.queryByText('確認更新講座提醒')).toBeNull();
  mockState.owner = 'nuni:platform-id';
  view.rerender(<LectureWatchEditor schoolId="pu" />);
  expect(view.getByText(/請登入學校帳號並選擇校園/)).toBeTruthy();
});

test('a revoked school account during a source read never writes empty slots into the prior account', async () => {
  await putRecords([course]);
  await changeLectureWatch(scope, null, window);
  mockTimetable.mockImplementationOnce(async () => {
    mockState.uid = 'bob';
    throw new Error('interrupted');
  });
  await expect(refreshLectureWatch(scope)).rejects.toThrow(/帳號/);
  expect(mockUpdate).not.toHaveBeenCalled();
});

test('selecting a school alias with a different local ledger cannot silently replace the enrolled provider', async () => {
  await putRecords([course]);
  await changeLectureWatch(scope, null, window);
  mockRead.mockClear();
  await refreshLectureWatch({ ...scope, schoolId: 'pu' });
  expect(mockRead).not.toHaveBeenCalled();
  expect(match()).toBe(true);
});

test('enrollment rechecks current topics and refuses an interest removed on another device without reviving the rule', async () => {
  mockBeforeGet.mockImplementation(async (key: string) =>
    key.includes('/settings/') ? { data: () => ({ topics: [] }) } : item(key),
  );
  await expect(changeLectureWatch(scope, null, window)).rejects.toThrow(/關鍵字/);
  expect(mockSet).not.toHaveBeenCalled();
});

async function watchChat(content: string) {
  const answer = await askCampusAssistant({
    scope: { uid: 'alice', schoolId: 'tw-pu' },
    mode: 'campus',
    isCurrent: () => true,
    messages: [{ role: 'user', content }],
  });
  if (!answer.serviceSelection) throw new Error('missing rule draft');
  const view = render(
    <AssistantServiceReply
      selection={answer.serviceSelection}
      audience="campus"
      schoolId="tw-pu"
      navigation={{
        navigate: jest.fn(),
        getState: () => ({ routeNames: ['NotificationSettings'] }),
      }}
      disabled={false}
      isCurrent={() => true}
    />,
  );
  await flush();
  return view;
}

test('two independent chat rules coexist, survive reopening, and a weekday-only edit preserves the lecture period and assignment', async () => {
  const pair = await watchChat('週三下午有空就提醒我關注的講座；作業明天到期但我還沒交就提醒我');
  expect(rows.size).toBe(0);
  await act(async () => fireEvent.press(pair.getByText('確認啟用')));
  expect(rows.get(assignmentRef)).toMatchObject({
    kind: 'unsubmitted-due-tomorrow',
    enabled: true,
    schoolId: 'pu',
  });
  expect(mockTimetable).not.toHaveBeenCalled();
  await act(async () => fireEvent.press(pair.getByText('確認啟用講座提醒')));
  pair.unmount();
  const untouched = rows.get(assignmentRef);
  const lectureKey = [...rows.keys()].find((key) => key.startsWith(base))!;
  expect(rows.get(lectureKey)).toMatchObject(window);
  const edit = await watchChat('把講座改到週四');
  expect(edit.getByText('每週四下午 12:00–18:00（台灣時間）')).toBeTruthy();
  expect(rows.get(lectureKey)).toMatchObject(window);
  await act(async () => fireEvent.press(edit.getByText('確認更新講座提醒')));
  expect(rows.get(lectureKey)).toMatchObject({ ...window, weekday: 4 });
  expect(rows.get(assignmentRef)).toBe(untouched);
  expect(rows.size).toBe(2);
  edit.unmount();
  const list = await watchChat('我有哪些提醒條件');
  expect(list.getByText(/選擇每週四下午/)).toBeTruthy();
  expect(list.getByText('未繳作業提醒已啟用')).toBeTruthy();
  await act(async () => fireEvent.press(list.getByText('停止提醒')));
  expect(rows.has(assignmentRef)).toBe(false);
  expect(list.getByText('未繳作業提醒已停止')).toBeTruthy();
  expect(list.getByText('重新啟用')).toBeTruthy();
  expect(rows.get(lectureKey)).toMatchObject({ ...window, weekday: 4 });
});

test('ambiguous lectures require a choice; naming the source period edits the exact legacy row without replacing its sibling', async () => {
  await changeLectureWatch(scope, null, window, 'pu');
  const siblingId = 'pu~second-lecture';
  await changeLectureWatch(
    scope,
    null,
    { weekday: 3, startMinute: 480, endMinute: 720 },
    siblingId,
  );
  const untouched = rows.get(base + siblingId);
  const ask = await watchChat('把講座改到週四');
  expect(ask.getByText(/請選擇要改到週四的講座規則/)).toBeTruthy();
  expect(ask.queryByText('確認更新講座提醒')).toBeNull();
  fireEvent.press(ask.getByText(/選擇每週三上午/));
  expect(ask.getByText('每週四上午 08:00–12:00（台灣時間）')).toBeTruthy();
  ask.unmount();
  const explicit = await watchChat('把週三下午的講座改到週四');
  expect(explicit.queryByText(/選擇每週三上午/)).toBeNull();
  await act(async () => fireEvent.press(explicit.getByText('確認更新講座提醒')));
  expect(rows.get(base + 'pu')).toMatchObject({ ...window, weekday: 4 });
  expect(rows.get(base + siblingId)).toBe(untouched);
  await act(async () => fireEvent.press(explicit.getByText('停止講座提醒')));
  expect(rows.has(base + 'pu')).toBe(false);
  expect(rows.get(base + siblingId)).toBe(untouched);
});

test('unknown enrollment acknowledgment retries the same new document without duplicating it', async () => {
  const initial = await watchChat('週三下午有空就提醒我關注的講座');
  const originalRead = mockRead.getMockImplementation()!;
  mockRead.mockImplementationOnce(async () => {
    throw new Error('readback offline');
  });
  await act(async () => fireEvent.press(initial.getByText('確認啟用講座提醒')));
  expect(rows.size).toBe(1);
  expect(initial.getByText(/尚未確認規則變更/)).toBeTruthy();
  mockRead.mockImplementation(originalRead);
  await act(async () => fireEvent.press(initial.getByText('重新讀取講座提醒')));
  await act(async () => fireEvent.press(initial.getByText('確認啟用講座提醒')));
  expect(initial.getByText('停止講座提醒')).toBeTruthy();
  expect(rows.size).toBe(1);
  expect(mockSet).toHaveBeenCalledTimes(1);
});

test('refreshes each owned lecture projection from the same snapshot and skips another provider and the assignment rule', async () => {
  await putRecords([course]);
  await changeLectureWatch(scope, null, window, 'pu');
  await changeLectureWatch(scope, null, { ...window, weekday: 4 }, 'pu~second-lecture');
  rows.set(base + 'pu~foreign-source', { ...rows.get(base + 'pu'), sourceId: 'another-provider' });
  rows.set(assignmentRef, {
    version: 1,
    enabled: true,
    schoolId: 'pu',
    kind: 'unsubmitted-due-tomorrow',
  });
  const away = rows.get(base + 'pu~foreign-source');
  const assignment = rows.get(assignmentRef);
  await putRecords([]);
  mockTimetable.mockClear();
  await refreshLectureWatch(scope);
  expect(mockTimetable).toHaveBeenCalledTimes(1);
  expect(rows.get(base + 'pu')).toMatchObject({ availability: { days: {} } });
  expect(rows.get(base + 'pu~second-lecture')).toMatchObject({ availability: { days: {} } });
  expect(rows.get(base + 'pu~foreign-source')).toBe(away);
  expect(rows.get(assignmentRef)).toBe(assignment);
});
